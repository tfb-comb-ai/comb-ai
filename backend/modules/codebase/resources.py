from __future__ import annotations

import hashlib
import logging
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, NamedTuple

from pydantic import BaseModel, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.code import (
    CodeAccessProblem,
    CodeCheck,
    CodeFileSave,
    CodeImpact,
    CodeIssue,
    CodeProblem,
    CodeProblems,
    CodeReferences,
    CodeResource,
    CodeResourceDocument,
    CodeResourceMove,
    CodeResourceRef,
    CodeResourceRename,
    CodeResourceSave,
)
from contracts.dataset import DatasetSpec
from contracts.dataset_collection import DatasetCollectionDraft, TableLineage
from contracts.errors import (
    AppError,
    ConflictError,
    ErrorCode,
    InvalidRequestError,
    NotFoundError,
)
from contracts.flow import WorkflowDefinition
from contracts.report_library import ReportDocument
from contracts.script import ScriptDefinition
from contracts.semantic_model import PublishedSemanticModel, SemanticModelDraft
from db.code_models import CodeEnvironment, CodeRepo
from db.models import DatasetCollection, SemanticModel, SemanticModelRelease
from modules.codebase import dryrun, instances, lineage, references, service, validation, visibility
from modules.codebase.codecs import (
    _REPORT_CODE,
    IDENTIFIER,
    MANIFEST_OF,
    PRODUCTION,
    REPORT_KINDS,
    CodecError,
    Context,
    Issue,
    Resource,
    discover,
    files_of,
    load_yaml,
    pydantic_issues,
)
from modules.codebase.codecs import dataset as dataset_codec
from modules.codebase.codecs import model as model_codec
from modules.codebase.codecs import report as report_codec
from modules.codebase.codecs import script as script_codec
from modules.codebase.codecs import table as table_codec
from modules.codebase.codecs import workflow as workflow_codec
from modules.codebase.paths import normalize_path
from modules.cube_gateway import registry
from modules.cube_gateway.metadata import published_members, without_synonyms
from modules.data_platform import repository as table_assets
from modules.data_platform.collection_revisions import available_tables_summary
from modules.data_platform.materialize import internal_asset_id
from modules.flow import registry as flow_registry
from modules.governance import report_library, space_connections, spaces, system_timezone
from modules.governance.tokens import Principal
from modules.repository import engine
from modules.semantic_models import service as models

log = logging.getLogger(__name__)


@dataclass
class Decoded:
    resource: Resource
    name: str
    definition: BaseModel | None
    issues: list[Issue]


def _texts(
    session: Session, repo: Any, store: Any, change_id: str | None
) -> tuple[dict[str, str], dict[str, str]]:

    files, work, _change = service._current(session, repo, store, change_id)
    blobs = service._overlay(files, work)
    return {p: engine.get_blob(store, b).decode() for p, b in blobs.items()}, blobs


def _published_model(session: Session, space_id: str, code: str) -> PublishedSemanticModel | None:

    model = session.get(SemanticModel, code)
    if model is None or model.space_id not in (None, space_id) or not model.published_release_id:
        return None
    release = session.scalar(
        select(SemanticModelRelease).where(SemanticModelRelease.id == model.published_release_id)
    )
    if release is None:
        return None
    artifact = registry.fetch(session, release.artifact_id)
    views = [v["name"] for v in artifact.model["views"] if v.get("public", True)]
    members = published_members(release.cube_metadata, views, artifact.definition)
    return PublishedSemanticModel(
        id=model.id,
        name=artifact.definition.get("name", model.id),
        description=artifact.definition.get("description", ""),
        localizations=artifact.definition.get("localizations", {}),
        semantic_revision=release.semantic_revision,
        views=[m.name for m in members],
        release_id=release.id,
        artifact_id=artifact.id,
        members=members,
        timezone=release.timezone or "UTC",
        space_id=model.space_id,
    )


def _context(
    session: Session,
    space_id: str,
    resources: list[Resource],
    repo: CodeRepo | None = None,
    files: dict[str, str] | None = None,
) -> Context:
    cache: dict[str, PublishedSemanticModel | None] = {}

    table = (
        instances.table(session, repo.tenant_id, PRODUCTION, space_id, resources, files)
        if repo is not None and files is not None
        else {}
    )

    env = (
        session.scalar(
            select(CodeEnvironment).where(
                CodeEnvironment.repo_id == repo.id, CodeEnvironment.name == "production"
            )
        )
        if repo is not None
        else None
    )
    connections: dict[str, str] = dict(env.connections) if env else {}
    uploads: dict[str, str] = dict(env.uploads) if env else {}

    def published(code: str) -> PublishedSemanticModel | None:
        if code not in cache:
            cache[code] = _published_model(session, space_id, table.get(("model", code), code))
        return cache[code]

    revisions: dict[str, int] = {}

    def revision(dataset: str) -> int:

        if dataset not in revisions:
            revisions[dataset] = live_revision(dataset)
        return revisions[dataset]

    def live_revision(dataset: str) -> int:
        live = session.scalar(
            select(DatasetCollection.published_revision).where(
                DatasetCollection.id == table.get(("dataset", dataset), dataset)
            )
        )
        return live or 1

    tenant = repo.tenant_id if repo is not None else str(session.info.get("tenant_id", "default"))
    connection, connection_name = instances.connections(session, tenant, space_id, connections)
    return Context(
        space_id=space_id,
        published_model=published,
        connection=connection,
        connection_name=connection_name,
        upload=lambda dataset, table: uploads.get(f"{dataset}.{table}"),
        revision=revision,
        chart_codes={r.code for r in resources if r.kind == "chart"},
        registrations=space_connections.visible(session, space_id),
    )


def _decode(resource: Resource, files: dict[str, str], ctx: Context) -> Decoded:
    own = files_of(resource, files)
    if resource.kind == "dataset":
        draft, issues = dataset_codec.decode(resource, own, ctx)
        return Decoded(resource, draft.name if draft else resource.code, draft, issues)
    if resource.kind == "model":
        model, issues = model_codec.decode(resource, own, ctx)
        return Decoded(resource, model.name if model else resource.code, model, issues)
    if resource.kind == "table":
        spec, issues = table_codec.decode(resource, own, ctx)
        return Decoded(resource, spec.name if spec else resource.code, spec, issues)
    if resource.kind == "workflow":
        flow, issues = workflow_codec.decode(resource, own, ctx)
        return Decoded(resource, flow.name if flow else resource.code, flow, issues)
    if resource.kind == "script":
        script, issues = script_codec.decode(resource, own, ctx)
        return Decoded(resource, script.name if script else resource.code, script, issues)
    name, document, issues = report_codec.decode(resource, own, ctx)
    return Decoded(resource, name, document, issues)


_GONE = "这个空间里已经没有它：被删除了，或编码改了"
_REPORT_NAMES = {
    "chart": "图表",
    "dashboard": "看板",
    "graphic": "可视化图表",
    "perspective": "透视表",
}


def _cross_check(decoded: list[Decoded], files: dict[str, str]) -> list[Issue]:

    datasets = {d.resource.code: d.definition for d in decoded if d.resource.kind == "dataset"}

    bound: dict[str, str] = {
        d.definition.id: d.resource.code
        for d in decoded
        if d.resource.kind == "dataset" and isinstance(d.definition, DatasetCollectionDraft)
    }
    models = {d.resource.code: d.definition for d in decoded if d.resource.kind == "model"}
    charts = {d.resource.code for d in decoded if d.resource.kind == "chart"}

    tables: dict[str, tuple[str, DatasetSpec]] = {}
    for d in decoded:
        if d.resource.kind == "table" and isinstance(d.definition, DatasetSpec):
            entry = (d.resource.code, d.definition)
            tables[d.resource.code] = tables[d.definition.id] = entry
    issues: list[Issue] = []
    for item in decoded:
        resource = item.resource
        path = resource.file(MANIFEST_OF[resource.kind])
        if resource.kind == "workflow" and isinstance(item.definition, WorkflowDefinition):
            issues += _keyless_incremental(path, item.definition, tables)
        if resource.kind == "model" and isinstance(item.definition, SemanticModelDraft):
            for cube, binding in item.definition.bindings.items():
                if not binding.collection_id:
                    continue
                code = bound.get(binding.collection_id, binding.collection_id)
                target = datasets.get(code, False)
                if target is False:
                    issues.append(
                        Issue(
                            resource.file(f"cubes/{cube}.yml"),
                            f"数据集 {code} 不在仓库里（模型「{item.name}」绑着它，{_GONE}）："
                            "一起删除这个模型，或改绑别的数据集",
                        )
                    )
                elif isinstance(target, DatasetCollectionDraft) and binding.table_id not in {
                    t.id for t in target.tables
                }:
                    issues.append(
                        Issue(
                            resource.file(f"cubes/{cube}.yml"),
                            f"数据集 {code} 里没有表 {binding.table_id}；"
                            f"{available_tables_summary(target.tables)}",
                        )
                    )
        if resource.kind not in ("chart", "dashboard", "graphic", "perspective"):
            continue
        refs: list[tuple[str, Any, Any]] = []
        own = files_of(resource, files)
        manifest = load_yaml(own.get(f"{resource.kind}.yaml", ""), path, [])
        if resource.kind in ("chart", "perspective"):
            refs.append((path, manifest.get("model"), manifest.get("view")))
        if resource.kind in ("graphic", "perspective") and manifest.get("dataset"):
            dataset, table = str(manifest["dataset"]), manifest.get("table")
            target = datasets.get(dataset, False)
            if target is False:
                issues.append(
                    Issue(
                        path,
                        f"{_REPORT_NAMES[resource.kind]}「{item.name}」用到的数据集 {dataset} "
                        f"不在仓库里（{_GONE}）：一起删除它，或改用别的数据集",
                    )
                )
            elif isinstance(target, DatasetCollectionDraft) and table not in {
                t.id for t in target.tables
            }:
                issues.append(
                    Issue(
                        path,
                        f"数据集 {dataset} 里没有表 {table}；"
                        f"{available_tables_summary(target.tables)}",
                    )
                )
        else:
            for name, text in own.items():
                if name.startswith("charts/"):
                    chart = load_yaml(text, resource.file(name), [])
                    refs.append((resource.file(name), chart.get("model"), chart.get("view")))
            for tile in manifest.get("tiles") or []:
                ref = (tile.get("properties") or {}).get("chart")
                if tile.get("type") == "saved_chart" and ref is not None and str(ref) not in charts:
                    issues.append(
                        Issue(
                            path,
                            f"看板「{item.name}」引用的图表 {ref} 不在仓库里（{_GONE}）："
                            "把这个图块移出看板，或一起删除看板",
                        )
                    )
        for where, model_code, view in refs:
            if not model_code:
                continue
            target = models.get(str(model_code), False)
            if target is False:
                issues.append(
                    Issue(
                        where,
                        f"{_REPORT_NAMES[resource.kind]}「{item.name}」用到的模型 {model_code} "
                        f"不在仓库里（{_GONE}）：一起删除它，或改用别的模型",
                    )
                )
            elif isinstance(target, SemanticModelDraft) and view not in {
                v.get("name") for v in target.native.get("views") or []
            }:
                issues.append(Issue(where, f"模型 {model_code} 里没有视图 {view}"))
    return issues


def _keyless_incremental(
    path: str, flow: WorkflowDefinition, tables: dict[str, tuple[str, DatasetSpec]]
) -> list[Issue]:

    issues: list[Issue] = []
    for node in flow.spec.nodes:
        if node.kind != "land" or node.config.get("mode") != "incremental":
            continue
        found = tables.get(str(node.config.get("dataset_id") or ""))
        if found is not None and not found[1].primary_key:
            issues.append(
                Issue(
                    path,
                    f"落地节点「{node.label}」按增量写入表 {found[0]}，"
                    "但这张表没有主键：给表设主键，或把写入方式改成整表覆盖",
                )
            )
    return issues


def _scan(
    session: Session, principal: Principal, space_id: str, change_id: str | None
) -> tuple[list[Decoded], list[Issue], dict[str, str], dict[str, str]]:
    _space, repo, _level = service._access(session, principal, space_id, "view")
    store = service._store(repo)
    files, blobs = _texts(session, repo, store, change_id)
    decoded, issues = _decode_all(session, repo, files)
    return decoded, issues, files, blobs


def _scan_for_read(
    session: Session, principal: Principal, space_id: str, change_id: str | None
) -> tuple[list[Decoded], list[Issue], dict[str, str], dict[str, str]]:

    decoded, extra, files, blobs = _scan(session, principal, space_id, change_id)
    hidden = visibility.hidden(
        session, principal, spaces.require_space(session, principal, space_id), files
    )
    if not hidden:
        return decoded, extra, files, blobs
    return (
        [d for d in decoded if not hidden.directory(d.resource.directory)],
        [i for i in extra if not hidden.path(i.path)],
        {p: t for p, t in files.items() if not hidden.path(p)},
        {p: b for p, b in blobs.items() if not hidden.path(p)},
    )


_DECODED: ContextVar[dict[Any, Any] | None] = ContextVar("decoded_trees", default=None)


@contextmanager
def decoding() -> Iterator[None]:
    if _DECODED.get() is not None:
        yield
        return
    token = _DECODED.set({})
    try:
        yield
    finally:
        _DECODED.reset(token)


def _decode_all(
    session: Session, repo: Any, files: dict[str, str]
) -> tuple[list[Decoded], list[Issue]]:
    memo = _DECODED.get()
    if memo is None:
        return _decode_tree(session, repo, files)
    digest = hashlib.sha256(repo.id.encode())
    for path in sorted(files):
        digest.update(b"\0" + path.encode() + b"\0" + files[path].encode())
    key = digest.hexdigest()
    if key not in memo:
        memo[key] = _decode_tree(session, repo, files)
    decoded: tuple[list[Decoded], list[Issue]] = memo[key]
    return decoded


def _decode_tree(
    session: Session, repo: Any, files: dict[str, str]
) -> tuple[list[Decoded], list[Issue]]:
    resources, issues = discover(files)
    ctx = _context(session, repo.space_id, resources, repo, files)
    ctx.script = script_codec.lookup(resources, files)
    decoded = [_decode(r, files, ctx) for r in resources]
    return (
        decoded,
        issues
        + _cross_check(decoded, files)
        + _direct_checks(session, repo.space_id, decoded)
        + metric_code_issues(session, repo.tenant_id, files),
    )


def metric_code_issues(session: Session, tenant_id: str, files: dict[str, str]) -> list[Issue]:
    from modules.governance import metric_code

    return metric_code.tree_issues(session, tenant_id, files)


def _direct_checks(session: Session, space_id: str, decoded: list[Decoded]) -> list[Issue]:

    datasets = _datasets_by_id(decoded)
    issues: list[Issue] = []
    with models.direct_lookups(session):
        for item in decoded:
            issues += _direct_issues(session, space_id, item, datasets)
    return issues


def _datasets_by_id(decoded: list[Decoded]) -> dict[str, DatasetCollectionDraft]:
    return {
        d.definition.id: d.definition
        for d in decoded
        if d.resource.kind == "dataset" and isinstance(d.definition, DatasetCollectionDraft)
    }


def _direct_issues(
    session: Session, space_id: str, item: Decoded, datasets: dict[str, DatasetCollectionDraft]
) -> list[Issue]:
    draft = item.definition
    if item.resource.kind != "model" or not isinstance(draft, SemanticModelDraft):
        return []
    issues: list[Issue] = []
    entries = {}
    for cube, binding in draft.bindings.items():
        target = datasets.get(binding.collection_id or "")
        entry = (
            next((t for t in target.tables if t.id == binding.table_id), None) if target else None
        )
        if entry is not None:
            entries[cube] = entry
    if not any(entry.direct for entry in entries.values()) and not any(
        b.registration_id for b in draft.bindings.values()
    ):
        broken = registry.broken_sql(without_synonyms(draft.native))
        if broken:
            issues.append(Issue(item.resource.file(MANIFEST_OF["model"]), broken))
        return issues
    for where, message in models.direct_problems(
        session, draft.space_id or space_id, draft.bindings, entries, native=draft.native
    ):
        path = (
            item.resource.file(f"cubes/{where}.yml")
            if where
            else item.resource.file(MANIFEST_OF["model"])
        )
        issues.append(Issue(path, message))
    return issues


def validate_files(session: Session, repo: Any, files: dict[str, str]) -> list[CodeIssue]:

    decoded, extra = _decode_all(session, repo, files)
    return _all_issues(session, decoded, extra)


def _all_issues(session: Session, decoded: list[Decoded], extra: list[Issue]) -> list[CodeIssue]:

    found = [i for d in decoded for i in d.issues] + extra
    found += dryrun.sql_issues(session, [(d.resource, d.definition) for d in decoded])
    return [_issue(i) for i in found]


def _issue(item: Issue) -> CodeIssue:
    return CodeIssue(path=item.path, message=item.message, severity=item.severity)


def problems(session: Session, principal: Principal, space_id: str) -> CodeProblems:

    space, repo, level = service._peek(session, principal, space_id)
    if service._rank(level) < service._rank("view"):
        raise service.code_forbidden(level, "view")
    now = datetime.now(timezone.utc)
    env = (
        session.scalar(
            select(CodeEnvironment).where(
                CodeEnvironment.repo_id == repo.id, CodeEnvironment.name == PRODUCTION
            )
        )
        if repo is not None
        else None
    )
    commit = env.deployed_commit if env is not None else None
    if repo is None or not commit:
        return CodeProblems(
            problems=[],
            checked_at=now,
            checked_commit=None,
            access=_access_problems(session, repo.tenant_id, space_id) if repo else [],
        )
    store = service._store(repo)
    try:
        files = {
            path: engine.get_blob(store, blob).decode()
            for path, blob in engine.files_at(store, commit).items()
        }
    except KeyError:
        log.warning("problems_commit_unreadable repo=%s commit=%s", repo.id, commit)
        return CodeProblems(problems=[], checked_at=now, checked_commit=None)
    decoded, _extra = _decode_all(session, repo, files)
    ctx = _context(session, space_id, [d.resource for d in decoded], repo, files)
    found = validation.validate(
        files,
        ctx.published_model,
        {(d.resource.kind, d.resource.code): d.issues for d in decoded},
    )

    hidden = service._hidden(session, principal, space, files)
    unseen = {
        (d.resource.kind, d.resource.code)
        for d in decoded
        if hidden.directory(d.resource.directory)
    }
    return CodeProblems(
        problems=_with_suggestions(
            session,
            repo.tenant_id,
            repo.space_id,
            [p for p in found if (p.kind, p.code) not in unseen],
            ctx.published_model,
        ),
        checked_at=now,
        checked_commit=commit,
        environment=PRODUCTION,
        access=_access_problems(session, repo.tenant_id, space_id),
    )


def _access_problems(session: Session, tenant: str, space_id: str) -> list[CodeAccessProblem]:
    from modules.governance import access_groups

    return [
        CodeAccessProblem.model_validate(p) for p in access_groups.stale(session, tenant, space_id)
    ]


_FIXABLE = {"dimension", "metric", "filter", "sorting", "custom_metric"}


def _with_suggestions(
    session: Session,
    tenant_id: str,
    space_id: str,
    found: list[CodeProblem],
    published: Any,
) -> list[CodeProblem]:

    from modules.codebase.renames import suggest_field

    drafts: dict[str, dict[str, Any] | None] = {}
    out: list[CodeProblem] = []
    for problem in found:
        if problem.error_type not in _FIXABLE or not problem.field or not problem.explore:
            out.append(problem)
            continue
        code, _, view = problem.explore.partition("__")
        if code not in drafts:
            row = session.get(
                SemanticModel,
                instances.resolve(session, "model", tenant_id, PRODUCTION, space_id, code),
            )
            drafts[code] = row.draft if row is not None and isinstance(row.draft, dict) else None
        draft = drafts[code]
        suggestion = (
            suggest_field(
                draft.get("native") or {}, draft.get("lineage") or {}, view, problem.field
            )
            if draft is not None
            else None
        )
        if suggestion is None:
            out.append(problem)
            continue
        model = published(code)
        member = suggestion.removeprefix(f"{view}_")
        label = next(
            (
                m.label
                for v in (model.members if model is not None else [])
                if v.name == view
                for m in [*v.dimensions, *v.measures]
                if m.name == member
            ),
            member,
        )
        out.append(problem.model_copy(update={"suggestion": suggestion, "suggestion_label": label}))
    return out


def list_resources(
    session: Session, principal: Principal, space_id: str, change_id: str | None
) -> list[CodeResource]:
    decoded, extra, _files, _blobs = _scan_for_read(session, principal, space_id, change_id)
    out = []
    for item in decoded:
        prefix = item.resource.directory + "/" if item.resource.directory else ""
        mine = item.issues + [i for i in extra if i.path.startswith(prefix)]
        out.append(
            CodeResource(
                kind=item.resource.kind,
                code=item.resource.code,
                directory=item.resource.directory,
                name=item.name,
                errors=sum(i.severity == "error" for i in mine),
                warnings=sum(i.severity == "warning" for i in mine),
            )
        )
    return out


def check(
    session: Session, principal: Principal, space_id: str, change_id: str | None
) -> CodeCheck:
    decoded, extra, _files, _blobs = _scan_for_read(session, principal, space_id, change_id)
    return CodeCheck(issues=_all_issues(session, decoded, extra))


def _find(decoded: list[Decoded], kind: str, code: str) -> Decoded | None:
    group = REPORT_KINDS
    return next(
        (
            d
            for d in decoded
            if d.resource.code == code
            and (d.resource.kind == kind or (kind in group and d.resource.kind in group))
        ),
        None,
    )


def _document(item: Decoded, extra: list[Issue], blobs: dict[str, str]) -> CodeResourceDocument:
    prefix = item.resource.directory + "/" if item.resource.directory else ""
    return CodeResourceDocument(
        kind=item.resource.kind,
        code=item.resource.code,
        directory=item.resource.directory,
        name=item.name,
        files={p[len(prefix) :]: b for p, b in blobs.items() if p.startswith(prefix)},
        definition=item.definition.model_dump(mode="json", by_alias=True)
        if item.definition
        else None,
        issues=[_issue(i) for i in item.issues + [i for i in extra if i.path.startswith(prefix)]],
    )


def get_resource(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str | None,
    kind: str,
    code: str,
) -> CodeResourceDocument:

    _space, repo, _level = service._access(session, principal, space_id, "view")
    store = service._store(repo)
    committed, work, _change = service._current(session, repo, store, change_id)
    blobs = service._overlay(committed, work)
    resources, extra = discover(blobs)
    hidden = visibility.hidden(
        session, principal, spaces.require_space(session, principal, space_id), blobs
    )
    target = next(
        (
            r
            for r in resources
            if r.code == code
            and (r.kind == kind or (kind in REPORT_KINDS and r.kind in REPORT_KINDS))
            and not hidden.directory(r.directory)
        ),
        None,
    )
    if target is None or target.kind != kind:
        raise NotFoundError("资源不存在")
    needed = [r for r in resources if r.kind in _NEEDS.get(target.kind, ())]

    read = [target, *needed, *(r for r in resources if r.kind in ("dataset", "script"))]
    dirs = tuple({r.directory + "/" for r in read})
    files = {p: engine.get_blob(store, b).decode() for p, b in blobs.items() if p.startswith(dirs)}
    ctx = _context(session, repo.space_id, resources, repo, files)
    ctx.script = script_codec.lookup(resources, files)
    item = _decode(target, files, ctx)
    others = [_decode(r, files, ctx) for r in needed if r != target]
    if target.kind == "dashboard":
        others += [Decoded(r, r.code, None, []) for r in resources if r.kind == "chart"]
    prefix = target.directory + "/"
    own = {p: t for p, t in files.items() if p.startswith(prefix)}
    extra += [i for i in _cross_check([item, *others], files) if i.path.startswith(prefix)]
    with models.direct_lookups(session):
        extra += _direct_issues(session, repo.space_id, item, _datasets_by_id([item, *others]))
    extra += metric_code_issues(session, repo.tenant_id, own)
    return _document(
        item,
        [i for i in extra if not hidden.path(i.path)],
        {p: b for p, b in blobs.items() if p.startswith(prefix) and not hidden.path(p)},
    )


_NEEDS: dict[str, tuple[str, ...]] = {
    "model": ("dataset",),
    "chart": ("model",),
    "perspective": ("model", "dataset"),
    "graphic": ("dataset",),
    "dashboard": ("model",),
    "workflow": ("table",),
}


def get_resource_at(
    session: Session,
    principal: Principal,
    space_id: str,
    kind: str,
    code: str,
    at: str,
    parent: bool,
) -> CodeResourceDocument:

    space, repo, _level = service._access(session, principal, space_id, "view")
    store = service._store(repo)
    try:
        commit = engine.read_commit(store, at)
    except KeyError:
        raise NotFoundError("提交不存在") from None
    if parent:
        if not commit.parents:
            raise NotFoundError("资源不存在")
        at = commit.parents[0]
    blobs = engine.files_at(store, at)
    files = {p: engine.get_blob(store, b).decode() for p, b in blobs.items()}
    decoded, issues = _decode_all(session, repo, files)
    item = _find(decoded, kind, code)

    main = engine.files_at(store, service._ref(session, repo, service.MAIN).commit_sha)
    if (
        item is None
        or item.resource.kind != kind
        or service._hidden(session, principal, space, blobs, main).directory(
            item.resource.directory
        )
    ):
        raise NotFoundError("资源不存在")
    return _document(item, issues, blobs)


def _validated(kind: str, code: str, space_id: str, definition: dict[str, Any]) -> BaseModel:
    try:
        if kind == "dataset":
            return DatasetCollectionDraft.model_validate(
                definition | {"id": code, "space_id": space_id}
            )
        if kind == "model":
            return SemanticModelDraft.model_validate(
                definition | {"id": code, "space_id": space_id, "row_policy": None}
            )
        if kind == "table":
            return DatasetSpec.model_validate(definition | {"id": code, "space_id": space_id})
        if kind == "workflow":
            flow = WorkflowDefinition.model_validate(definition)

            flow_registry.pin_versions(flow.spec)
            return flow
        if kind == "script":
            return ScriptDefinition.model_validate(definition)
        return ReportDocument.model_validate(definition)
    except ValidationError as error:
        raise InvalidRequestError(
            "；".join(i.message for i in pydantic_issues("", error))[:2000]
        ) from None


class _SavePlan(NamedTuple):
    resource: Resource
    changes: dict[str, str | None]
    files: dict[str, str]
    blobs: dict[str, str]


def _output_columns(
    session: Session, ctx: Context, code: str, table_ids: list[str]
) -> dict[str, list[str]]:

    collection = ctx.instance("dataset", code)
    out: dict[str, list[str]] = {}
    for table in table_ids:
        asset = internal_asset_id(collection, table)
        if table_assets.dataset_exists(session, asset):
            out[table] = [c.column for c in table_assets.get_dataset(session, asset).columns]
    return out


def _table_lineage(value: dict[str, Any] | None) -> TableLineage | None:
    return TableLineage.model_validate(value) if value else None


def _with_lineage(session: Session, ctx: Context, code: str, validated: Any) -> Any:

    if isinstance(validated, SemanticModelDraft):
        return validated.model_copy(
            update={"lineage": lineage.normalize_model(validated.native, validated.lineage)}
        )
    if isinstance(validated, DatasetCollectionDraft):
        rows = [
            t.model_dump(mode="json", include={"id", "columns", "lineage"})
            for t in validated.tables
        ]
        outputs = _output_columns(session, ctx, code, [t.id for t in validated.tables])
        tidy = lineage.normalize_dataset(rows, outputs)
        return validated.model_copy(
            update={
                "tables": [
                    t.model_copy(update={"lineage": _table_lineage(tidy[t.id])})
                    for t in validated.tables
                ]
            }
        )
    return validated


def _plan_save(
    session: Session,
    principal: Principal,
    space: Any,
    repo: Any,
    change_id: str | None,
    kind: str,
    code: str,
    *,
    definition: dict[str, Any],
    base: dict[str, str] | None,
    directory: str | None = None,
    name: str | None = None,
    scanned: tuple[list[Decoded], dict[str, str], dict[str, str]] | None = None,
) -> _SavePlan:

    if kind == "graphic":
        raise InvalidRequestError(report_library.GRAPHIC_RETIRED)
    if scanned is None:
        decoded, _extra, files, blobs = _scan(session, principal, space.id, change_id)
    else:
        decoded, files, blobs = scanned
    item = _find(decoded, kind, code)
    if item is not None and item.resource.kind != kind:
        raise ConflictError(f"编码 {code} 已被另一个 {item.resource.kind} 占用")
    if item is None:
        folder = normalize_path(directory or code)
        if folder.rpartition("/")[2] != code:
            raise InvalidRequestError("资源目录名必须等于编码")
        resource = Resource(kind, code, folder)  # type: ignore[arg-type]
        if any(p == folder or p.startswith(folder + "/") for p in files):
            raise ConflictError("目录已存在，不能在这里新建资源")
    else:
        resource = item.resource
    prefix = resource.directory + "/" if resource.directory else ""
    current = {p[len(prefix) :]: b for p, b in blobs.items() if p.startswith(prefix)}
    if base is not None and base != current:
        raise ConflictError("资源已被其他人修改，请重新读取后再保存", code=ErrorCode.EDIT_CONFLICT)
    if kind == "model" and "timezone" not in definition:
        keep = item.definition if item is not None else None
        definition = {
            **definition,
            "timezone": keep.timezone
            if isinstance(keep, SemanticModelDraft)
            else system_timezone.rules(session).timezone,
        }
    validated = _validated(kind, code, space.id, definition)
    ctx = _context(session, space.id, discover(files)[0], repo, files)
    ctx.script = script_codec.lookup(discover(files)[0], files)
    ctx.dataset_tables = {
        (d.resource.code, table.id)
        for d in decoded
        if isinstance(d.definition, DatasetCollectionDraft)
        for table in d.definition.tables
    }
    own = files_of(resource, files)
    validated = _with_lineage(session, ctx, code, validated)
    try:
        if isinstance(validated, DatasetCollectionDraft):
            changes = dataset_codec.encode(validated, own, ctx)
        elif isinstance(validated, SemanticModelDraft):
            changes = model_codec.encode(validated, own, ctx)
        elif isinstance(validated, DatasetSpec):
            changes = table_codec.encode(validated, own, ctx)
        elif isinstance(validated, WorkflowDefinition):
            changes = workflow_codec.encode(code, validated, own, ctx)
        elif isinstance(validated, ScriptDefinition):
            changes = script_codec.encode(code, validated, own, ctx)
        else:
            assert isinstance(validated, ReportDocument)
            changes = report_codec.encode(
                kind,  # type: ignore[arg-type]
                name or (item.name if item else code),
                code,
                validated,
                own,
                ctx,
            )
    except CodecError as error:
        raise InvalidRequestError(str(error)) from None
    return _SavePlan(resource, changes, files, blobs)


def validate_resource(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str | None,
    kind: str,
    code: str,
    definition: dict[str, Any],
    live_notes: list[str] | None = None,
) -> list[str]:

    space, repo, _level = service._access(session, principal, space_id, "view")
    try:
        plan = _plan_save(
            session, principal, space, repo, change_id, kind, code, definition=definition, base=None
        )
    except AppError as error:
        return [part for part in error.message.split("；") if part]
    overlay = dict(plan.files)
    for name, text in plan.changes.items():
        path = plan.resource.file(name)
        if text is None:
            overlay.pop(path, None)
        else:
            overlay[path] = text
    decoded, extra = _decode_all(session, repo, overlay)
    item = _find(decoded, kind, code)
    if item is None:
        return ["保存之后找不到这份资源（编码或目录不对）"]
    prefix = item.resource.directory + "/" if item.resource.directory else ""
    mine = item.issues + [i for i in extra if i.path.startswith(prefix)]
    errors = [f"{i.path}：{i.message}" for i in mine if i.severity == "error"]
    if kind == "model" and not errors:
        from modules.codebase import applying
        from modules.governance import spaces

        session.info.setdefault("reachable_space_ids", spaces.reachable_ids(session, principal))
        with applying._decoding():
            _draft, found = applying.native_errors(session, repo, overlay, item.resource.directory)
            errors = [str(issue["message"]) for issue in found.values()]
            if live_notes is not None and not errors:
                warnings: list[str] = []
                _draft, now = applying.native_errors(
                    session,
                    repo,
                    overlay,
                    item.resource.directory,
                    live=True,
                    warnings=warnings,
                )
                live_notes += [str(v["message"]) for k, v in now.items() if k not in found]
                live_notes += warnings
    return errors


def save_resource(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    kind: str,
    code: str,
    body: CodeResourceSave,
) -> CodeResourceDocument:
    space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    plan = _plan_save(
        session,
        principal,
        space,
        repo,
        change_id,
        kind,
        code,
        definition=body.definition,
        base=body.base,
        directory=body.directory,
        name=body.name,
    )
    for name, text in sorted(plan.changes.items()):
        path = plan.resource.file(name)
        if text is None:
            service.delete_file(session, principal, space_id, change_id, path, plan.blobs[path])
        elif plan.files.get(path) != text:
            service.save_file(
                session,
                principal,
                space_id,
                change_id,
                CodeFileSave(path=path, content=text, expected_blob=plan.blobs.get(path)),
            )
    return get_resource(session, principal, space_id, change_id, kind, code)


def delete_resource(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    kind: str,
    code: str,
    base: dict[str, str],
) -> None:

    service._access(session, principal, space_id, "edit", write=True)
    decoded, _extra, _files, blobs = _scan(session, principal, space_id, change_id)
    item = _find(decoded, kind, code)
    if item is None or item.resource.kind != kind:
        raise NotFoundError("资源不存在")
    prefix = item.resource.directory + "/" if item.resource.directory else ""
    current = {p[len(prefix) :]: b for p, b in blobs.items() if p.startswith(prefix)}
    if base != current:
        raise ConflictError("资源已被其他人修改，请重新读取后再删除", code=ErrorCode.EDIT_CONFLICT)
    for name, blob in sorted(current.items()):
        service.delete_file(session, principal, space_id, change_id, prefix + name, blob)


def _ref(index: references.Index, decoded: list[Decoded], ref: references.Ref) -> CodeResourceRef:
    names = {(d.resource.kind, d.resource.code): d.name for d in decoded}
    return CodeResourceRef(kind=ref[0], code=ref[1], name=names.get(ref, ref[1]))  # type: ignore[arg-type]


def references_of(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str | None,
    kind: str,
    code: str,
) -> CodeReferences:
    decoded, _extra, files, _blobs = _scan_for_read(session, principal, space_id, change_id)
    index = references.Index([d.resource for d in decoded], files)
    me = (kind, code)
    if me not in index.by_ref:
        raise NotFoundError("资源不存在")
    return CodeReferences(
        uses=[_ref(index, decoded, r) for r in sorted(index.edges[me])],
        used_by=[_ref(index, decoded, r) for r in sorted(index.used_by(me))],
        downstream=[_ref(index, decoded, r) for r in sorted(index.downstream({me}))],
    )


def impact(session: Session, principal: Principal, space_id: str, change_id: str) -> CodeImpact:

    space, repo, _level = service._access(session, principal, space_id, "view")
    store = service._store(repo)
    change = service._change(session, repo, change_id)
    head = service._ref(session, repo, change.branch).commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    before = service._base_files(store, head, main)
    decoded, _extra, files, blobs = _scan_for_read(session, principal, space_id, change_id)

    hidden = service._hidden(session, principal, space, before, blobs)
    before = {p: b for p, b in before.items() if not hidden.path(p)}
    paths = {path for path, _kind in engine.diff(before, blobs)}
    old_files = {p: engine.get_blob(store, b).decode() for p, b in before.items()}
    resources = [d.resource for d in decoded]
    gone = [
        r
        for r in discover(old_files)[0]
        if (r.kind, r.code) not in {(x.kind, x.code) for x in resources}
    ]

    def touched(resource: Resource) -> bool:
        prefix = resource.directory + "/" if resource.directory else ""
        return any(p.startswith(prefix) for p in paths)

    changed = {(r.kind, r.code) for r in [*resources, *gone] if touched(r)}
    index = references.Index(resources, files)
    old_index = references.Index(discover(old_files)[0], old_files)

    affected = index.downstream({r for r in changed if r in index.by_ref}) | {
        source
        for r in changed
        if r not in index.by_ref
        for source in old_index.downstream({r})
        if source in index.by_ref
    }
    return CodeImpact(
        changed=[_ref(index, decoded, r) for r in sorted(changed)],
        affected=[_ref(index, decoded, r) for r in sorted(affected - changed)],
    )


def rename_resource(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    kind: str,
    code: str,
    body: CodeResourceRename,
) -> CodeResourceDocument:

    if kind == "graphic":
        raise InvalidRequestError(report_library.GRAPHIC_RETIRED)
    space, _repo, _level = service._access(session, principal, space_id, "edit", write=True)
    decoded, _extra, files, blobs = _scan(session, principal, space_id, change_id)
    item = _find(decoded, kind, code)

    if (
        item is None
        or item.resource.kind != kind
        or service._hidden(session, principal, space, files).directory(item.resource.directory)
    ):
        raise NotFoundError("资源不存在")
    to = body.to.strip()
    pattern = _REPORT_CODE if kind in REPORT_KINDS else IDENTIFIER
    if to == code or not pattern.match(to):
        raise InvalidRequestError(f"新编码不合法：{to}")
    if _find(decoded, kind, to) is not None:
        raise ConflictError(f"编码 {to} 已被占用")
    resource = item.resource
    parent, _, last = resource.directory.rpartition("/")
    if last != code:
        raise InvalidRequestError("资源目录名不等于编码，不能用改编码；请在代码页手工移动")
    directory = f"{parent}/{to}" if parent else to
    if any(p == directory or p.startswith(directory + "/") for p in files):
        raise ConflictError(f"目录 {directory} 已存在")
    index = references.Index([d.resource for d in decoded], files)
    moved = {f"{directory}/{rel}": text for rel, text in files_of(resource, files).items()}
    rewritten = {
        index.by_ref[source].file(rel): text
        for source in index.used_by((kind, code))
        for rel, text in references.rewrite(index, index.by_ref[source], (kind, code), to).items()
    }

    for rel in files_of(resource, files):
        path = resource.file(rel)
        service.delete_file(session, principal, space_id, change_id, path, blobs[path])
    for path, text in sorted({**moved, **rewritten}.items()):
        service.save_file(
            session,
            principal,
            space_id,
            change_id,
            CodeFileSave(path=path, content=text, expected_blob=blobs.get(path)),
            allow_graphic=True,
        )
    return get_resource(session, principal, space_id, change_id, kind, to)


def move_resource(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    kind: str,
    code: str,
    body: CodeResourceMove,
) -> CodeResourceDocument:

    if kind not in REPORT_KINDS:
        raise InvalidRequestError("只有报表能在目录里移动；别的资源请在代码页移动目录")
    if kind == "graphic":
        raise InvalidRequestError(report_library.GRAPHIC_RETIRED)
    _space, _repo, _level = service._access(session, principal, space_id, "edit", write=True)
    decoded, _extra, files, blobs = _scan(session, principal, space_id, change_id)
    item = _find(decoded, kind, code)
    if item is None or item.resource.kind != kind:
        raise NotFoundError("资源不存在")
    resource = item.resource
    parent = normalize_path(body.parent) if body.parent.strip() else ""
    directory = f"{parent}/{code}" if parent else code
    if directory == resource.directory:
        return get_resource(session, principal, space_id, change_id, kind, code)
    owners = {d.resource.directory for d in decoded if d.resource.directory}
    if parent and any(parent == o or parent.startswith(o + "/") for o in owners):
        raise InvalidRequestError(f"不能放进另一个资源的目录里：{parent}")
    if any(p == directory or p.startswith(directory + "/") for p in files):
        raise ConflictError(f"目录 {directory} 已存在")
    moved = {f"{directory}/{rel}": text for rel, text in files_of(resource, files).items()}

    for rel in files_of(resource, files):
        path = resource.file(rel)
        service.delete_file(session, principal, space_id, change_id, path, blobs[path])
    for path, text in sorted(moved.items()):
        service.save_file(
            session,
            principal,
            space_id,
            change_id,
            CodeFileSave(path=path, content=text, expected_blob=None),
        )
    return get_resource(session, principal, space_id, change_id, kind, code)
