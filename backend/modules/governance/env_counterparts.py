from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session, defer

from core.instance_ids import (
    INSTANCE_SUFFIX,
    PRODUCTION,
    instance_id,
    report_id,
    space_instance_id,
)
from db.code_models import CodeDeployment, CodeEnvironment, CodeRepo
from db.models import DatasetCollection, SemanticModel, TableAsset, Workflow
from db.report_models import LibraryEntry
from db.tenancy import every_environment
from modules.data_platform.materialize import internal_asset_id

UNMAPPED: Any = object()

MODELS: dict[str, Any] = {
    "collection": DatasetCollection,
    "model": SemanticModel,
    "table": TableAsset,
    "workflow": Workflow,
    "report": LibraryEntry,
}
_TABLES = {
    "collection": "dataset_collection",
    "model": "semantic_model",
    "table": "table_asset",
    "workflow": "workflow",
}
_REPORT_KINDS = frozenset({"chart", "dashboard", "dataapp", "graphic", "perspective"})


def counterparts(
    session: Session, kind: str, environment_id: str, space_id: str, tenant: str
) -> dict[str, Any]:

    env = session.get(CodeEnvironment, environment_id)
    repo = session.get(CodeRepo, env.repo_id) if env is not None else None
    if env is None or repo is None or env.tenant_id != tenant or repo.space_id != space_id:
        return _Unmapped()
    if env.name == PRODUCTION:
        return _Unmapped()
    if kind == "report":
        return _reports(session, env, tenant, space_id)
    rows = (
        session.connection()
        .execute(
            text(
                f"SELECT id, {'origin, owner_dataset_id' if kind == 'table' else 'NULL, NULL'} "
                f"FROM {_TABLES[kind]} WHERE environment_id = :env AND tenant_id = :tenant"
            ),
            {"env": env.id, "tenant": tenant},
        )
        .all()
    )
    out: dict[str, Any] = _Unmapped()
    internal = {rid: owner for rid, origin, owner in rows if origin == "dataset_internal"}
    codes = {rid: _code(tenant, env.name, space_id, rid) for rid, _o, _w in rows}
    for rid, code in codes.items():
        if rid in internal or code is None:
            continue
        out[rid] = _candidates(tenant, space_id, code)
    if internal:
        datasets = {
            owner: _code(tenant, env.name, space_id, owner) for owner in set(internal.values())
        }
        entries = _entries(session, [o for o, c in datasets.items() if c is not None])
        for rid, owner in internal.items():
            code = datasets.get(owner)
            found = [e for e in entries.get(owner, ()) if internal_asset_id(owner, e) == rid]
            if code is None or len(found) != 1:
                continue
            out[rid] = tuple(
                internal_asset_id(c, found[0]) for c in _candidates(tenant, space_id, code)
            )
    return _pick(session, kind, tenant, space_id, out)


class _Unmapped(dict[str, Any]):
    def __missing__(self, key: str) -> Any:
        return UNMAPPED


def _code(tenant: str, environment: str, space_id: str, rid: str) -> str | None:
    match = INSTANCE_SUFFIX.search(rid)
    if match is None:
        return None
    code = rid[: match.start()]
    if rid in (
        instance_id(tenant, environment, code),
        space_instance_id(tenant, environment, space_id, code),
    ):
        return code
    return None


def _candidates(tenant: str, space_id: str, code: str) -> tuple[str, ...]:

    return (
        space_instance_id(tenant, PRODUCTION, space_id, code),
        instance_id(tenant, PRODUCTION, code),
    )


def _entries(session: Session, datasets: list[str]) -> dict[str, set[str]]:

    if not datasets:
        return {}
    out: dict[str, set[str]] = {}
    for collection_id, entry in session.connection().execute(
        text(
            "SELECT DISTINCT collection_id, t->>'id' FROM collection_revision, "
            "jsonb_array_elements(coalesce(definition->'tables', '[]'::jsonb)) AS t "
            "WHERE collection_id = ANY(:ids)"
        ),
        {"ids": datasets},
    ):
        if entry:
            out.setdefault(collection_id, set()).add(entry)
    return out


def _reports(session: Session, env: CodeEnvironment, tenant: str, space_id: str) -> dict[str, Any]:
    states = session.scalars(
        select(CodeDeployment.state).where(
            or_(
                CodeDeployment.id == env.deployment_id,
                (CodeDeployment.environment_id == env.id)
                & CodeDeployment.status.in_(("queued", "running")),
            )
        )
    ).all()
    keys: dict[str, set[tuple[str, str]]] = {}
    for state in states:
        for key, value in ((state or {}).get("instances") or {}).items():
            kind, _, code = str(key).partition(":")
            if kind in _REPORT_KINDS:
                keys.setdefault(str(value), set()).add((kind, code))
    rows = (
        session.connection()
        .execute(
            text(
                "SELECT id FROM workspace_file WHERE environment_id = :env AND space_id = :space "
                "AND kind <> 'folder'"
            ),
            {"env": env.id, "space": space_id},
        )
        .scalars()
    )
    out: dict[str, Any] = _Unmapped()
    for rid in rows:
        verified = {
            report_id(space_id, kind, code)
            for kind, code in keys.get(rid, ())
            if report_id(space_id, kind, code, env.name) == rid
        }
        if len(verified) == 1:
            out[rid] = tuple(verified)
    return _pick(session, "report", tenant, space_id, out)


def _pick(
    session: Session, kind: str, tenant: str, space_id: str, wanted: dict[str, Any]
) -> dict[str, Any]:

    model = MODELS[kind]
    ids = sorted({c for value in wanted.values() if isinstance(value, tuple) for c in value})
    found: dict[str, Any] = {}
    if ids:
        query = select(model).where(model.id.in_(ids), model.environment_id.is_(None))
        if model is SemanticModel:
            query = query.options(defer(SemanticModel.draft))
        with every_environment(session):
            for row in session.scalars(
                query.execution_options(include_recycled=True, populate_existing=True)
            ):
                if getattr(row, "tenant_id", tenant) == tenant and row.space_id == space_id:
                    found[row.id] = row
    out: dict[str, Any] = _Unmapped()
    for rid, value in wanted.items():
        if not isinstance(value, tuple):
            continue
        hits = [found[c] for c in value if c in found]
        out[rid] = hits[0] if len(hits) == 1 else None if not hits else _prefer(value, hits)
    return out


def _prefer(order: Iterable[str], hits: list[Any]) -> Any:

    first = next(iter(order))
    return next((h for h in hits if h.id == first), UNMAPPED)
