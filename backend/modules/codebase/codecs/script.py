from __future__ import annotations

from collections.abc import Callable
from typing import Any

from pydantic import ValidationError

from contracts.script import ScriptDefinition
from modules.codebase.codecs import (
    Context,
    Issue,
    Resource,
    dump_yaml,
    files_of,
    load_yaml,
    pydantic_issues,
    python_issues,
)
from modules.codebase.codecs.dataset import _drop_empty, _unknown

MANIFEST = "script.yaml"
CODE = "main.py"
_KEYS = {"name", "description", "timeout_seconds", "memory_mb"}
_DEFAULTS = ScriptDefinition(name="x")


def decode(
    resource: Resource, files: dict[str, str], ctx: Context
) -> tuple[ScriptDefinition | None, list[Issue]]:
    issues: list[Issue] = []
    path = resource.file(MANIFEST)
    manifest = load_yaml(files.get(MANIFEST, ""), path, issues)
    _unknown(manifest, _KEYS, path, issues)
    if issues:
        return None, issues

    issues.extend(python_issues(resource.file(CODE), files.get(CODE, "")))
    try:
        return (
            ScriptDefinition(
                name=str(manifest.get("name") or resource.code),
                description=str(manifest.get("description") or ""),
                code=files.get(CODE, ""),
                timeout_seconds=manifest.get("timeout_seconds", _DEFAULTS.timeout_seconds),
                memory_mb=manifest.get("memory_mb", _DEFAULTS.memory_mb),
            ),
            issues,
        )
    except ValidationError as error:
        return None, pydantic_issues(path, error)


def encode(
    code: str, script: ScriptDefinition, existing: dict[str, str], ctx: Context
) -> dict[str, str | None]:
    manifest: dict[str, Any] = _drop_empty(
        {
            "name": script.name if script.name != code else None,
            "description": script.description,
            "timeout_seconds": (
                int(script.timeout_seconds)
                if script.timeout_seconds.is_integer()
                else script.timeout_seconds
            )
            if script.timeout_seconds != _DEFAULTS.timeout_seconds
            else None,
            "memory_mb": script.memory_mb if script.memory_mb != _DEFAULTS.memory_mb else None,
        }
    )
    return {
        MANIFEST: dump_yaml(manifest, existing.get(MANIFEST)) if manifest else "",
        CODE: script.code,
    }


def lookup(
    resources: list[Resource], files: dict[str, str]
) -> Callable[[str], ScriptDefinition | None]:

    by_code = {r.code: r for r in resources if r.kind == "script"}
    cache: dict[str, ScriptDefinition | None] = {}

    def find(code: str) -> ScriptDefinition | None:
        if code not in cache:
            resource = by_code.get(code)
            cache[code] = (
                decode(resource, files_of(resource, files), Context(space_id=""))[0]
                if resource is not None
                else None
            )
        return cache[code]

    return find
