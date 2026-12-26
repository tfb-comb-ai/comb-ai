from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterable
from typing import Any

from contracts.code import CodeProblem, CodeProblemType
from contracts.semantic_model import PublishedSemanticModel
from modules.codebase.codecs import (
    MANIFEST_OF,
    Issue,
    Resource,
    discover,
    files_of,
    load_yaml,
)
from modules.codebase.report_fields import ExploreFields, explore_fields, field_collisions

Published = Callable[[str], PublishedSemanticModel | None]
Path = tuple[str | int, ...]


def pointer(*parts: str | int) -> str:

    return "".join("/" + str(p).replace("~", "~0").replace("/", "~1") for p in parts)


class _Space:
    def __init__(self, files: dict[str, str], published: Published) -> None:
        self.files = files
        self.resources, _ = discover(files)
        self.by_kind: dict[str, dict[str, Resource]] = {}
        for resource in self.resources:
            self.by_kind.setdefault(resource.kind, {})[resource.code] = resource
        self._published = published
        self._fields: dict[str, dict[str, ExploreFields] | None] = {}

    def manifest(self, resource: Resource) -> dict[str, Any]:
        own = files_of(resource, self.files)
        return load_yaml(own.get(MANIFEST_OF[resource.kind], ""), resource.directory, [])

    def name(self, resource: Resource) -> str:
        return str(self.manifest(resource).get("name") or resource.code)

    def model(self, code: str) -> PublishedSemanticModel | None:
        return self._published(code)

    def explores(self, model: str) -> dict[str, ExploreFields] | None:

        if model not in self._fields:
            found = self._published(model)
            self._fields[model] = (
                explore_fields(found, model_id=model) if found is not None else None
            )
        return self._fields[model]

    def dataset_tables(self, code: str) -> set[str] | None:
        resource = self.by_kind.get("dataset", {}).get(code)
        if resource is None:
            return None
        own = files_of(resource, self.files)
        return {
            name.rpartition(".")[0]
            for name in own
            if "/" not in name
            and name != "dataset.yaml"
            and name.endswith((".sql", ".py", ".yaml"))
        }


class _Collector:
    def __init__(self, resource: Resource, name: str) -> None:
        self.resource = resource
        self.name = name
        self.found: list[CodeProblem] = []

        self.explore: str | None = None

    def add(
        self,
        error_type: CodeProblemType,
        location: str,
        message: str,
        *,
        field: str | None = None,
        table: str | None = None,
        file: str = "",
        at: Path = (),
    ) -> None:
        self.found.append(
            _problem(
                kind=self.resource.kind,
                code=self.resource.code,
                name=self.name,
                error_type=error_type,
                location=location,
                field=field,
                table=table,
                message=message,
                file=file,
                pointer=pointer(*at) if at else "",
                explore=self.explore if field else None,
            )
        )


def _problem(**values: Any) -> CodeProblem:

    key = "\0".join(
        str(values.get(k) or "")
        for k in ("kind", "code", "file", "pointer", "error_type", "field", "table")
    )
    return CodeProblem(problem_id=hashlib.sha256(key.encode()).hexdigest()[:16], **values)


def _rules(group: Any, at: Path = ()) -> Iterable[tuple[dict[str, Any], Path]]:

    if not isinstance(group, dict):
        return
    key = "and" if "and" in group else "or"
    children = group.get(key)
    if isinstance(children, list):
        for index, child in enumerate(children):
            yield from _rules(child, (*at, key, index))
    elif isinstance(group.get("target"), dict):
        yield group, at


def _custom_ids(query: dict[str, Any]) -> tuple[set[str], set[str], set[str]]:

    dims = {str(d.get("id")) for d in query.get("customDimensions") or [] if isinstance(d, dict)}
    metrics = {
        f"{m.get('table')}_{m.get('name')}"
        for m in query.get("additionalMetrics") or []
        if isinstance(m, dict)
    }
    calcs = {
        str(c.get("name")) for c in query.get("tableCalculations") or [] if isinstance(c, dict)
    }
    return dims, metrics, calcs


def _check_chart(
    space: _Space,
    out: _Collector,
    model: Any,
    view: Any,
    config: Any,
    where: str = "",
    file: str = "chart.yaml",
) -> bool:

    before = len(out.found)
    q: Path = ("config", "metricQuery")
    if not model or not view:
        out.add(
            "model",
            f"{where}模型",
            "还没选数据来源：要写 model（模型编码）和 view（视图名）",
            file=file,
            at=("model",) if not model else ("view",),
        )
        return False
    explores = space.explores(str(model))
    query = (config or {}).get("metricQuery") if isinstance(config, dict) else None
    query = query if isinstance(query, dict) else {}
    explore = str(query.get("exploreName") or f"{model}__{view}")
    if explores is None:
        out.add(
            "model",
            f"{where}模型",
            f"模型「{model}」没有发布，或者已经删除",
            table=str(model),
            file=file,
            at=("model",),
        )
        return False
    fields = explores.get(explore)
    if fields is None:
        out.add(
            "model",
            f"{where}模型",
            f"模型「{model}」里没有视图「{view}」",
            table=str(view),
            file=file,
            at=("view",),
        )
        return False

    custom_dims, custom_metrics, calcs = _custom_ids(query)
    available = fields.all | custom_dims | custom_metrics | calcs
    out.explore = f"{model}__{view}"

    for i, field in enumerate(query.get("dimensions") or []):
        if field not in fields.dimensions and field not in custom_dims:
            out.add(
                "dimension",
                f"{where}维度",
                f"维度「{field}」在模型里找不到",
                field=field,
                file=file,
                at=(*q, "dimensions", i),
            )
    for i, field in enumerate(query.get("metrics") or []):
        if field not in fields.metrics and field not in custom_metrics:
            out.add(
                "metric",
                f"{where}指标",
                f"指标「{field}」在模型里找不到",
                field=field,
                file=file,
                at=(*q, "metrics", i),
            )
    for m, metric in enumerate(query.get("additionalMetrics") or []):
        if not isinstance(metric, dict):
            continue
        base = metric.get("baseDimensionName")
        if base:
            field = f"{metric.get('table')}_{base}"
            if field not in fields.dimensions:
                out.add(
                    "custom_metric",
                    f"{where}自定义指标「{metric.get('label') or metric.get('name')}」",
                    f"自定义指标的基础字段「{field}」在模型里找不到",
                    field=field,
                    file=file,
                    at=(*q, "additionalMetrics", m, "baseDimensionName"),
                )
        for r, rule in enumerate(metric.get("filters") or []):
            ref = ((rule or {}).get("target") or {}).get("fieldRef")
            if isinstance(ref, str):
                field = ref.replace(".", "_", 1)
                if field not in fields.dimensions:
                    out.add(
                        "custom_metric",
                        f"{where}自定义指标「{metric.get('label') or metric.get('name')}」· 筛选",
                        f"自定义指标筛选的字段「{field}」在模型里找不到",
                        field=field,
                        file=file,
                        at=(*q, "additionalMetrics", m, "filters", r, "target", "fieldRef"),
                    )
    raw_filters = query.get("filters")
    filters: dict[str, Any] = raw_filters if isinstance(raw_filters, dict) else {}
    for group in ("dimensions", "metrics", "tableCalculations"):
        for rule, at in _rules(filters.get(group), (*q, "filters", group)):
            field = rule["target"].get("fieldId")
            if isinstance(field, str) and field not in available:
                out.add(
                    "filter",
                    f"{where}筛选",
                    f"筛选用的字段「{field}」在模型里找不到",
                    field=field,
                    file=file,
                    at=(*at, "target", "fieldId"),
                )
    for i, sort in enumerate(query.get("sorts") or []):
        field = (sort or {}).get("fieldId") if isinstance(sort, dict) else None
        if isinstance(field, str) and field not in available:
            out.add(
                "sorting",
                f"{where}排序",
                f"排序用的字段「{field}」在模型里找不到",
                field=field,
                file=file,
                at=(*q, "sorts", i, "fieldId"),
            )
    out.explore = None
    return len(out.found) == before


def _chart(space: _Space, resource: Resource) -> list[CodeProblem]:
    manifest = space.manifest(resource)
    out = _Collector(resource, space.name(resource))
    _check_chart(space, out, manifest.get("model"), manifest.get("view"), manifest.get("config"))
    return out.found


def _dashboard(space: _Space, resource: Resource, broken: set[str]) -> list[CodeProblem]:
    manifest = space.manifest(resource)
    out = _Collector(resource, space.name(resource))
    own = files_of(resource, space.files)
    models: set[str] = set()
    board = MANIFEST_OF["dashboard"]
    for t, tile in enumerate(manifest.get("tiles") or []):
        if not isinstance(tile, dict) or tile.get("type") != "saved_chart":
            continue
        props = tile.get("properties") or {}
        if "chart" in props:
            code = str(props["chart"])
            chart = space.by_kind.get("chart", {}).get(code)
            if chart is None:
                out.add(
                    "chart",
                    "图块",
                    f"看板引用的图表「{code}」不在这个空间里",
                    field=code,
                    file=board,
                    at=("tiles", t, "properties", "chart"),
                )
                continue
            models.add(str(space.manifest(chart).get("model") or ""))
            if code in broken:
                out.add(
                    "chart",
                    "图块",
                    f"看板上的图表「{space.name(chart)}」有问题，打开它看具体是哪一处",
                    field=code,
                    file=board,
                    at=("tiles", t, "properties", "chart"),
                )
        elif "chart_key" in props:
            key = str(props["chart_key"])
            name = f"charts/{key}.yaml" if f"charts/{key}.yaml" in own else f"charts/{key}.yml"
            text = own.get(name)
            if text is None:
                out.add(
                    "chart",
                    f"图块 {key}",
                    f"看板里的图表「{key}」缺少定义文件",
                    field=key,
                    file=board,
                    at=("tiles", t, "properties", "chart_key"),
                )
                continue
            inline = load_yaml(text, resource.file(name), [])
            models.add(str(inline.get("model") or ""))
            _check_chart(
                space,
                out,
                inline.get("model"),
                inline.get("view"),
                inline.get("config"),
                where=f"图块 {key} · ",
                file=name,
            )

    views: dict[str, ExploreFields] = {}
    owner: dict[str, str] = {}
    for model in sorted(m for m in models if m):
        for explore, fields in (space.explores(model) or {}).items():
            views.setdefault(explore.removeprefix(f"{model}__"), fields)
            owner.setdefault(explore.removeprefix(f"{model}__"), explore)
    raw_settings = manifest.get("settings")
    settings: dict[str, Any] = raw_settings if isinstance(raw_settings, dict) else {}
    raw_filters = settings.get("filters")
    filters: dict[str, Any] = raw_filters if isinstance(raw_filters, dict) else {}
    for group in ("dimensions", "metrics"):
        for i, rule in enumerate(filters.get(group) or []):
            target = (rule or {}).get("target") if isinstance(rule, dict) else None
            if not isinstance(target, dict):
                continue
            field, table = target.get("fieldId"), target.get("tableName")
            if not isinstance(table, str):
                continue
            if table not in views:
                out.add(
                    "filter",
                    "看板筛选",
                    f"看板筛选用的视图「{table}」不在看板的图表所用的模型里",
                    field=field if isinstance(field, str) else None,
                    table=table,
                    file=board,
                    at=("settings", "filters", group, i, "target", "tableName"),
                )
            elif isinstance(field, str) and field not in views[table].all:
                out.explore = owner[table]
                out.add(
                    "filter",
                    "看板筛选",
                    f"看板筛选用的字段「{field}」在视图「{table}」里找不到",
                    field=field,
                    table=table,
                    file=board,
                    at=("settings", "filters", group, i, "target", "fieldId"),
                )
                out.explore = None
    return out.found


def _explore_report(space: _Space, resource: Resource) -> list[CodeProblem]:
    manifest = space.manifest(resource)
    out = _Collector(resource, space.name(resource))
    file = MANIFEST_OF[resource.kind]
    model, view = manifest.get("model"), manifest.get("view")
    if model or view:
        explores = space.explores(str(model or ""))
        if explores is None:
            message = f"模型「{model}」没有发布，或者已经删除"
            out.add("binding", "数据来源", message, table=str(model), file=file, at=("model",))
        elif f"{model}__{view}" not in explores:
            message = f"模型「{model}」里没有视图「{view}」"
            out.add("binding", "数据来源", message, table=str(view), file=file, at=("view",))
    elif manifest.get("dataset"):
        dataset, table = str(manifest["dataset"]), str(manifest.get("table") or "")
        tables = space.dataset_tables(dataset)
        if tables is None:
            message = f"数据集「{dataset}」不在这个空间里"
            out.add("binding", "数据来源", message, table=dataset, file=file, at=("dataset",))
        elif table not in tables:
            message = f"数据集「{dataset}」里没有表「{table}」"
            out.add("binding", "数据来源", message, table=table, file=file, at=("table",))

    return out.found


def _model(space: _Space, resource: Resource) -> list[CodeProblem]:
    out = _Collector(resource, space.name(resource))
    own = files_of(resource, space.files)
    for name in sorted(own):
        if not (name.startswith("cubes/") and name.endswith((".yml", ".yaml"))):
            continue
        cube = load_yaml(own[name], resource.file(name), [])
        ref = cube.get("sql_table")
        if not isinstance(ref, str) or ref.startswith("asset:"):
            continue
        dataset, _, table = ref.partition(".")
        tables = space.dataset_tables(dataset)
        cube_name = cube.get("name") or name.rpartition("/")[2].rpartition(".")[0]
        if tables is None:
            out.add(
                "binding",
                f"表「{cube_name}」",
                f"绑定的数据集「{dataset}」不在这个空间里",
                table=dataset,
                file=name,
                at=("sql_table",),
            )
        elif table not in tables:
            out.add(
                "binding",
                f"表「{cube_name}」",
                f"绑定的数据集「{dataset}」里没有表「{table}」",
                table=table,
                file=name,
                at=("sql_table",),
            )
    published = space.model(resource.code)
    for view, field_id, sources in field_collisions(published) if published else []:
        out.add(
            "duplicate_field",
            f"视图「{view}」",
            f"字段编号「{field_id}」重复：{'、'.join(sources)} 拼出了同一个编号，"
            "报表里引用它取到哪一个不确定。改一下其中一个的名字",
            field=field_id,
            table=view,
        )
    return out.found


def check_document(
    kind: str, report_id: str, name: str, document: dict[str, Any], published: Published
) -> list[CodeProblem]:

    resource = Resource(kind=kind, code=report_id, directory="")  # type: ignore[arg-type]
    out = _Collector(resource, name)
    space = _Space({}, published)

    def one(chart: dict[str, Any], where: str = "", file: str = "chart.yaml") -> None:
        binding = chart.get("binding") or {}
        model = (binding.get("model") or {}).get("id")
        view = binding.get("view_name")
        if kind in ("graphic", "perspective"):
            explores = space.explores(str(model or ""))
            if explores is None:
                message = f"模型「{model}」没有发布，或者已经删除"
                out.add("binding", "数据来源", message, table=str(model), file=file)
            elif f"{model}__{view}" not in explores:
                message = f"模型「{model}」里没有视图「{view}」"
                out.add("binding", "数据来源", message, table=str(view), file=file)
            return
        _check_chart(space, out, model, view, chart.get("config"), where=where, file=file)

    if kind == "dashboard":
        config = document.get("config") or {}
        charts = config.get("charts") or {}
        models: set[str] = set()
        for key, chart in sorted(charts.items()):
            if isinstance(chart, dict):
                one(chart, where=f"图块 {key} · ", file=f"charts/{key}.yaml")
                models.add(str(((chart.get("binding") or {}).get("model") or {}).get("id") or ""))

        views: dict[str, ExploreFields] = {}
        for model in sorted(m for m in models if m):
            for explore, fields in (space.explores(model) or {}).items():
                views.setdefault(explore.removeprefix(f"{model}__"), fields)
        raw = config.get("filters")
        filters: dict[str, Any] = raw if isinstance(raw, dict) else {}
        for group in ("dimensions", "metrics"):
            for i, rule in enumerate(filters.get(group) or []):
                target = (rule or {}).get("target") if isinstance(rule, dict) else None
                if not isinstance(target, dict):
                    continue
                field, table = target.get("fieldId"), target.get("tableName")
                if (
                    isinstance(table, str)
                    and table in views
                    and isinstance(field, str)
                    and field not in views[table].all
                ):
                    out.add(
                        "filter",
                        "看板筛选",
                        f"看板筛选用的字段「{field}」在视图「{table}」里找不到",
                        field=field,
                        table=table,
                        file="dashboard.yaml",
                        at=("config", "filters", group, i, "target", "fieldId"),
                    )
    else:
        one(document)
    return out.found


def validate(
    files: dict[str, str],
    published: Published,
    decode_issues: dict[tuple[str, str], list[Issue]] | None = None,
) -> list[CodeProblem]:

    space = _Space(files, published)
    found: list[CodeProblem] = []
    broken: set[str] = set()
    for resource in space.resources:
        if resource.kind == "chart":
            problems = _chart(space, resource)
            if problems:
                broken.add(resource.code)
            found += problems
        elif resource.kind in ("graphic", "perspective"):
            found += _explore_report(space, resource)
        elif resource.kind == "model":
            found += _model(space, resource)
    for resource in space.resources:
        if resource.kind == "dashboard":
            found += _dashboard(space, resource, broken)
    for (kind, code), issues in (decode_issues or {}).items():
        owner = space.by_kind.get(kind, {}).get(code)
        if owner is None:
            continue
        name = space.name(owner)
        for issue in issues:
            if issue.severity == "error":
                file = (
                    issue.path.removeprefix(owner.directory + "/")
                    if owner.directory
                    else issue.path
                )
                found.append(
                    _problem(
                        kind=kind,
                        code=code,
                        name=name,
                        error_type="definition",
                        location=file or "定义",
                        message=issue.message,
                        file=file,
                    )
                )
    return sorted(found, key=lambda p: (p.kind, p.code, p.file, p.pointer, p.field or ""))
