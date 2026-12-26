from __future__ import annotations

from typing import Any

from pydantic import ValidationError

from contracts.dataset import DatasetSpec
from modules.codebase.codecs import (
    Context,
    Issue,
    Resource,
    dump_yaml,
    load_yaml,
    localized,
    pydantic_issues,
)
from modules.codebase.codecs.dataset import _columns, _drop_empty, _unknown

MANIFEST = "table.yaml"
_KEYS = {
    "name",
    "description",
    "localizations",
    "tags",
    "knowledge",
    "value_labels",
    "domain",
    "owner",
    "table",
    "primary_key",
    "columns",
    "retention",
    "uploads",
}


def _value_labels(raw: Any) -> Any:

    if not isinstance(raw, dict):
        return raw or {}
    return {
        str(column): (
            {str(k): "" if v is None else str(v) for k, v in labels.items()}
            if isinstance(labels, dict)
            else labels
        )
        for column, labels in raw.items()
    }


def decode(
    resource: Resource, files: dict[str, str], ctx: Context
) -> tuple[DatasetSpec | None, list[Issue]]:
    issues: list[Issue] = []
    path = resource.file(MANIFEST)
    manifest = load_yaml(files.get(MANIFEST, ""), path, issues)
    _unknown(manifest, _KEYS, path, issues)
    columns = _columns(manifest.get("columns"), path, issues)
    if issues:
        return None, issues
    try:
        spec = DatasetSpec(
            id=ctx.instance("table", resource.code),
            name=str(manifest.get("name") or resource.code),
            description=str(manifest.get("description") or ""),
            knowledge=str(manifest.get("knowledge") or ""),
            value_labels=_value_labels(manifest.get("value_labels")),
            localizations=manifest.get("localizations") or {},
            tags=list(manifest.get("tags") or []),
            owner_id=str(manifest["owner"]) if manifest.get("owner") else None,
            table=str(manifest.get("table") or resource.code),
            primary_key=list(manifest.get("primary_key") or []),
            columns=columns,
            retention=manifest.get("retention") or {},
            uploads=bool(manifest.get("uploads")),
            space_id=ctx.space_id,
        )
    except ValidationError as error:
        return None, pydantic_issues(path, error)
    return spec, issues


def encode(spec: DatasetSpec, existing: dict[str, str], ctx: Context) -> dict[str, str | None]:
    retention = spec.retention.model_dump(mode="json", exclude_defaults=True)
    code = ctx.code_of("table", spec.id)
    manifest: dict[str, Any] = _drop_empty(
        {
            "name": spec.name if spec.name != code else None,
            "description": spec.description,
            "knowledge": spec.knowledge,
            "value_labels": spec.value_labels,
            "localizations": localized(spec.localizations),
            "tags": list(spec.tags),
            "owner": spec.owner_id,
            "table": spec.table if spec.table != code else None,
            "primary_key": list(spec.primary_key),
            "columns": {
                c.column: c.model_dump(mode="json", exclude={"column"}, exclude_defaults=True)
                or None
                for c in spec.columns
            },
            "retention": retention,
            "uploads": True if spec.uploads else None,
        }
    )
    return {MANIFEST: dump_yaml(manifest, existing.get(MANIFEST))}
