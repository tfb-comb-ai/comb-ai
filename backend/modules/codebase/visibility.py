from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.authorization import ResourceKind
from contracts.errors import AppError
from modules.codebase import instances
from modules.codebase.codecs import MANIFESTS, PRODUCTION
from modules.governance import authorization, spaces
from modules.governance.tokens import Principal

_GATED: dict[str, ResourceKind] = {
    "dataset": "collection",
    "table": "table",
    "workflow": "workflow",
    "script": "workflow",
}


@dataclass(frozen=True)
class Hidden:
    prefixes: tuple[str, ...] = ()

    def __bool__(self) -> bool:
        return bool(self.prefixes)

    def path(self, path: str) -> bool:
        return any(path.startswith(p) for p in self.prefixes)

    def directory(self, directory: str) -> bool:
        return self.path(directory.rstrip("/") + "/")


def closed_kinds(session: Session, principal: Principal, space: object) -> set[str]:

    if principal.is_admin or authorization.acts_as_owner(principal, space):  # type: ignore[arg-type]
        return set()
    granted = spaces.permissions(session, principal, space)  # type: ignore[arg-type]
    return {
        kind
        for kind, resource in _GATED.items()
        if not authorization.opens_default_scope(resource, granted)
    }


def _granted(session: Session, principal: Principal, kind: str, rid: str | None) -> bool:

    if rid is None:
        return False
    try:
        return authorization.has_resource(session, principal, _GATED[kind], rid, "view")
    except AppError:
        return False


def _gated(paths: Iterable[str], kinds: set[str]) -> list[tuple[str, str, str]]:

    paths = list(paths)

    datasets = {p.rpartition("/")[0] for p in paths if p.rpartition("/")[2] == "dataset.yaml"}
    out: list[tuple[str, str, str]] = []
    for path in paths:
        directory, _, name = path.rpartition("/")
        kind = MANIFESTS.get(name)
        if (
            kind is not None
            and kind in kinds
            and directory
            and not (kind == "table" and directory in datasets)
        ):
            out.append((kind, directory.rpartition("/")[2], directory))
    return out


def hidden(session: Session, principal: Principal, space: object, paths: Iterable[str]) -> Hidden:

    kinds = closed_kinds(session, principal, space)
    if not kinds:
        return Hidden()
    gated = _gated(paths, kinds)

    sid: str = space.id  # type: ignore[attr-defined]
    rids: dict[tuple[str, str], str] = {}
    for kind in {k for k, _c, _d in gated} - {"script"}:
        codes = sorted({c for k, c, _d in gated if k == kind})
        found = instances.resolve_many(session, kind, principal.tenant_id, PRODUCTION, sid, codes)
        rids.update({(kind, code): rid for code, rid in found.items()})
    seen = {
        (k, c): _granted(session, principal, k, rids.get((k, c))) for k, c in {g[:2] for g in gated}
    }
    return Hidden(tuple(sorted({d + "/" for k, c, d in gated if not seen[(k, c)]})))


REVIEW_BLOCKED = "包含你没有权限查看的数据集 / 数据表 / 工作流改动，需要有这些权限的人批准"


def touches_hidden(
    session: Session,
    principal: Principal,
    space: object,
    base: Mapping[str, str | None],
    head: Mapping[str, str | None],
) -> bool:

    changed = {p for p in base.keys() | head.keys() if base.get(p) != head.get(p)}
    kinds = closed_kinds(session, principal, space) if changed else set()
    if not kinds:
        return False

    closed = Hidden(tuple(d + "/" for _k, _c, d in _gated(base.keys() | head.keys(), kinds)))
    if not any(closed.path(p) for p in changed):
        return False
    found = hidden(session, principal, space, base.keys() | head.keys())
    return any(found.path(p) for p in changed)


def visible(
    session: Session, principal: Principal, space: object, pairs: Iterable[tuple[str, str]]
) -> set[tuple[str, str]]:

    wanted = set(pairs)
    kinds = closed_kinds(session, principal, space) if wanted else set()
    out = {(k, c) for k, c in wanted if k not in kinds}
    sid: str = space.id  # type: ignore[attr-defined]
    for kind in {k for k, _c in wanted - out} - {"script"}:
        resource = _GATED[kind]
        found = instances.resolve_many(
            session, kind, principal.tenant_id, PRODUCTION, sid, [c for k, c in wanted if k == kind]
        )
        if not found:
            continue
        table = authorization.MODELS[resource]
        rows = {
            row.id: row
            for row in session.scalars(select(table).where(table.id.in_(found.values())))
        }
        evaluation = authorization.Evaluation.load(session, principal, space)  # type: ignore[arg-type]
        for code, rid in found.items():
            row = rows.get(rid)
            if (
                row is not None
                and getattr(row, "deleted_at", None) is None
                and getattr(row, "tenant_id", principal.tenant_id) == principal.tenant_id
                and authorization.resource_space_id(row, resource) == sid
                and any(d.allowed for d in evaluation.explain(resource, row) if d.action == "view")
            ):
                out.add((kind, code))
    return out


def can_see(
    session: Session,
    principal: Principal,
    space: object,
    kind: str,
    code: str,
    closed: set[str] | None = None,
) -> bool:

    if kind not in (closed_kinds(session, principal, space) if closed is None else closed):
        return True
    if kind == "script":
        return False
    sid: str = space.id  # type: ignore[attr-defined]
    rid = instances.resolve(session, kind, principal.tenant_id, PRODUCTION, sid, code)
    return _granted(session, principal, kind, rid)
