from __future__ import annotations

import copy
import json
import re
from typing import Any

from pydantic import ValidationError

from contracts.report_library import DatasetBinding, ReportDocument, SemanticViewBinding
from modules.codebase.codecs import (
    CodecError,
    Context,
    Issue,
    Kind,
    Resource,
    dump_yaml,
    load_yaml,
    localized,
    pydantic_issues,
)
from modules.data_platform.materialize import internal_asset_id

INDEX = "index.html"


_SCRIPT = re.compile(
    r"""<script\b(?P<attrs>[^>]*?)\bsrc\s*=\s*["'](?P<src>[^"']+)["'](?P<rest>[^>]*)>\s*</script\s*>""",
    re.IGNORECASE,
)
_LINK = re.compile(r"<link\b[^>]*>", re.IGNORECASE)
_HREF = re.compile(r"""\bhref\s*=\s*["']([^"']+)["']""", re.IGNORECASE)
_STYLESHEET = re.compile(r"""\brel\s*=\s*["']?stylesheet""", re.IGNORECASE)
_ASSETS = (".js", ".css")

CONFIG = "config.json"
_COMMON = {"name", "description", "localizations"}
_SOURCE = {"dataset", "table"}
_KEYS: dict[str, set[str]] = {
    "chart": _COMMON | {"model", "view", "config"},
    "dashboard": _COMMON | {"tiles", "settings"},
    "dataapp": _COMMON,
    "graphic": {"name", "localizations"} | _SOURCE,
    "perspective": {"name", "localizations", "model", "view"} | _SOURCE,
}
_EMPTY_CONFIG: dict[str, Any] = {"graphic": [], "perspective": {}}


def _binding(
    model: Any, view: Any, path: str, ctx: Context, issues: list[Issue]
) -> SemanticViewBinding | None:
    if not model or not view:
        issues.append(Issue(path, "图表要写 model（模型编码）和 view（视图名）"))
        return None
    published = ctx.published_model(str(model))
    if published is None:
        issues.append(Issue(path, f"模型 {model} 还没有部署，暂时不能预览", "warning"))
        return None
    return SemanticViewBinding(model=published, view_name=str(view))


def _explore_binding(
    kind: str, manifest: dict[str, Any], path: str, ctx: Context, issues: list[Issue]
) -> SemanticViewBinding | DatasetBinding | None:

    if manifest.get("model") or manifest.get("view"):
        if kind == "graphic":
            issues.append(Issue(path, "可视化图表只能绑定数据表：写 dataset + table 或 table"))
            return None
        return _binding(manifest.get("model"), manifest.get("view"), path, ctx, issues)
    dataset, table = manifest.get("dataset"), manifest.get("table")
    if dataset and table:
        return DatasetBinding(
            dataset_id=internal_asset_id(ctx.instance("dataset", str(dataset)), str(table))
        )
    if dataset:
        issues.append(Issue(path, "写了 dataset 还要写 table（数据集里的表编码）"))
        return None
    if table:
        return DatasetBinding(dataset_id=ctx.instance("asset", str(table)))

    issues.append(Issue(path, "还没选数据来源：写 dataset + table、table 或 model + view"))
    return None


def _config_json(text: str | None, kind: str, path: str, issues: list[Issue]) -> Any:
    if not text or not text.strip():
        return copy.deepcopy(_EMPTY_CONFIG[kind])
    try:
        value = json.loads(text)
    except json.JSONDecodeError as error:
        issues.append(Issue(path, f"JSON 语法错误：第 {error.lineno} 行：{error.msg}"))
        return None
    if not isinstance(value, type(_EMPTY_CONFIG[kind])):
        shape = "数组" if kind == "graphic" else "对象"
        issues.append(Issue(path, f"分析配置应当是 JSON {shape}"))
        return None
    return value


def _chart_config(config: Any, description: Any) -> dict[str, Any]:
    out = dict(config or {})
    if description:
        out["description"] = description
    return out


def _name(ref: str) -> str | None:

    if "://" in ref or ref.startswith(("/", "//", "data:")):
        return None
    name = ref.split("?", 1)[0].split("#", 1)[0].removeprefix("./")
    return name if name.endswith(_ASSETS) else None


def inline_assets(html: str, files: dict[str, str]) -> tuple[str, set[str]]:

    used: set[str] = set()

    def script(match: re.Match[str]) -> str:
        name = _name(match["src"])
        body = files.get(name) if name else None
        if name is None or body is None:
            return match[0]
        used.add(name)
        attrs = f"{match['attrs']}{match['rest']}".strip()
        safe = body.replace("</script", "<\\/script")
        return f"<script{' ' + attrs if attrs else ''}>{safe}</script>"

    def link(match: re.Match[str]) -> str:
        tag = match[0]
        href = _HREF.search(tag)
        if not href or not _STYLESHEET.search(tag):
            return tag
        name = _name(href[1])
        body = files.get(name) if name else None
        if name is None or body is None:
            return tag
        used.add(name)
        safe = body.replace("</style", "<\\/style")
        return f"<style>{safe}</style>"

    return _LINK.sub(link, _SCRIPT.sub(script, html)), used


def decode(
    resource: Resource, files: dict[str, str], ctx: Context
) -> tuple[str, ReportDocument | None, list[Issue]]:
    issues: list[Issue] = []
    manifest_name = f"{resource.kind}.yaml"
    path = resource.file(manifest_name)
    manifest = load_yaml(files.get(manifest_name, ""), path, issues)
    for key in sorted(set(manifest) - _KEYS[resource.kind]):
        issues.append(Issue(path, f"不认识的字段：{key}"))
    name = str(manifest.get("name") or resource.code)
    localizations = manifest.get("localizations") or {}
    document: dict[str, Any] | None = None
    if resource.kind == "chart":
        binding = _binding(manifest.get("model"), manifest.get("view"), path, ctx, issues)
        if binding is not None:
            document = {
                "kind": "chart",
                "binding": binding,
                "config": ctx.explores(
                    _chart_config(manifest.get("config"), manifest.get("description"))
                ),
            }
    elif resource.kind == "dashboard":
        settings = dict(manifest.get("settings") or {})
        tiles = copy.deepcopy(manifest.get("tiles") or [])
        for tile in tiles:
            props = tile.get("properties") or {}
            if tile.get("type") != "saved_chart":
                continue
            if "chart_key" in props:
                props["savedChartUuid"] = f"~{props.pop('chart_key')}"
            elif "chart" in props:
                props["savedChartUuid"] = ctx.instance("chart", str(props.pop("chart")))
        charts: dict[str, Any] = {}
        ok = True
        for file_name in sorted(files):
            if not (file_name.startswith("charts/") and file_name.endswith((".yaml", ".yml"))):
                continue
            key = file_name.removeprefix("charts/").rpartition(".")[0]
            chart_path = resource.file(file_name)
            chart = load_yaml(files[file_name], chart_path, issues)
            binding = _binding(chart.get("model"), chart.get("view"), chart_path, ctx, issues)
            if binding is None:
                ok = False
                continue
            charts[key] = {
                "binding": binding.model_dump(mode="json"),
                "config": ctx.explores(
                    _chart_config(chart.get("config"), chart.get("description"))
                ),
            }
        if ok:
            document = {
                "kind": "dashboard",
                "config": ctx.explores(settings | {"tiles": tiles}) | {"charts": charts},
            }
    elif resource.kind in _EMPTY_CONFIG:
        explore = _explore_binding(resource.kind, manifest, path, ctx, issues)
        config = _config_json(files.get(CONFIG), resource.kind, resource.file(CONFIG), issues)
        if explore is not None and config is not None:
            document = {"kind": resource.kind, "binding": explore, "config": ctx.explores(config)}
    else:
        html = files.get(INDEX)
        if not html:
            issues.append(Issue(resource.file(INDEX), "数据应用缺少 index.html"))
        else:
            document = {"kind": "dataapp", "config": {"html": inline_assets(html, files)[0]}}
    if document is None or any(i.severity == "error" for i in issues):
        return name, None, issues
    try:
        return (
            name,
            ReportDocument.model_validate(document | {"localizations": localizations}),
            issues,
        )
    except ValidationError as error:
        issues.extend(pydantic_issues(path, error))
        return name, None, issues


def _chart_files(binding: Any, config: dict[str, Any], ctx: Context) -> dict[str, Any]:
    config = dict(ctx.explores(config, forward=False))
    description = config.pop("description", None)
    out: dict[str, Any] = {}
    if description:
        out["description"] = description
    out.update(model=ctx.code_of("model", binding.model.id), view=binding.view_name, config=config)
    return out


def _source_files(binding: Any, ctx: Context) -> dict[str, Any]:
    if isinstance(binding, SemanticViewBinding):
        return {"model": ctx.code_of("model", binding.model.id), "view": binding.view_name}
    assert isinstance(binding, DatasetBinding)
    for dataset, table in sorted(ctx.dataset_tables):
        if internal_asset_id(ctx.instance("dataset", dataset), table) == binding.dataset_id:
            return {"dataset": dataset, "table": table}
    return {"table": ctx.code_of("asset", binding.dataset_id)}


def encode(
    kind: Kind,
    name: str,
    code: str,
    document: ReportDocument,
    existing: dict[str, str],
    ctx: Context,
) -> dict[str, str | None]:
    if document.kind != kind:
        raise CodecError(f"报表类型不能从 {kind} 改成 {document.kind}")
    head: dict[str, Any] = {"name": name} if name != code else {}
    if document.localizations:
        head["localizations"] = localized(document.localizations)
    out: dict[str, str | None] = {}
    if document.kind == "chart":
        assert isinstance(document.config, dict) and document.binding is not None
        out["chart.yaml"] = dump_yaml(
            head | _chart_files(document.binding, document.config, ctx), existing.get("chart.yaml")
        )
    elif document.kind == "dashboard":
        assert isinstance(document.config, dict)
        config = copy.deepcopy(document.config)
        embedded = config.pop("charts", {})
        config = ctx.explores(config, forward=False)
        tiles = config.pop("tiles", [])
        codes = {ctx.instance("chart", c): c for c in ctx.chart_codes}
        for tile in tiles:
            props = tile.get("properties") or {}
            ref = props.pop("savedChartUuid", None)
            if tile.get("type") != "saved_chart" or ref is None:
                continue
            if str(ref).startswith("~"):
                props["chart_key"] = str(ref)[1:]
            elif ref in codes:
                props["chart"] = codes[ref]
            else:
                raise CodecError("看板引用的图表不在这个仓库里")
        out["dashboard.yaml"] = dump_yaml(
            head | {"tiles": tiles, "settings": config}, existing.get("dashboard.yaml")
        )
        for key, chart in embedded.items():
            out[f"charts/{key}.yaml"] = dump_yaml(
                _chart_files(
                    SemanticViewBinding.model_validate(chart["binding"]), chart["config"], ctx
                ),
                existing.get(f"charts/{key}.yaml"),
            )
        for file_name in existing:
            if file_name.startswith("charts/") and file_name not in out:
                out[file_name] = None
    elif document.kind in _EMPTY_CONFIG:
        out[f"{document.kind}.yaml"] = dump_yaml(
            head | _source_files(document.binding, ctx), existing.get(f"{document.kind}.yaml")
        )
        analysis = (
            _EMPTY_CONFIG[document.kind]
            if document.config is None
            else ctx.explores(document.config, forward=False)
        )
        out[CONFIG] = json.dumps(analysis, ensure_ascii=False, indent=2) + "\n"
    else:
        assert isinstance(document.config, dict)
        out["dataapp.yaml"] = dump_yaml(head, existing.get("dataapp.yaml")) if head else ""
        html = str(document.config["html"])
        out[INDEX] = html

        _, used = inline_assets(html, existing)
        for name in existing:
            if name.endswith(_ASSETS) and name not in used:
                out[name] = None
    return {n: t for n, t in out.items() if not (t is None and n not in existing)}
