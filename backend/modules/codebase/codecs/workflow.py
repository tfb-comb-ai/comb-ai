from __future__ import annotations

import json
from typing import Any

from pydantic import ValidationError

from contracts.flow import NODE_CONFIG_MODELS, WorkflowDefinition
from core.cron import trigger as cron_trigger
from modules.codebase.codecs import (
    Context,
    Issue,
    Resource,
    dump_yaml,
    load_yaml,
    pydantic_issues,
)
from modules.codebase.codecs.dataset import _drop_empty, _unknown

MANIFEST = "workflow.yaml"
LAYOUT = "layout.json"

_CODE: dict[str, tuple[str, str]] = {
    "transform": ("sql", "sql"),
    "database": ("sql", "sql"),
    "template": ("template", "jinja"),
}

_CONNECTED = {"database", "write"}
_KEYS = {
    "name",
    "description",
    "schedule",
    "error_handlers",
    "lane",
    "timeout_seconds",
    "variables",
    "nodes",
    "edges",
}
_NODE_KEYS = {"id", "kind", "label", "version", "config", "retry", "request_timeout_seconds"}


def _layout(text: str | None, path: str, issues: list[Issue]) -> dict[str, Any]:
    if not text or not text.strip():
        return {}
    try:
        value = json.loads(text)
    except json.JSONDecodeError as error:
        issues.append(Issue(path, f"JSON 语法错误：第 {error.lineno} 行：{error.msg}"))
        return {}
    if not isinstance(value, dict):
        issues.append(Issue(path, "layout.json 要写成「节点 ID: {x, y}」"))
        return {}
    return value


def decode(
    resource: Resource, files: dict[str, str], ctx: Context
) -> tuple[WorkflowDefinition | None, list[Issue]]:
    issues: list[Issue] = []
    path = resource.file(MANIFEST)
    manifest = load_yaml(files.get(MANIFEST, ""), path, issues)
    _unknown(manifest, _KEYS, path, issues)
    layout = _layout(files.get(LAYOUT), resource.file(LAYOUT), issues)
    nodes: list[dict[str, Any]] = []
    for raw in manifest.get("nodes") or []:
        if not isinstance(raw, dict):
            issues.append(Issue(path, "nodes 里每一项都要是映射"))
            continue
        node = dict(raw)
        label = str(node.get("label") or node.get("id") or "")
        _unknown(node, _NODE_KEYS, f"{path} · {label}", issues)
        kind = str(node.get("kind") or "")
        config = dict(node.get("config") or {})
        if kind in _CODE:
            field, _ext = _CODE[kind]
            ref = config.pop(f"{field}_file", None)
            if ref is not None:
                text = files.get(str(ref))
                if text is None:
                    issues.append(
                        Issue(resource.file(str(ref)), f"节点「{label}」引用的文件 {ref} 不存在")
                    )
                else:
                    config[field] = text
        if kind == "script" and config.get("script"):
            found = ctx.script(str(config["script"]))
            if found is None:
                issues.append(
                    Issue(path, f"节点「{label}」引用的脚本 {config['script']} 不在仓库里或有错误")
                )
            else:
                config.update(
                    source=found.code,
                    timeout_seconds=found.timeout_seconds,
                    memory_mb=found.memory_mb,
                )
        if kind == "land" and config.get("dataset_id"):
            config["dataset_id"] = ctx.instance("asset", str(config["dataset_id"]))
        if kind in _CONNECTED and config.get("connection_id"):
            config["connection_id"] = ctx.connection(str(config["connection_id"]))
        model = NODE_CONFIG_MODELS.get(kind)
        if model is not None:
            try:
                model.model_validate(config)
            except ValidationError as error:
                issues.extend(pydantic_issues(f"{path} · {label}", error))
        node["config"] = config
        position = layout.get(str(node.get("id")))
        if isinstance(position, dict):
            node["position"] = position
        nodes.append(node)
    schedule = manifest.get("schedule")
    if schedule:
        try:
            cron_trigger(str(schedule), "UTC")
        except ValueError as error:
            issues.append(Issue(path, f"schedule 不是合法的 cron 表达式：{error}"))
    if any(i.severity == "error" for i in issues):
        return None, issues
    try:
        definition = WorkflowDefinition.model_validate(
            {
                "name": manifest.get("name") or resource.code,
                "description": manifest.get("description") or "",
                "schedule": str(schedule) if schedule else None,
                "error_handlers": manifest.get("error_handlers") or [],
                "lane": manifest.get("lane") or "",
                "timeout_seconds": manifest.get("timeout_seconds") or 0,
                "spec": {
                    "nodes": nodes,
                    "edges": manifest.get("edges") or [],
                    "variables": manifest.get("variables") or [],
                },
            }
        )
    except ValidationError as error:
        return None, issues + pydantic_issues(path, error)
    return definition, issues


def encode(
    code: str, definition: WorkflowDefinition, existing: dict[str, str], ctx: Context
) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    layout: dict[str, Any] = {}
    nodes: list[dict[str, Any]] = []
    for node in definition.spec.nodes:
        data = node.model_dump(mode="json", exclude_defaults=True)
        data.update(id=node.id, kind=node.kind, label=node.label)
        position = data.pop("position", None)
        if position is not None:
            layout[node.id] = position
        config = dict(node.config)
        if node.kind in _CODE:
            field, ext = _CODE[node.kind]
            text = config.pop(field, None)
            if text:
                name = f"{node.id}.{ext}"
                out[name] = str(text)
                config[f"{field}_file"] = name
        if node.kind == "script":
            config = {"script": config["script"]} if config.get("script") else {}
        if node.kind == "land" and config.get("dataset_id"):
            config["dataset_id"] = ctx.code_of("asset", str(config["dataset_id"]))
        if node.kind in _CONNECTED and config.get("connection_id"):
            config["connection_id"] = ctx.connection_name(str(config["connection_id"]))
        data.pop("config", None)
        if config:
            data["config"] = config
        nodes.append(data)
    manifest = _drop_empty(
        {
            "name": definition.name if definition.name != code else None,
            "description": definition.description,
            "schedule": definition.schedule,
            "error_handlers": [
                h.model_dump(mode="json", exclude_defaults=True) for h in definition.error_handlers
            ],
            "lane": definition.lane,
            "timeout_seconds": definition.timeout_seconds or None,
            "variables": list(definition.spec.variables),
            "nodes": nodes,
            "edges": [e.model_dump(mode="json", exclude_none=True) for e in definition.spec.edges],
        }
    )
    out[MANIFEST] = dump_yaml(manifest, existing.get(MANIFEST)) if manifest else ""
    out[LAYOUT] = json.dumps(layout, ensure_ascii=False, indent=2) + "\n" if layout else None
    for name in existing:
        if name.endswith((".sql", ".jinja")) and name not in out:
            out[name] = None
    return {name: text for name, text in out.items() if not (text is None and name not in existing)}
