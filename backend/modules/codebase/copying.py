from __future__ import annotations

import hashlib
import json
import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.code import (
    CodeApplyBlocker,
    CodeApplyRecord,
    CodeCopyCheck,
    CodeCopyItem,
    CodeCopyRequest,
)
from contracts.errors import (
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
)
from db.code_models import CodeApply, CodeCopy, CodeRepo, FactoryImportSeed
from db.models import DataVersion, TableAsset
from modules.codebase import (
    access,
    applying,
    instances,
    merging,
    references,
    row_policy_quota,
    service,
    visibility,
)
from modules.codebase.codecs import (
    IDENTIFIER,
    MANIFEST_OF,
    PRODUCTION,
    Resource,
    discover,
    dump_yaml,
    files_of,
    load_yaml,
)
from modules.data_platform.materialize import internal_asset_id
from modules.governance.audit import record
from modules.governance.tokens import Principal

REPORTS = ("chart", "dashboard")
NAME_SUFFIX = "（副本）"


@dataclass
class CopyPlan:
    files: dict[str, str]
    after: dict[str, str]

    copies: dict[tuple[str, str], tuple[str, str]] = field(default_factory=dict)


def _free(code: str, taken: set[str]) -> str:

    base = f"{code}_copy"
    candidate, n = base, 2
    while candidate in taken:
        candidate, n = f"{base}{n}", n + 1
    return candidate


def _sibling(resource: Resource, code: str) -> str:
    parent = resource.directory.rpartition("/")[0]
    return f"{parent}/{code}" if parent else code


def plan(
    files: dict[str, str], kind: str, code: str, to: str | None, *, datasets: bool, reports: bool
) -> CopyPlan:

    resources, _issues = discover(files)
    by_ref: dict[tuple[str, str], Resource] = {(r.kind, r.code): r for r in resources}
    source = by_ref.get((kind, code))
    if source is None:
        raise NotFoundError(f"{code} 不存在")
    if source.directory.rpartition("/")[2] != code:
        raise InvalidRequestError("资源目录名不等于编码，不能复制；请在代码页手工处理")
    index = references.Index(resources, files)
    taken = {r.code for r in resources}
    out = CopyPlan(files=files, after=dict(files))

    def add(resource: Resource, new: str) -> None:
        directory = _sibling(resource, new)
        if any(p == directory or p.startswith(directory + "/") for p in out.after):
            raise ConflictError(f"目录 {directory} 已存在")
        taken.add(new)
        out.copies[(resource.kind, resource.code)] = (new, directory)
        for rel, text in files_of(resource, files).items():
            out.after[f"{directory}/{rel}"] = text

    new_code = (to or "").strip() or _free(code, taken)
    if not IDENTIFIER.match(new_code):
        raise InvalidRequestError(f"新编码不合法：{new_code}（字母、数字、下划线，不以数字开头）")
    if new_code in taken:
        raise ConflictError(f"编码 {new_code} 已被占用")
    add(source, new_code)
    if kind == "model" and datasets:
        for ref in sorted(index._uses(source)):
            if ref[0] == "dataset" and ref in by_ref:
                add(by_ref[ref], _free(ref[1], taken))
    if kind == "model" and reports:
        for ref in sorted(index.used_by((kind, code))):
            if ref[0] in REPORTS and ref in by_ref:
                add(by_ref[ref], _free(ref[1], taken))

    copied, _ = discover(out.after)
    fresh: dict[tuple[str, str], Resource] = {(r.kind, r.code): r for r in copied}
    after_index = references.Index(copied, out.after)
    targets = {new: fresh[(k, new)] for (k, _c), (new, _d) in out.copies.items()}
    for (k, _c), (new, _d) in out.copies.items():
        resource = targets[new]
        for (old_kind, old_code), (old_new, _dir) in out.copies.items():
            for rel, text in references.rewrite(
                after_index, resource, (old_kind, old_code), old_new
            ).items():
                out.after[resource.file(rel)] = text
                after_index = references.Index(*discover(out.after)[:1], out.after)

        if k in REPORTS:
            for rel, text in files_of(resource, out.after).items():
                if rel.endswith((".yaml", ".yml")):
                    swapped = _swap_explore(text, resource.file(rel), out.copies)
                    if swapped != text:
                        out.after[resource.file(rel)] = swapped

        manifest = resource.file(MANIFEST_OF[k])  # type: ignore[index]
        if manifest in out.after:
            data = load_yaml(out.after[manifest], manifest, [])
            name = str(data.get("name") or "")
            if name and not name.endswith(NAME_SUFFIX):
                out.after[manifest] = dump_yaml(
                    {**data, "name": name + NAME_SUFFIX}, existing=out.after[manifest]
                )
    return out


def _swap_explore(text: str, path: str, copies: dict[tuple[str, str], tuple[str, str]]) -> str:

    data = load_yaml(text, path, [])
    renamed = {new: old for (k, old), (new, _d) in copies.items() if k == "model"}
    old = renamed.get(str(data.get("model") or ""))
    config = data.get("config")
    if old is None or not isinstance(config, dict):
        return text
    new = str(data["model"])

    def swap(value: Any) -> Any:
        return (
            f"{new}__{value[len(old) + 2 :]}"
            if isinstance(value, str) and value.startswith(f"{old}__")
            else value
        )

    query = config.get("metricQuery")
    patched = {
        **config,
        "tableName": swap(config.get("tableName")),
        **(
            {"metricQuery": {**query, "exploreName": swap(query.get("exploreName"))}}
            if isinstance(query, dict)
            else {}
        ),
    }
    if "tableName" not in config:
        patched.pop("tableName")
    return dump_yaml({**data, "config": patched}, existing=text)


def _seeds(
    session: Session, principal: Principal, repo: CodeRepo, copy: CopyPlan
) -> list[tuple[str, str, dict[str, Any]]]:

    from modules.codebase.migration import _materialized

    out: list[tuple[str, str, dict[str, Any]]] = []
    resources: dict[tuple[str, str], Resource] = {
        (r.kind, r.code): r for r in discover(copy.files)[0]
    }
    for (kind, code), (new, _dir) in copy.copies.items():
        if kind != "dataset":
            continue
        instance = instances.resolve(session, kind, repo.tenant_id, PRODUCTION, repo.space_id, code)
        for table in _materialized(files_of(resources[(kind, code)], copy.files)):
            asset_id = internal_asset_id(instance, table)
            asset = session.get(TableAsset, asset_id)
            version = session.scalar(
                select(DataVersion).where(
                    DataVersion.source_id == asset_id,
                    DataVersion.is_current.is_(True),
                    DataVersion.status == "ready",
                )
            )
            if asset is None or version is None:
                continue
            out.append(
                (
                    new,
                    table,
                    {
                        "asset_id": asset_id,
                        "version_id": version.version_id,
                        "columns": list(asset.columns or []),
                        "rows": int((version.row_counts or {}).get(asset.table_name) or 0),
                    },
                )
            )
    return out


def _blockers(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    copy: CopyPlan,
    seeded: set[tuple[str, str]],
) -> list[CodeApplyBlocker]:
    from modules.codebase import resources
    from modules.codebase.migration import _materialized

    blockers: list[CodeApplyBlocker] = []

    def errors(texts: dict[str, str]) -> set[tuple[str, str]]:
        decoded, extra = resources._decode_all(session, repo, texts)
        return {
            (i.path, i.message)
            for i in resources._all_issues(session, decoded, extra)
            if i.severity == "error"
        }

    introduced = sorted(errors(copy.after) - errors(copy.files))
    if introduced:
        shown = "；".join(f"{p}：{m}" for p, m in introduced[:5])
        blockers.append(
            CodeApplyBlocker(
                kind="invalid",
                message="复制出来的定义有问题：" + shown,
                paths=sorted({p for p, _m in introduced}),
            )
        )

    if not principal.is_admin:
        resources_after: dict[tuple[str, str], Resource] = {
            (r.kind, r.code): r for r in discover(copy.after)[0]
        }
        unseeded = []
        for (kind, _code), (new, _dir) in copy.copies.items():
            if kind != "dataset":
                continue
            own = files_of(resources_after[("dataset", new)], copy.after)
            tables = {n.rpartition(".")[0] for n in own if "/" not in n and n.endswith(".yaml")}
            tables.discard("dataset")
            materialized = set(_materialized(own))
            unseeded += [f"{new}.{t}" for t in sorted(tables) if (new, t) not in seeded]
            unseeded += [f"{new}.{t}" for t in sorted(tables - materialized) if (new, t) in seeded]
        if unseeded:
            blockers.append(
                CodeApplyBlocker(
                    kind="needs_admin",
                    message="这些表复制不了数据、要从数据源构建，需要平台管理员："
                    + "、".join(sorted(set(unseeded))),
                    paths=sorted(set(unseeded)),
                )
            )
    return blockers


def _inherited(copy: CopyPlan, policies: dict[str, Any]) -> dict[str, Any]:

    return {
        new: policies[code]
        for (kind, code), (new, _directory) in copy.copies.items()
        if kind == "model" and code in policies and new not in policies
    }


def _items(copy: CopyPlan) -> list[CodeCopyItem]:
    return [
        CodeCopyItem(kind=k, code=c, to=new, directory=d)
        for (k, c), (new, d) in copy.copies.items()
    ]


def _prepare(
    session: Session,
    principal: Principal,
    space_id: str,
    body: CodeCopyRequest,
    *,
    approved: bool = False,
) -> tuple[Any, CodeRepo, CopyPlan, list[tuple[str, str, dict[str, Any]]], CodeCopyCheck]:
    from modules.codebase import resources

    space, repo, level = service._peek(session, principal, space_id)
    if repo is None:
        space, repo, level = service._access(session, principal, space_id, "edit")
    if service._rank(level) < service._rank("edit"):
        raise service.code_forbidden(level, "edit")
    blocked = service.apply_blocked_reason(session, repo)
    if blocked and not service.review_required(session, repo):
        raise ConflictError(blocked, code=ErrorCode.APPLY_NOT_AVAILABLE)
    if body.kind not in ("model", "dataset"):
        raise InvalidRequestError("只能复制语义模型和数据集")
    _decoded, _extra, files, _blobs = resources._scan(session, principal, space.id, None)
    main = service._ref(session, repo, service.MAIN).commit_sha

    closed = visibility.closed_kinds(session, principal, space)
    if not visibility.can_see(session, principal, space, body.kind, body.code, closed):
        raise NotFoundError(f"{body.code} 不存在")
    copy = plan(
        files,
        body.kind,
        body.code,
        body.to,
        datasets=body.with_datasets,
        reports=body.with_reports,
    )
    for kind, code in copy.copies:
        if not visibility.can_see(session, principal, space, kind, code, closed):
            raise NotFoundError(f"{code} 不存在")

    if not approved:
        access.require(
            session, principal, space, [(k, n, "added") for (k, _c), (n, _d) in copy.copies.items()]
        )
    seeds = _seeds(session, principal, repo, copy)
    blockers = _blockers(session, principal, repo, copy, {(c, t) for c, t, _ in seeds})

    if not principal.is_admin:
        from modules.governance import native_sql

        for (kind, _c), (new, directory) in copy.copies.items():
            if kind != "model":
                continue
            draft = applying._model_native(session, repo, copy.after, directory)
            if draft is None:
                continue
            try:
                native_sql.require_safe_publication(principal, draft)
            except ForbiddenError:
                blockers.append(
                    CodeApplyBlocker(
                        kind="needs_admin",
                        message=f"模型 {new} 里有超出安全表达式的原生 SQL，上线需要平台管理员",
                        paths=[new],
                    )
                )
    env = applying.production(session, repo)
    over = row_policy_quota.refusal(
        session,
        principal,
        space_id,
        [
            code
            for code, choice in _inherited(copy, env.row_policies if env else {}).items()
            if row_policy_quota.protected(choice)
        ],
    )
    if over:
        blockers.append(
            CodeApplyBlocker(
                kind="row_policy",
                message=f"副本沿用原模型的行权限和视图与字段权限，名额不够，不能复制。{over}",
                paths=sorted(new for (k, _c), (new, _d) in copy.copies.items() if k == "model"),
            )
        )
    shared = (
        sorted(
            r[1]
            for r in references.Index(*discover(files)[:1], files)._uses(
                {(r.kind, r.code): r for r in discover(files)[0]}[("model", body.code)]
            )
            if r[0] == "dataset"
        )
        if body.kind == "model" and not body.with_datasets
        else []
    )
    digest = hashlib.sha256(
        json.dumps(
            {
                "base": main,
                "body": body.model_dump(mode="json", exclude={"idempotency_key", "check_id"}),
                "copies": sorted(map(list, copy.copies.items()), key=str),
                "seeds": [[c, t, s["version_id"]] for c, t, s in seeds],
                "blockers": [b.model_dump(mode="json") for b in blockers],
            },
            sort_keys=True,
            ensure_ascii=False,
            default=str,
        ).encode()
    )
    check = CodeCopyCheck(
        check_id=digest.hexdigest()[:32],
        base_commit=main,
        blockers=blockers,
        copies=_items(copy),
        shared_datasets=shared,
        copied_tables=[f"{c}.{t}" for c, t, _ in seeds],
    )
    return space, repo, copy, seeds, check


def check(
    session: Session,
    principal: Principal,
    space_id: str,
    body: CodeCopyRequest,
    *,
    approved: bool = False,
) -> CodeCopyCheck:

    return _prepare(session, principal, space_id, body, approved=approved)[4]


def copy(
    session: Session,
    principal: Principal,
    space_id: str,
    body: CodeCopyRequest,
    *,
    approved: bool = False,
) -> CodeApplyRecord:

    from modules.codebase.migration import fingerprint

    if not body.idempotency_key:
        raise InvalidRequestError("复制要带 idempotency_key")
    found = applying._existing(
        session, *_repo_of(session, principal, space_id), body.idempotency_key
    )
    if found is not None:
        return applying._record_out(session, found)

    space, repo = (
        service._access(session, principal, space_id, "edit", write=True)[:2]
        if approved
        else applying._ready(session, principal, space_id)
    )
    _space, _repo, copy, seeds, result = _prepare(
        session, principal, space_id, body, approved=approved
    )
    if body.check_id != result.check_id:
        raise ConflictError(
            "确认之后内容或影响范围变了，请看一下新的检查结果再复制",
            code=ErrorCode.CHECK_STALE,
            params={"check": result.model_dump(mode="json")},
        )
    if result.blockers:
        raise ConflictError(
            result.blockers[0].message,
            code=ErrorCode.APPLY_BLOCKED,
            params={"check": result.model_dump(mode="json")},
        )

    env = applying.production(session, repo, lock=True)
    added: dict[str, Any] = {}
    if env is not None:
        policies = dict(env.row_policies or {})
        added = _inherited(copy, policies)
        if added:
            env.row_policies = {**policies, **added}
            row_policy_quota.claim(session, principal, env, policies)

            env.revision += 1
            record(
                session,
                actor=principal,
                action="code.copy.row_policy",
                resource=repo.id,
                detail={"models": added},
            )
    main = service._ref(session, repo, service.MAIN).commit_sha
    source_kind, source_code = body.kind, body.code
    new_code = copy.copies[(source_kind, source_code)][0]
    message = f"复制 {source_kind} {source_code} → {new_code}（自 {main[:7]}）"
    moves: dict[tuple[str, str], tuple[str | None, str | None]] = {
        (k, new): (None, d) for (k, _c), (new, d) in copy.copies.items()
    }
    row = applying._queue_model(
        session,
        principal,
        repo,
        key=body.idempotency_key,
        resources=[
            {
                "kind": k,
                "code": new,
                "op": "save",
                "copy_of": c,
                **({"row_policy": added[new]} if k == "model" and new in added else {}),
            }
            for (k, c), (new, _d) in copy.copies.items()
        ],
        note=body.note or f"复制自 {source_code}",
        message=message,
        base=main,
        plan=(copy.files, copy.after, moves),
        draft=None,
        title="" if body.note else _title(copy, body),
    )
    by_new = {new: d for (_k, _c), (new, d) in copy.copies.items()}
    for new, table, source in seeds:
        own = {
            p[len(by_new[new]) + 1 :]: t
            for p, t in copy.after.items()
            if p.startswith(by_new[new] + "/")
        }
        session.add(
            FactoryImportSeed(
                repo_id=repo.id,
                kind="dataset",
                code=new,
                table_id=table,
                tenant_id=repo.tenant_id,
                fingerprint=fingerprint(own),
                columns=source["columns"],
                rows=source["rows"],
                file=b"",
                import_id=row.id,
                staged=False,
                created_by=principal.actor_id,
                copy_from={"asset_id": source["asset_id"], "version_id": source["version_id"]},
            )
        )
    for (k, c), (new, _d) in copy.copies.items():
        session.merge(
            CodeCopy(
                repo_id=repo.id,
                kind=k,
                code=new,
                tenant_id=repo.tenant_id,
                source_code=c,
                source_commit=main,
                apply_id=row.id,
                created_by=principal.actor_id,
            )
        )
    record(
        session,
        actor=principal,
        action="code.copy",
        resource=row.id,
        detail={"copies": [list(k) + [v[0]] for k, v in copy.copies.items()]},
    )
    return applying._record_out(session, row)


def _title(copy: CopyPlan, body: CodeCopyRequest) -> str:

    code, directory = copy.copies[(body.kind, body.code)]
    manifest = copy.after.get(f"{directory}/{MANIFEST_OF[body.kind]}", "")
    return f"复制：{merging.name_in(manifest, code)}"


def _repo_of(session: Session, principal: Principal, space_id: str) -> tuple[CodeRepo, str]:
    _space, repo, _level = service._peek(session, principal, space_id)
    if repo is None:
        raise service.code_forbidden("none", "edit")
    return repo, principal.actor_id


def source_of(session: Session, repo_id: str, kind: str, code: str) -> CodeCopy | None:

    return session.get(CodeCopy, (repo_id, kind, code))


def request_copy(
    session: Session, principal: Principal, space_id: str, body: CodeCopyRequest
) -> CodeApplyRecord:

    if not body.idempotency_key:
        raise InvalidRequestError("复制要带 idempotency_key")
    space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    if found := applying._existing(session, repo, principal.actor_id, body.idempotency_key):
        return applying._record_out(session, found)
    if not service.review_required(session, repo):
        raise ConflictError("这个空间能直接复制，不用提交审批", code=ErrorCode.APPLY_BLOCKED)
    _space, _repo, copy, _seeds, result = _prepare(session, principal, space_id, body)
    if body.check_id != result.check_id:
        raise ConflictError(
            "确认之后内容或影响范围变了，请看一下新的检查结果再提交",
            code=ErrorCode.CHECK_STALE,
            params={"check": result.model_dump(mode="json")},
        )
    blocking = [b for b in result.blockers if b.kind != "needs_admin"]
    if blocking:
        raise ConflictError(
            blocking[0].message,
            code=ErrorCode.APPLY_BLOCKED,
            params={"check": result.model_dump(mode="json")},
        )
    moves: dict[tuple[str, str], tuple[str | None, str | None]] = {
        (k, new): (None, d) for (k, _c), (new, d) in copy.copies.items()
    }
    row = CodeApply(
        id=str(uuid.uuid4()),
        tenant_id=repo.tenant_id,
        repo_id=repo.id,
        created_by=principal.actor_id,
        idempotency_key=body.idempotency_key,
        base_commit=service._ref(session, repo, service.MAIN).commit_sha,
        resources=applying.with_names(
            (copy.files, copy.after, moves),
            [
                {"kind": k, "code": new, "op": "save", "copy_of": c}
                for (k, c), (new, _d) in copy.copies.items()
            ],
            "" if body.note else _title(copy, body),
        ),
        note=body.note or f"复制自 {body.code}",
        state="pending_review",
        request={"copy": body.model_dump(mode="json", exclude={"idempotency_key", "check_id"})},
    )
    session.add(row)
    session.flush()
    record(session, actor=principal, action="code.copy.request", resource=row.id, detail={})
    return applying._record_out(session, row)
