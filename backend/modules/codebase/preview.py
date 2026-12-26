from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from contracts.code import (
    CodeCheck,
    CodeIssue,
    CodeLevel,
    CodePreviewBuild,
    CodePreviewModel,
    CodePreviewQuery,
    CodeRowCoverage,
    CodeRowCoverageView,
    CodeWorkflowRun,
)
from contracts.dataset_collection import (
    NO_UPLOAD,
    CollectionColumnValues,
    DatasetCollectionDraft,
    PreviewFilters,
    PreviewValues,
    SqlSource,
)
from contracts.errors import (
    AppError,
    ConflictError,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
)
from contracts.flow import ErrorHandler
from contracts.query import CompiledQuery, NativeQueryRequest, NativeQueryResult
from contracts.row_policy import RowPolicyChoice
from contracts.semantic_model import SemanticModelDraft
from contracts.space import SpacePerson as SpacePersonOut
from core.settings import Settings
from core.sql_gate import assert_single_select
from db.code_models import CodeDeployment, CodeEnvironment, CodeStash
from db.models import AppUser, CollectionJob, Workflow, WorkflowRun
from db.row_policy_models import RowPolicy
from db.space_models import SpaceMember
from modules.codebase import deploy, instances, resources, service
from modules.codebase.codecs import Context, discover, files_of
from modules.codebase.codecs import dataset as dataset_codec
from modules.codebase.codecs import model as model_codec
from modules.codebase.codecs import script as script_codec
from modules.codebase.codecs import workflow as workflow_codec
from modules.cube_gateway import registry
from modules.cube_gateway.metadata import published_members
from modules.data_platform import collection_jobs, collection_snapshots, external_sql, repository
from modules.data_platform import connection as connections
from modules.flow import debug as debug_cache
from modules.flow import graph as flow_graph
from modules.flow import repository as flows
from modules.governance import collection_execution, native_sql, people, space_connections
from modules.governance.audit import record
from modules.governance.spaces import permissions as space_permissions
from modules.governance.spaces import reachable_ids
from modules.governance.tokens import Principal
from modules.repository import engine
from modules.semantic_models import row_coverage
from modules.semantic_models import service as models


def _change_files(session: Session, repo: Any, change_id: str) -> dict[str, str]:
    store = service._store(repo)
    files, work, _change = service._current(session, repo, store, change_id)
    return {
        path: engine.get_blob(store, blob).decode()
        for path, blob in service._overlay(files, work).items()
    }


STASH = "stash"


def _stash_files(
    session: Session, principal: Principal, space: Any, code: str, kind: str = "model"
) -> dict[str, str]:

    from modules.codebase import resources as res
    from modules.codebase import stash

    saved = stash.get(session, principal, space.id, kind, code)
    decoded, _extra, files, blobs = res._scan(session, principal, space.id, None)
    if saved is None:
        return files
    _space, repo, _level = service._access(session, principal, space.id, "view")
    plan = res._plan_save(
        session,
        principal,
        space,
        repo,
        None,
        kind,
        code,
        definition=saved.definition,
        base=None,
        scanned=(decoded, files, blobs),
    )
    after = dict(files)
    found = res._find(decoded, kind, code)
    if found is not None and found.resource.directory != plan.resource.directory:
        prefix = found.resource.directory + "/"
        for path in [p for p in after if p.startswith(prefix)]:
            del after[path]
    for name, text_ in plan.changes.items():
        path = plan.resource.file(name)
        if text_ is None:
            after.pop(path, None)
        else:
            after[path] = text_
    return after


def _context(
    session: Session,
    env: Any,
    space_id: str,
    files: dict[str, str],
    preview: CodeDeployment | None = None,
) -> Context:

    live = dict(deploy._previous(session, env).get("datasets", {}))
    resources, _issues = discover(files)
    table = instances.table(session, env.tenant_id, deploy.PRODUCTION, space_id, resources, files)
    if preview is not None:
        live |= preview.state.get("datasets", {})
        table |= deploy._instance_table(preview.state)
    connection, connection_name = instances.connections(
        session, env.tenant_id, space_id, dict(env.connections)
    )
    return Context(
        space_id=space_id,
        connection=connection,
        connection_name=connection_name,
        upload=lambda dataset, table: env.uploads.get(f"{dataset}.{table}"),
        revision=lambda dataset: _live_revision(live, dataset, table),
        chart_codes={r.code for r in resources if r.kind == "chart"},
        registrations=space_connections.visible(session, space_id),
        instances=table,
    )


def _preview_key(repo: Any, principal: Principal, change_id: str) -> str:

    if change_id != STASH:
        return change_id
    return stash_preview_key(repo.id, principal.actor_id)


def stash_preview_key(repo_id: str, user_id: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"stash-preview:{repo_id}:{user_id}"))


def _preview(session: Session, repo: Any, change_id: str) -> tuple[Any, CodeDeployment | None]:

    env = session.scalar(
        select(CodeEnvironment).where(
            CodeEnvironment.repo_id == repo.id, CodeEnvironment.change_id == change_id
        )
    )
    if env is None or not env.deployment_id:
        return env, None
    return env, session.get(CodeDeployment, env.deployment_id)


def _my_preview(
    session: Session, repo: Any, principal: Principal, change_id: str
) -> tuple[Any, CodeDeployment | None]:

    env, preview = _preview(session, repo, _preview_key(repo, principal, change_id))
    if change_id != STASH or preview is None:
        return env, preview
    stashed = set(
        session.scalars(
            select(CodeStash.code).where(
                CodeStash.repo_id == repo.id,
                CodeStash.user_id == principal.actor_id,
                CodeStash.kind == "dataset",
            )
        )
    )
    datasets = preview.state.get("datasets") or {}
    instances = deploy._instance_table(preview.state)
    built = set(datasets) | {
        code for (kind, code), v in instances.items() if kind == "dataset" and v in datasets
    }

    return (env, preview) if built & stashed else (env, None)


def _scope(session: Session, env: Any, preview: CodeDeployment | None) -> None:

    if preview is not None:
        session.info["environment"] = (env.id, tuple(preview.state.get("shadows") or ()))


def _live_revision(live: dict[str, Any], dataset: str, table: dict[tuple[str, str], str]) -> int:

    revision = int(live.get(table.get(("dataset", dataset), dataset), {}).get("revision") or 0)
    if revision < 1:
        raise ValueError(
            f"数据集 {dataset} 还没部署到生产：预览和编译检查用线上的数据，先预览构建它，或合并部署"
        )
    return revision


def build_dataset(
    session: Session, principal: Principal, space_id: str, change_id: str, code: str
) -> dict[str, str]:

    space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    collection_execution.require_dataset_action(session, principal, space_id, "run")
    store = service._store(repo)
    if change_id == STASH:
        texts = _stash_files(session, principal, space, code, "dataset")
        _resource(texts, "dataset", code)
        head = service._ref(session, repo, service.MAIN).commit_sha
        tree = engine.write_tree(
            store, {path: engine.put_blob(store, text_.encode()) for path, text_ in texts.items()}
        )
    else:
        change = service._change(session, repo, change_id)
        if change.status not in service.EDITABLE:
            raise ConflictError("变更已合并或已关闭")
        _resource(_change_files(session, repo, change_id), "dataset", code)
        files, work, _change = service._current(session, repo, store, change_id)
        head = service._ref(session, repo, change.branch).commit_sha
        tree = engine.write_tree(store, service._overlay(files, work))
    env = deploy.preview_environment(session, repo, _preview_key(repo, principal, change_id))
    same = deploy.active_deployment(session, env)
    if (
        same is not None
        and (same.state or {}).get("requested") == code
        and engine.read_commit(store, same.commit_sha).tree == tree
    ):
        return {"deployment_id": same.id}
    commit = (
        head
        if tree == engine.read_commit(store, head).tree
        else engine.create_commit(
            store,
            tree=tree,
            parents=[head],
            author=service._author(principal),
            message=f"预览构建 {code}",
        )
    )
    row = deploy.request_preview(session, principal, env, commit, code)
    return {"deployment_id": row.id}


def preview_builds(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> list[CodePreviewBuild]:

    _space, repo, _level = service._access(session, principal, space_id, "view")
    if change_id != STASH:
        service._change(session, repo, change_id)
    env, _live = _preview(session, repo, _preview_key(repo, principal, change_id))
    if env is None:
        return []
    out: list[CodePreviewBuild] = []
    who = deploy.viewer(session, principal, space_id)
    rows = session.scalars(
        select(CodeDeployment)
        .where(CodeDeployment.environment_id == env.id)
        .order_by(CodeDeployment.created_at.desc())
        .limit(20)
    )
    status = {"succeeded": "success", "pending": "queued"}
    for row in rows:
        codes = {v: c for (k, c), v in deploy._instance_table(row.state).items() if k == "dataset"}
        datasets = row.state.get("datasets") or {}
        live = row.id == env.deployment_id
        seen: set[str] = set()
        for instance, item in datasets.items():
            job = session.get(CollectionJob, item["job"]) if item.get("job") else None
            seen.add(codes.get(instance, instance))
            out.append(
                CodePreviewBuild(
                    dataset=codes.get(instance, instance),
                    job_id=job.id if job else row.id,
                    status=job.status if job else status.get(row.status, row.status),
                    usable=live and (job is None or job.status == "success"),
                    error="" if who.hides(row) else (job.error if job else "") or row.error or "",
                    created_at=job.created_at if job else row.created_at,
                    finished_at=job.finished_at if job else row.finished_at,
                )
            )
        requested = row.state.get("requested")
        if requested and requested not in seen:
            out.append(
                CodePreviewBuild(
                    dataset=str(requested),
                    job_id=row.id,
                    status=status.get(row.status, row.status),
                    usable=False,
                    error="" if who.hides(row) else row.error or "",
                    created_at=row.created_at,
                    finished_at=row.finished_at,
                )
            )
    return out


def _resource(files: dict[str, str], kind: str, code: str) -> Any:
    resources, _issues = discover(files)
    found = next((r for r in resources if r.kind == kind and r.code == code), None)
    if found is None:
        raise NotFoundError("资源不存在")
    return found


def _direct_source(draft: DatasetCollectionDraft, table_id: str) -> SqlSource:
    entry = next(t for t in draft.tables if t.id == table_id)
    source = entry.source
    if not isinstance(source, SqlSource) or source.query_context is None:
        raise InvalidRequestError("只有直接查连接的 SQL 表需要按筛选重新取数")
    return source


def filtered_draft(
    session: Session, draft: DatasetCollectionDraft, table_id: str, body: PreviewFilters
) -> DatasetCollectionDraft:

    source = _direct_source(draft, table_id)
    assert source.query_context is not None
    spec = repository.connection_spec(
        repository.get_connection(session, source.query_context.connection_id)
    )
    sql = connections.filtered_sql(spec, source.sql, body.filters, body.types)
    entry = next(t for t in draft.tables if t.id == table_id)
    replaced = entry.model_copy(update={"source": source.model_copy(update={"sql": sql})})
    return draft.model_copy(
        update={"tables": [replaced if t.id == table_id else t for t in draft.tables]}
    )


def _value_text(value: Any) -> str:

    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, datetime):
        return str(value)
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray)):
        return value.decode("utf-8", "replace")
    return str(value)


def source_values(
    session: Session, draft: DatasetCollectionDraft, table_id: str, body: PreviewValues
) -> CollectionColumnValues:

    source = _direct_source(draft, table_id)
    assert source.query_context is not None
    connection_id = source.query_context.connection_id
    spec = repository.connection_spec(repository.get_connection(session, connection_id))

    assert_single_select(source.sql, spec.kind)
    others = [item for item in body.filters if item.column != body.column]
    sql = connections.distinct_sql(spec, source.sql, body.column, body.search, others, body.types)

    found = external_sql.column_values(session, connection_id, sql, limit=body.limit + 1)
    values = [_value_text(value) for value in found[: body.limit]]
    truncated = len(found) > body.limit
    return CollectionColumnValues(
        column=body.column,
        values=values,
        distinct=None if truncated else len(values),
        truncated=truncated,
    )


def _preview_draft(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    code: str,
    table_id: str,
) -> DatasetCollectionDraft:

    space, repo, _level = service._access(session, principal, space_id, "edit")
    collection_execution.require_dataset_action(session, principal, space_id, "preview")
    if change_id == STASH:
        files = _stash_files(session, principal, space, code, "dataset")
    else:
        service._change(session, repo, change_id)
        files = _change_files(session, repo, change_id)
    resource = _resource(files, "dataset", code)
    env = deploy.ensure_environment(session, repo)
    draft, issues = dataset_codec.decode(
        resource, files_of(resource, files), _context(session, env, space.id, files)
    )
    if draft is None:
        raise InvalidRequestError(
            "；".join(f"{i.path}：{i.message}" for i in issues if i.severity == "error")
        )
    assert isinstance(draft, DatasetCollectionDraft)
    entry = next((t for t in draft.tables if t.id == table_id), None)
    if entry is None:
        raise NotFoundError("数据集里没有这张表")
    if entry.source.kind == "upload" and entry.source.upload_id == NO_UPLOAD:
        raise InvalidRequestError("这张表还没有上传文件，请先上传文件")
    return draft


def preview_table(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    code: str,
    table_id: str,
    filters: PreviewFilters | None = None,
) -> dict[str, str]:
    draft = _preview_draft(session, principal, space_id, change_id, code, table_id)
    if filters is not None and filters.filters:
        draft = filtered_draft(session, draft, table_id, filters)
    collection_execution.authorize_sources(session, principal, draft, raw=True)
    job = collection_jobs.enqueue(
        session,
        collection_id=draft.id,
        kind="preview",
        table_id=table_id,
        actor_id=principal.actor_id,
        definition=draft,
        revision=0,
        trigger="change",
    )
    collection_execution.record_identity(session, principal, job)
    return {"job_id": job.id}


def preview_values(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    code: str,
    table_id: str,
    body: PreviewValues,
) -> CollectionColumnValues:

    from modules.governance.execution import bind_credential_use

    draft = _preview_draft(session, principal, space_id, change_id, code, table_id)
    collection_execution.authorize_sources(session, principal, draft, raw=True)
    bind_credential_use(session, principal)
    return source_values(session, draft, table_id, body)


def _pinned(
    session: Session,
    env: Any,
    draft: SemanticModelDraft,
    preview: CodeDeployment | None,
) -> SemanticModelDraft:

    live = deploy._previous(session, env).get("datasets", {})
    built = (preview.state.get("datasets") or {}) if preview is not None else {}
    bindings = {}
    for cube, binding in draft.bindings.items():
        if not (binding.collection_id and binding.table_id):
            bindings[cube] = binding
            continue
        if preview is not None and binding.collection_id in built:
            try:
                version = deploy._pinned_version(
                    session, preview, binding.collection_id, binding.table_id
                )
            except deploy.DeploymentFailedError as error:
                raise ConflictError(error.message) from None
            bindings[cube] = binding.model_copy(
                update={
                    "definition_revision": int(built[binding.collection_id]["revision"]),
                    "version": version,
                }
            )
            continue
        revision = live.get(binding.collection_id, {}).get("revision")
        if revision is None:
            raise ConflictError(
                f"数据集 {binding.collection_id} 还没上线："
                "先预览构建它，或合并部署后再预览用到它的模型"
            )
        if deploy._is_direct(session, binding.collection_id, int(revision), binding.table_id):
            bindings[cube] = binding.model_copy(
                update={"definition_revision": int(revision), "version": None}
            )
            continue
        found = collection_snapshots.resolve_table(
            session, binding.collection_id, int(revision), binding.table_id
        )
        if found is None:
            raise ConflictError(f"数据集 {binding.collection_id} 的表 {binding.table_id} 还没上线")
        bindings[cube] = binding.model_copy(
            update={"definition_revision": int(revision), "version": found[1]}
        )
    return draft.model_copy(update={"bindings": bindings})


def _model_draft(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    code: str,
    *,
    edit: bool = False,
) -> tuple[Any, Any, CodeDeployment | None, SemanticModelDraft]:

    space, repo, _level = service._access(session, principal, space_id, "edit" if edit else "view")
    if change_id == STASH:
        files = _stash_files(session, principal, space, code)
    else:
        service._change(session, repo, change_id)
        files = _change_files(session, repo, change_id)
    resource = _resource(files, "model", code)
    env = deploy.ensure_environment(session, repo)
    preview_env, preview = _my_preview(session, repo, principal, change_id)
    _scope(session, preview_env, preview)
    draft, issues = model_codec.decode(
        resource, files_of(resource, files), _context(session, env, space.id, files, preview)
    )
    if draft is None:
        raise InvalidRequestError(
            "；".join(f"{i.path}：{i.message}" for i in issues if i.severity == "error")
        )

    native_sql.require_safe_publication(principal, draft)
    return space, env, preview, draft


def _compile_preview(
    session: Session,
    principal: Principal,
    space: Any,
    env: Any,
    preview: CodeDeployment | None,
    draft: SemanticModelDraft,
    choice: Any,
    change_id: str,
    settings: Settings,
) -> tuple[SemanticModelDraft, registry.Artifact]:

    draft = _pinned(session, env, draft, preview).model_copy(
        update={"row_policy": RowPolicyChoice.model_validate(choice)}
    )
    session.info["reachable_space_ids"] = reachable_ids(session, principal)

    deploy.authorize_warehouse(session, principal, space.id, draft)
    try:
        artifact = models.bind_model(session, draft, settings, strict=True)
    except AppError as error:
        raise InvalidRequestError(f"模型编译失败：{error.message}") from None

    artifact.definition["preview"] = {"space_id": space.id, "change_id": change_id}
    registry.persist(session, artifact)
    return draft, artifact


def preview_model(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    code: str,
    settings: Settings,
    trial: str | None = None,
) -> CodePreviewModel:

    space, env, preview, draft = _model_draft(
        session, principal, space_id, change_id, code, edit=bool(trial)
    )
    choice = env.row_policies.get(code)
    if choice is None:
        raise ConflictError(
            "请有「设置模型的数据权限」权限的人先在「代码仓库（高级）」的「部署」里，"
            f"用环境头部的「模型的数据权限」为模型 {code} 选择行权限，才能预览"
        )
    if trial:
        draft = draft.model_copy(update={"native": _with_trial_view(draft.native, trial)})
    draft, artifact = _compile_preview(
        session, principal, space, env, preview, draft, choice, change_id, settings
    )
    timeout = models.runtime_config.platform_timeout(session, settings.cube_timeout_seconds)
    urls = models.cluster.query_urls(session, settings.cube_urls)
    with models.CubeClient(urls, settings.cube_api_secret, timeout=timeout) as client:
        metadata = client.meta(
            {**registry.cube_context(artifact), "tenant": principal.tenant_id}, detail=True
        )
    views = [v["name"] for v in artifact.model.get("views", []) if v.get("public", True)]
    members = published_members(metadata, views, artifact.definition)
    return CodePreviewModel(
        artifact_id=artifact.id,
        model=code,
        views=[m.name for m in members],
        members=members,
        timezone=draft.timezone,
        snapshot_set_id=artifact.snapshot_set_id,
    )


def coverage_view(
    result: row_coverage.ViewCoverage, member: str, policy_name: str | None
) -> CodeRowCoverageView:

    common = {"view": result.view, "policy_name": policy_name, "member": member}
    if result.error is not None:
        return CodeRowCoverageView(status="error", message=result.error, **common)
    if result.unreachable:
        return CodeRowCoverageView(
            status="unreachable",
            unreachable_tables=result.unreachable_tables,
            message=result.first_unreachable_message,
            **common,
        )
    if not result.groups:
        return CodeRowCoverageView(status="nothing_to_check", **common)
    return CodeRowCoverageView(status="ok", **common)


def row_coverage_check(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    code: str,
    settings: Settings,
    view: str | None = None,
) -> CodeRowCoverage:

    space, env, preview, draft = _model_draft(session, principal, space_id, change_id, code)
    views = [v for v in models.public_views(draft.native) if view is None or v == view]
    raw = env.row_policies.get(code)
    if raw is None:
        return CodeRowCoverage(
            model=code, views=[CodeRowCoverageView(view=v, status="unset") for v in views]
        )
    choice = RowPolicyChoice.model_validate(raw)
    if choice.unrestricted:
        return CodeRowCoverage(
            model=code, views=[CodeRowCoverageView(view=v, status="unrestricted") for v in views]
        )
    draft, artifact = _compile_preview(
        session, principal, space, env, preview, draft, choice, change_id, settings
    )
    timeout = models.runtime_config.platform_timeout(session, settings.cube_timeout_seconds)
    urls = models.cluster.query_urls(session, settings.cube_urls)
    views_out = []
    with models.CubeClient(urls, settings.cube_api_secret, timeout=timeout) as client:
        metadata = client.meta(
            {**registry.cube_context(artifact), "tenant": principal.tenant_id}, detail=True
        )
        context = models.row_probe_context(session, artifact, space.id)

        for policy_id, member in choice.rules_of():
            rule = session.get(RowPolicy, policy_id)
            results = row_coverage.probe_views(
                client,
                context,
                member,
                metadata,
                artifact.model,
                [v for v in models.public_views(artifact.model) if v in views],
                public=frozenset(choice.public_cubes),
            )
            for r in results:
                line = coverage_view(r, member, rule.name if rule else None)
                line.ambiguous = row_coverage.ambiguous_paths(artifact.model, r.view, member)
                views_out.append(line)
    return CodeRowCoverage(model=code, views=views_out)


TRIAL_PREFIX = "trial__"


def _with_trial_view(native: dict[str, Any], cube_name: str) -> dict[str, Any]:

    cubes = native.get("cubes", [])
    cube = next((c for c in cubes if c.get("name") == cube_name), None)
    if cube is None:
        raise NotFoundError(f"模型里没有表 {cube_name}")
    kinds = ("dimensions", "measures")
    members = [m["name"] for key in kinds for m in cube.get(key) or [] if isinstance(m, dict)]
    if not members:
        raise InvalidRequestError("这张表还没有可以试算的维度或度量")
    opened = {
        **cube,
        **{
            key: [
                {k: v for k, v in m.items() if k != "public"} if isinstance(m, dict) else m
                for m in cube.get(key) or []
            ]
            for key in kinds
            if key in cube
        },
    }
    name = f"{TRIAL_PREFIX}{cube_name}"[:128]
    views = [v for v in native.get("views", []) if v.get("name") != name]
    view = {"name": name, "cubes": [{"join_path": cube_name, "includes": members}]}
    return {
        **native,
        "cubes": [opened if c is cube else c for c in cubes],
        "views": [*views, view],
    }


def preview_query(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    body: CodePreviewQuery,
    query_service: Any,
) -> NativeQueryResult:
    request = enter_preview(session, principal, space_id, change_id, body)
    result: NativeQueryResult = query_service.run_native(session, request)
    return result


def preview_sql(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    body: CodePreviewQuery,
    query_service: Any,
) -> CompiledQuery:

    request = enter_preview(session, principal, space_id, change_id, body)
    compiled: CompiledQuery = query_service.compile_native(session, request)
    return compiled


def enter_preview(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    body: CodePreviewQuery,
) -> NativeQueryRequest:

    space, repo, level = service._access(session, principal, space_id, "view")
    if change_id != STASH:
        service._change(session, repo, change_id)

    _scope(session, *_my_preview(session, repo, principal, change_id))
    try:
        artifact = registry.fetch(session, body.artifact_id)
    except (KeyError, AppError):
        raise NotFoundError("预览产物不存在") from None
    marker = artifact.definition.get("preview")

    owned = isinstance(marker, dict) and marker.get("space_id") == space.id
    if not owned and (
        artifact.definition.get("semantic_model") != body.model_id
        or _model_owner(session, body.model_id) not in (None, (space.tenant_id, space.id))
    ):
        raise NotFoundError("预览产物不存在")
    session.info["code_preview"] = {
        "artifact": artifact,
        "timezone": artifact.definition.get("timezone") or "UTC",
    }
    if body.view_as:
        _view_as(session, principal, space, level, body.view_as, model_id=body.model_id)
    return NativeQueryRequest.model_validate(body.model_dump(exclude={"artifact_id", "view_as"}))


def _model_owner(session: Session, model_id: str) -> tuple[str, str | None] | None:

    row = (
        session.connection()
        .execute(
            text(f"SELECT tenant_id, space_id FROM {instances.TABLES['model']} WHERE id = :id"),
            {"id": model_id},
        )
        .first()
    )
    return (row.tenant_id, row.space_id) if row is not None else None


def can_view_as(session: Session, principal: Principal, space: Any, level: CodeLevel) -> bool:

    return deploy.can_bind_row_policies(session, principal, space, level) or (
        "rowpolicy.manage" in set(space_permissions(session, principal, space))
    )


def view_as_people(
    session: Session, principal: Principal, space_id: str, q: str = "", limit: int = 50
) -> list[SpacePersonOut]:

    space, _repo, level = service._access(session, principal, space_id, "view")
    if not can_view_as(session, principal, space, level):
        raise ForbiddenError("以其他人的身份查看，需要「设置模型的数据权限」或「管理行权限」")
    members = set(
        session.scalars(select(SpaceMember.user_id).where(SpaceMember.space_id == space.id))
    ) | {space.owner_id}

    accounts = set(
        session.scalars(
            select(AppUser.id).where(
                AppUser.tenant_id == principal.tenant_id, AppUser.id.in_(members)
            )
        )
    )

    return [
        SpacePersonOut(user_id=p.user_id, display_name=p.display_name)
        for p in people.search(session, principal.tenant_id, q, limit=limit, among=accounts)
    ]


def _view_as(
    session: Session,
    principal: Principal,
    space: Any,
    level: CodeLevel,
    user_id: str,
    *,
    model_id: str,
) -> None:

    if not can_view_as(session, principal, space, level):
        raise ForbiddenError("以其他人的身份查看，需要「设置模型的数据权限」或「管理行权限」")
    user = session.get(AppUser, user_id)

    if user is None or user.tenant_id != principal.tenant_id:
        raise NotFoundError("要查看的账号不存在")
    if not user.enabled:
        raise InvalidRequestError("该账号已停用，没有行权限可看")
    identity = session.info.get("cube_identity")
    if not isinstance(identity, dict):
        raise ForbiddenError("查询缺少服务端可信身份")
    session.info["cube_identity"] = {**identity, "view_as": user.id}
    record(
        session,
        actor=principal,
        action="code.preview.view_as",
        resource=model_id,
        detail={"space_id": space.id, "view_as": user.id},
    )


def run_workflow(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    code: str,
    body: CodeWorkflowRun,
    *,
    request_ip: str | None,
    user_agent: str | None,
) -> WorkflowRun:

    if not principal.is_admin:
        raise ForbiddenError("试运行工作流需要平台管理员")
    space, repo, _level = service._access(session, principal, space_id, "view")
    if change_id == STASH:
        files = _stash_files(session, principal, space, code, "workflow")
    else:
        service._change(session, repo, change_id)
        files = _change_files(session, repo, change_id)
    resource = _resource(files, "workflow", code)
    found = discover(files)[0]
    production = deploy.production_environment(session, repo)
    connection, connection_name = instances.connections(
        session, repo.tenant_id, space.id, dict(production.connections) if production else {}
    )
    ctx = Context(
        space_id=space.id,
        instances=instances.table(
            session, repo.tenant_id, deploy.PRODUCTION, space.id, found, files
        ),
        connection=connection,
        connection_name=connection_name,
    )
    ctx.script = script_codec.lookup(found, files)
    flow, issues = workflow_codec.decode(resource, files_of(resource, files), ctx)
    if flow is None:
        raise InvalidRequestError(
            "；".join(f"{i.path}：{i.message}" for i in issues if i.severity == "error")
        )
    workflow_id = ctx.instance("workflow", code)
    live = session.get(Workflow, workflow_id)
    if live is not None and live.space_id != space.id:
        raise ConflictError(f"工作流编码 {code} 刚被另一个空间占用，请重新部署后再试运行")
    spec = flow_graph.normalize(flow.spec)
    graph = flow_graph.build(flow_graph.truncate_to(spec, body.until) if body.until else spec)
    if body.node_id:
        if body.node_id not in graph.nodes:
            raise NotFoundError(f"节点不在图里: {body.node_id}")

        pool, unavailable = debug_cache.load(session, workflow_id, principal.actor_id)
        debug_cache.require_inputs(
            pool,
            unavailable,
            node_label=graph.nodes[body.node_id].label,
            inputs=flow_graph.input_nodes(graph, body.node_id),
            labels={nid: n.label for nid, n in graph.nodes.items()},
        )
    return flows.enqueue_run(
        session,
        workflow_id=workflow_id,
        version=flows.DRAFT,
        trigger_type="manual",
        tenant_id=principal.tenant_id,
        actor_type=principal.actor_type,
        actor_id=principal.actor_id,
        actor_role=principal.role,
        request_ip=request_ip,
        request_user_agent=user_agent,
        request={
            "kind": "debug" if body.node_id else "workflow",
            "spec": spec.model_dump(mode="json"),
            "space_id": space.id,
            "change_id": change_id,
            "node_id": body.node_id,
            "params": body.params,
        },
        until_node=None if body.node_id else body.until,
        require_workflow=False,
    )


def compile_check(
    session: Session, principal: Principal, space_id: str, change_id: str, settings: Settings
) -> CodeCheck:

    impact = resources.impact(session, principal, space_id, change_id)
    wanted = {r.code for r in [*impact.changed, *impact.affected] if r.kind == "model"}
    _space, repo, _level = service._access(session, principal, space_id, "view")
    found, _issues = discover(_change_files(session, repo, change_id))
    issues: list[CodeIssue] = []
    for resource in sorted((r for r in found if r.kind == "model" and r.code in wanted), key=str):
        path = resource.file("model.yaml")
        try:
            with session.begin_nested():
                preview_model(session, principal, space_id, change_id, resource.code, settings)
        except (ConflictError, ForbiddenError) as error:
            issues.append(CodeIssue(path=path, message=error.message, severity="warning"))
        except InvalidRequestError as error:
            if error.message.startswith("模型编译失败"):
                issues.append(CodeIssue(path=path, message=error.message, severity="error"))
            else:
                issues.append(CodeIssue(path=path, message=error.message, severity="warning"))
        except AppError as error:
            issues.append(
                CodeIssue(path=path, message=f"Cube 编译失败：{error.message}", severity="error")
            )
    return CodeCheck(issues=issues)


def test_error_handler(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    code: str,
    handler: ErrorHandler,
) -> dict[str, str]:

    from modules.flow import alerts

    if not principal.is_admin:
        raise ForbiddenError("测试异常处理器需要平台管理员")
    _space, repo, _level = service._access(session, principal, space_id, "view")
    service._change(session, repo, change_id)
    _resource(_change_files(session, repo, change_id), "workflow", code)
    sent = alerts.send_test(session, code, handler)
    record(
        session,
        actor=principal,
        action="workflow.alert.test",
        resource=code,
        detail={
            "channel": handler.channel,
            "name": handler.name,
            "sent": sent,
            "change": change_id,
        },
    )
    return {"status": "sent" if sent else "skipped"}
