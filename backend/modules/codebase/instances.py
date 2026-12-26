from __future__ import annotations

from collections.abc import Callable, Iterable

from sqlalchemy import text
from sqlalchemy.orm import Session

from core.instance_ids import instance_id as instance_id
from core.instance_ids import space_instance_id as space_instance_id
from core.instance_ids import suffix as suffix
from modules.codebase.codecs import PRODUCTION as PRODUCTION
from modules.codebase.codecs import REPORT_KINDS, Resource, report_id
from modules.codebase.references import _dataset_tables
from modules.data_platform import repository
from modules.data_platform.materialize import internal_asset_id

PROJECTED = ("dataset", "model", "table", "workflow")


TABLES = {
    "dataset": "dataset_collection",
    "model": "semantic_model",
    "table": "table_asset",
    "workflow": "workflow",
}


def resolve_many(
    session: Session,
    kind: str,
    tenant_id: str,
    environment: str,
    space_id: str,
    codes: Iterable[str],
) -> dict[str, str]:

    wanted = sorted(set(codes))
    if not wanted:
        return {}
    pairs = {
        code: (
            instance_id(tenant_id, environment, code),
            space_instance_id(tenant_id, environment, space_id, code),
        )
        for code in wanted
    }
    ids = [i for pair in pairs.values() for i in pair]
    owners = {
        row.id: (row.tenant_id, row.space_id)
        for row in session.connection().execute(
            text(f"SELECT id, tenant_id, space_id FROM {TABLES[kind]} WHERE id = ANY(:ids)"),
            {"ids": ids},
        )
    }
    mine = (tenant_id, space_id)
    out: dict[str, str] = {}
    for code, (shared, own) in pairs.items():
        if owners.get(own) == mine:
            out[code] = own
        elif shared not in owners or owners[shared] == mine:
            out[code] = shared
        else:
            out[code] = own
    return out


def resolve(
    session: Session, kind: str, tenant_id: str, environment: str, space_id: str, code: str
) -> str:
    return resolve_many(session, kind, tenant_id, environment, space_id, [code])[code]


def connections(
    session: Session, tenant_id: str, space_id: str, mapping: dict[str, str]
) -> tuple[Callable[[str], str], Callable[[str], str]]:

    codes = repository.connection_codes(session, tenant_id, space_id)
    names = {cid: code for code, cid in codes.items()}

    def to_id(name: str) -> str:
        return str(mapping.get(name) or codes.get(name, name))

    def to_name(cid: str) -> str:
        return next((k for k, v in mapping.items() if v == cid), None) or names.get(cid, cid)

    return to_id, to_name


def table(
    session: Session,
    tenant_id: str,
    environment: str,
    space_id: str,
    resources: list[Resource],
    files: dict[str, str],
) -> dict[tuple[str, str], str]:

    out: dict[tuple[str, str], str] = {}
    for kind in PROJECTED:
        codes = [r.code for r in resources if r.kind == kind]
        for code, rid in resolve_many(
            session, kind, tenant_id, environment, space_id, codes
        ).items():
            out[(kind, code)] = rid
    for resource in resources:
        if resource.kind in REPORT_KINDS:
            out[(resource.kind, resource.code)] = report_id(
                space_id, resource.kind, resource.code, environment
            )
    assets(out, resources, files)
    return out


def assets(
    out: dict[tuple[str, str], str], resources: list[Resource], files: dict[str, str]
) -> None:

    for resource in resources:
        if resource.kind == "table":
            out[("asset", resource.code)] = out[("table", resource.code)]
        elif resource.kind == "dataset":
            dataset = out[("dataset", resource.code)]
            for name in _dataset_tables(resource, files):
                out[("asset", internal_asset_id(resource.code, name))] = internal_asset_id(
                    dataset, name
                )
