from __future__ import annotations

import copy
import json
import re
from collections.abc import Iterator
from decimal import Decimal
from typing import Any, Literal

from contracts.errors import InvalidQueryError
from contracts.query import (
    OverlayBin,
    OverlayCalculation,
    OverlayFilter,
    OverlayMeasure,
    QueryOverlay,
)
from contracts.semantic_model import PublishedSemanticView
from modules.cube_gateway import registry
from modules.data_platform import warehouse

_DECIMAL = re.compile(r"^-?\d+(\.\d+)?$")
_AGGREGATION = {
    "sum": "sum",
    "count": "count",
    "count_distinct": "count_distinct",
    "avg": "avg",
    "min": "min",
    "max": "max",
}
_ADDITIVE = {"sum", "count"}

_PLAIN_KEYS = {
    "name",
    "sql",
    "type",
    "filters",
    "title",
    "description",
    "format",
    "meta",
    "public",
    "shown",
    "drill_members",
}


def plain_aggregate(measure: dict[str, Any], types: set[str]) -> bool:

    return measure.get("type") in types and set(measure) <= _PLAIN_KEYS


def unplain_keys(measure: dict[str, Any]) -> list[str]:

    return sorted(set(measure) - _PLAIN_KEYS)


def _plain_additive(measure: dict[str, Any]) -> bool:
    return plain_aggregate(measure, _ADDITIVE)


def _exposed(model: dict[str, Any], view: str) -> Iterator[tuple[str, str, str, str, dict | None]]:

    target = next((v for v in model.get("views", []) if v.get("name") == view), None)
    if target is None:
        raise InvalidQueryError("指定的语义视图不存在或不可访问")
    cubes = {c["name"]: c for c in model.get("cubes", [])}
    for inclusion in target.get("cubes", []):
        join_path = inclusion.get("join_path", "")
        cube_name = join_path.split(".")[-1]
        cube = cubes.get(cube_name)
        if cube is None:
            continue
        names = [
            m["name"] for kind in ("dimensions", "measures", "segments") for m in cube.get(kind, [])
        ]
        includes = inclusion.get("includes")
        raw_excludes = inclusion.get("excludes")
        excludes = (
            {e for e in raw_excludes if isinstance(e, str)}
            if isinstance(raw_excludes, list)
            else set()
        )
        chosen: list[tuple[Any, Any, dict | None]]
        if includes == "*":
            chosen = [(name, None, None) for name in names]
        elif isinstance(includes, list):
            chosen = [
                (item.get("name"), item.get("alias"), item)
                if isinstance(item, dict)
                else (item, None, None)
                for item in includes
            ]
        else:
            continue
        label = inclusion.get("alias") or cube_name
        for name, alias, item in chosen:
            if not isinstance(name, str) or name in excludes or name not in names:
                continue
            public = alias if isinstance(alias, str) and alias else name
            if inclusion.get("prefix") is True:
                public = f"{label}_{public}"
            yield public, join_path, cube_name, name, item


def exposed_members(model: dict[str, Any], view: str) -> dict[str, tuple[str, str, str]]:

    return {public: (path, cube, name) for public, path, cube, name, _ in _exposed(model, view)}


def exposed_fields(
    model: dict[str, Any], view: str
) -> list[tuple[str, str, str, Literal["dimension", "measure"]]]:

    cubes = {c["name"]: c for c in model.get("cubes", [])}
    groups: tuple[tuple[str, Literal["dimension", "measure"]], ...] = (
        ("dimensions", "dimension"),
        ("measures", "measure"),
        ("segments", "dimension"),
    )
    out: dict[str, tuple[str, str, str, Literal["dimension", "measure"]]] = {}
    for public, _path, cube_name, name, item in _exposed(model, view):
        kind: Literal["dimension", "measure"] = "dimension"
        raw: dict = {}
        for group, group_kind in groups:
            found = next(
                (m for m in cubes[cube_name].get(group, []) if m.get("name") == name), None
            )
            if found is not None:
                kind, raw = group_kind, found
                break
        texts = []
        for key in ("title", "description"):
            value = (item or {}).get(key) or raw.get(key)
            texts.append(value if isinstance(value, str) else "")
        out[public] = (public, texts[0], texts[1], kind)
    return [out[name] for name in sorted(out)]


def member_sql(model: dict[str, Any], view: str) -> dict[str, str]:

    if not any(v.get("name") == view for v in model.get("views", [])):
        return {}
    cubes = {c["name"]: c for c in model.get("cubes", [])}
    out: dict[str, str] = {}
    for public, (_path, cube_name, name) in exposed_members(model, view).items():
        for kind in ("dimensions", "measures"):
            for member in cubes[cube_name].get(kind, []):
                if member.get("name") == name and isinstance(member.get("sql"), str):
                    out[public] = member["sql"]
    return out


def with_member_sql(
    views: list[PublishedSemanticView], model: dict[str, Any]
) -> list[PublishedSemanticView]:

    result = []
    for view in views:
        sqls = member_sql(model, view.name)
        measures = [m.model_copy(update={"sql": sqls.get(m.name, "")}) for m in view.measures]
        dimensions = [m.model_copy(update={"sql": sqls.get(m.name, "")}) for m in view.dimensions]
        result.append(view.model_copy(update={"measures": measures, "dimensions": dimensions}))
    return result


_TEMPLATE_CHARS = {"{": 123, "}": 125, "\\": 92, "\n": 10, "\r": 13}
_TEMPLATE_SPLIT = re.compile(r"([{}\\\n\r])")


def _string(value: str) -> str:
    if "\x00" in value:
        raise InvalidQueryError("筛选值不能包含 NUL 字符")
    parts = [
        f"chr({_TEMPLATE_CHARS[part]})"
        if part in _TEMPLATE_CHARS
        else "'" + part.replace("'", "''") + "'"
        for part in _TEMPLATE_SPLIT.split(value)
        if part
    ]
    if not parts:
        return "''"
    return parts[0] if len(parts) == 1 else "(" + " || ".join(parts) + ")"


def _number(value: str) -> str:
    if not _DECIMAL.match(value):
        raise InvalidQueryError("数值必须是十进制数")
    return value


class _Builder:
    def __init__(self, model: dict[str, Any], view: str) -> None:
        self.model = model
        self.exposed = exposed_members(model, view)
        self.cubes = {c["name"]: c for c in model["cubes"]}
        target = next(v for v in model["views"] if v["name"] == view)

        self.root = next(
            (inc for inc in target["cubes"] if "." not in inc.get("join_path", "")),
            target["cubes"][0],
        )
        if self.root.get("prefix") is True:
            raise InvalidQueryError("该视图的根路径使用了 prefix，暂不支持报表临时成员")
        self.home = self.root["join_path"].split(".")[-1]
        self.view = target
        self.public_of = {
            (cube, member): public for public, (_, cube, member) in self.exposed.items()
        }

        self.deps: dict[str, set[tuple[str, str]]] = {}

    def _ref(self, public: str) -> tuple[str, str, str]:
        found = self.exposed.get(public)
        if found is None:
            raise InvalidQueryError(f"成员不存在或不在该视图中：{public}")
        return found

    def _definition(self, public: str) -> tuple[str, dict[str, Any]]:
        _, cube, member = self._ref(public)
        for kind in ("dimensions", "measures"):
            for item in self.cubes[cube].get(kind, []):
                if item["name"] == member:
                    return kind, item
        raise InvalidQueryError(f"成员不存在或不在该视图中：{public}")

    def interp(self, public: str) -> str:

        _, cube, member = self._ref(public)
        return f"{{{member}}}" if cube == self.home else f"{{{cube}.{member}}}"

    def qual(self, public: str) -> str:

        _, cube, member = self._ref(public)
        return member if cube == self.home else f"{cube}.{member}"

    def dep_of(self, public: str) -> set[tuple[str, str]]:
        _, cube, member = self._ref(public)
        return self.deps.get(member, {(cube, member)}) if cube == self.home else {(cube, member)}

    def _dimension(self, public: str) -> dict[str, Any]:
        kind, item = self._definition(public)
        if kind != "dimensions":
            raise InvalidQueryError(f"这里只能引用维度：{public}")
        return item

    def add(
        self, kind: str, item: dict[str, Any], deps: set[tuple[str, str]], *, expose: bool
    ) -> None:
        name = item["name"]
        taken = set(self.exposed) | {
            m["name"]
            for k in ("dimensions", "measures", "segments")
            for m in self.cubes[self.home].get(k, [])
        }
        if name in taken:
            raise InvalidQueryError(f"临时成员与已有成员重名：{name}")
        self.cubes[self.home].setdefault(kind, []).append(item)
        self.deps[name] = deps
        if expose:
            self.exposed[name] = (self.root["join_path"], self.home, name)
            if isinstance(self.root.get("includes"), list):
                self.root["includes"].append(name)
        self._inherit_visibility(name, deps)
        self._inherit_view_visibility(name, deps)

    def _inherit_visibility(self, name: str, deps: set[tuple[str, str]]) -> None:
        for policy in self.cubes[self.home].get("access_policy", []):
            key = _group_key(policy)
            visible = all(self._visible(cube, member, key) for cube, member in deps)
            level = policy.get("member_level")
            if level is None:
                if not visible:
                    policy["member_level"] = {"includes": "*", "excludes": [name]}
                continue
            includes = level.get("includes", "*")
            if isinstance(includes, list):
                if visible:
                    includes.append(name)
            elif not visible:
                level.setdefault("excludes", []).append(name)

    def _inherit_view_visibility(self, name: str, deps: set[tuple[str, str]]) -> None:

        publics = [self.public_of.get(dep) for dep in deps]
        for policy in self.view.get("access_policy") or []:
            level = policy.get("member_level")
            if level is None:
                continue
            includes = level.get("includes", "*")
            excludes = level.get("excludes") or []
            granted = all(
                p is not None and (includes == "*" or p in includes) and p not in excludes
                for p in publics
            )
            if isinstance(includes, list):
                if granted:
                    includes.append(name)
            elif not granted:
                level.setdefault("excludes", []).append(name)

    def _visible(self, cube: str, member: str, key: str) -> bool:
        policies = self.cubes[cube].get("access_policy") or []
        if not policies:
            return True
        for policy in policies:
            if _group_key(policy) != key:
                continue
            level = policy.get("member_level")
            if level is None:
                return True
            includes = level.get("includes", "*")
            excludes = level.get("excludes") or []
            if (includes == "*" or member in includes) and member not in excludes:
                return True
        return False

    def filter_sql(self, item: OverlayFilter) -> str:
        column = self.interp(item.member)
        numeric = self._dimension(item.member).get("type") == "number"
        if item.operator == "set":
            return f"{column} IS NOT NULL"
        if item.operator == "notSet":
            return f"{column} IS NULL"
        if not item.values:
            raise InvalidQueryError(f"筛选缺少取值：{item.member}")
        literal = _number if numeric else _string
        if item.operator in {"equals", "notEquals"}:
            values = ", ".join(literal(v) for v in item.values)
            return f"{column} {'IN' if item.operator == 'equals' else 'NOT IN'} ({values})"
        if item.operator == "contains":
            return f"strpos(lower({column}), lower({_string(item.values[0])})) > 0"
        op = {"gt": ">", "gte": ">=", "lt": "<", "lte": "<="}[item.operator]
        return f"{column} {op} {literal(item.values[0])}"

    def _source_measure(self, public: str) -> dict[str, Any]:

        kind, source = self._definition(public)
        if kind != "measures":
            raise InvalidQueryError(f"这里只能引用指标：{public}")
        _, cube, _member = self._ref(public)
        if cube != self.home:
            raise InvalidQueryError(f"基于指标的自定义指标暂时只支持视图根 cube 上的指标：{public}")
        if not plain_aggregate(source, set(_AGGREGATION.values())):
            raise InvalidQueryError(
                f"{public} 不是普通聚合指标（计算指标 / 滚动窗口等），不能基于它创建"
            )
        return source

    def measure(self, item: OverlayMeasure) -> None:
        definition: dict[str, Any] = {"name": item.name}
        deps: set[tuple[str, str]] = set()
        column: str | None = None
        filters: list[dict[str, str]] = []
        if item.source is not None:
            source = self._source_measure(item.source)
            column = source.get("sql")

            filters = [dict(f) for f in source.get("filters") or []]
            deps |= self.dep_of(item.source)
        elif item.base is not None:
            self._dimension(item.base)
            deps |= self.dep_of(item.base)
            column = self.interp(item.base)
        source_name = str(self.cubes[self.home].get("data_source") or "")
        if (
            column is not None
            and item.aggregation in ("sum", "avg")
            and source_name.startswith("wh_sqlserver_")
        ):
            column = warehouse.promote_integer(column)
        if item.aggregation in _AGGREGATION:
            definition["type"] = _AGGREGATION[item.aggregation]

            if column is not None and not (item.source is not None and item.aggregation == "count"):
                definition["sql"] = column
        else:
            if column is None:
                raise InvalidQueryError(f"{item.aggregation} 需要基础成员")
            fraction = "0.5" if item.aggregation == "median" else _fraction(item.percentile or 0)
            definition["type"] = "number"
            definition["sql"] = f"PERCENTILE_DISC({fraction}) WITHIN GROUP (ORDER BY {column})"
        for f in item.filters:
            filters.append({"sql": self.filter_sql(f)})
            deps |= self.dep_of(f.member)
        if filters:
            definition["filters"] = filters
        self.add("measures", definition, deps, expose=True)

    def bin(self, item: OverlayBin) -> None:
        base = self._dimension(item.base)
        column = self.interp(item.base)
        deps = self.dep_of(item.base)
        numeric = base.get("type") == "number"
        if item.kind == "fixed_width":
            if not numeric:
                raise InvalidQueryError("固定宽度分箱只能用于数值维度")
            width = _number(item.width or "")
            if Decimal(width) <= 0:
                raise InvalidQueryError("分箱宽度必须大于 0")
            lower = f"FLOOR({column} / {width}) * {width}"
            label = (
                f"CASE WHEN {column} IS NULL THEN NULL ELSE "
                f"({lower})::text || '-' || ({lower} + {width})::text END"
            )
            order = f"FLOOR({column} / {width})"
        elif item.kind == "custom_range":
            if not numeric:
                raise InvalidQueryError("区间分箱只能用于数值维度")
            conditions: list[tuple[str, str]] = []
            for r in item.ranges:
                lo = _number(r.lower) if r.lower is not None else None
                hi = _number(r.upper) if r.upper is not None else None
                if lo is None and hi is None:
                    raise InvalidQueryError("区间至少要有上界或下界")
                if lo is None:
                    conditions.append((f"{column} < {hi}", f"<{hi}"))
                elif hi is None:
                    conditions.append((f"{column} >= {lo}", f"≥{lo}"))
                else:
                    conditions.append((f"{column} >= {lo} AND {column} < {hi}", f"{lo}-{hi}"))
            label = _case(column, [(c, _string(text)) for c, text in conditions], None)
            order = _case(column, [(c, str(i)) for i, (c, _) in enumerate(conditions)], None)
        else:
            literal = _number if numeric else _string
            conditions = [
                (f"{column} IN ({', '.join(literal(v) for v in g.values)})", g.label)
                for g in item.groups
            ]
            label = _case(
                column, [(c, _string(text)) for c, text in conditions], _string(item.other_label)
            )
            order = _case(
                column, [(c, str(i)) for i, (c, _) in enumerate(conditions)], str(len(conditions))
            )
        definition: dict[str, Any] = {"name": item.name, "type": "string", "sql": label}
        self.add("dimensions", definition, deps, expose=True)

        self.add(
            "dimensions",
            {"name": f"{item.name}__order", "type": "number", "sql": order},
            deps,
            expose=True,
        )

    def calculation(self, item: OverlayCalculation) -> None:
        kind, measure = self._definition(item.measure)
        if kind != "measures":
            raise InvalidQueryError(f"表计算只能基于度量：{item.measure}")
        ref = self.interp(item.measure)
        deps = set(self.dep_of(item.measure))
        for p in item.partition:
            self._dimension(p)
            deps |= self.dep_of(p)
        if item.kind == "percent_of_total":
            if not _plain_additive(measure):
                raise InvalidQueryError("占比只支持可加度量（sum / count），其余走结果集后处理")
            total = f"{item.name}__total"
            self.add(
                "measures",
                {
                    "name": total,
                    "multi_stage": True,
                    "sql": ref,
                    "type": "sum",
                    "grain": {"keep_only": [self.qual(p) for p in item.partition]},
                },
                deps,
                expose=False,
            )
            self.add(
                "measures",
                {
                    "name": item.name,
                    "multi_stage": True,
                    "sql": f"1.0 * {ref} / NULLIF({{{total}}}, 0)",
                    "type": "number",
                },
                deps,
                expose=True,
            )
        elif item.kind == "rank":
            definition: dict[str, Any] = {
                "name": item.name,
                "multi_stage": True,
                "type": "rank",
                "order_by": [{"sql": ref, "dir": "desc" if item.descending else "asc"}],
                "group_by": [self.qual(p) for p in item.partition],
            }
            self.add("measures", definition, deps, expose=True)
        elif item.kind == "running_total":
            _, cube, _ = self._ref(item.measure)
            if cube != self.home or not _plain_additive(measure):
                raise InvalidQueryError(
                    "累计只支持根 cube 上的可加度量（sum / count），其余走结果集后处理"
                )
            if item.time_dimension is not None:
                deps |= self.dep_of(item.time_dimension)
            definition = {
                "name": item.name,
                "type": measure["type"],
                "rolling_window": {"trailing": "unbounded"},
            }

            definition.update({k: measure[k] for k in ("sql", "filters") if k in measure})
            self.add("measures", definition, deps, expose=True)
        else:
            deps |= self.dep_of(item.time_dimension or "")
            prev = f"{item.name}__prev"
            self.add(
                "measures",
                {
                    "name": prev,
                    "multi_stage": True,
                    "sql": ref,
                    "type": "number",
                    "time_shift": [{"interval": f"1 {item.granularity}", "type": "prior"}],
                },
                deps,
                expose=False,
            )
            sql = (
                f"1.0 * {ref} / NULLIF({{{prev}}}, 0)"
                if item.kind == "percent_of_previous"
                else f"1.0 * ({ref} - {{{prev}}}) / NULLIF({{{prev}}}, 0)"
            )
            self.add(
                "measures",
                {"name": item.name, "multi_stage": True, "sql": sql, "type": "number"},
                deps,
                expose=True,
            )


def _group_key(policy: dict[str, Any]) -> str:
    return json.dumps(
        {k: v for k, v in policy.items() if k not in {"member_level", "row_level"}}, sort_keys=True
    )


def _fraction(percentile: int) -> str:
    return format(Decimal(percentile) / 100, "f").rstrip("0").rstrip(".") or "0"


def _case(column: str, whens: list[tuple[str, str]], otherwise: str | None) -> str:
    body = " ".join(f"WHEN {c} THEN {v}" for c, v in whens)
    tail = f" ELSE {otherwise}" if otherwise is not None else ""
    return f"CASE WHEN {column} IS NULL THEN NULL {body}{tail} END"


def canonical(overlay: QueryOverlay) -> QueryOverlay:

    return overlay.model_copy(
        update={
            "measures": sorted(overlay.measures, key=lambda m: m.name),
            "bins": sorted(overlay.bins, key=lambda b: b.name),
            "calculations": sorted(overlay.calculations, key=lambda c: c.name),
        }
    )


def overlay_sources(model: dict[str, Any], view: str) -> tuple[str, set[str], set[str]]:

    try:
        builder = _Builder(model, view)
    except (InvalidQueryError, StopIteration, IndexError, KeyError):
        return "", set(), set()
    usable = set()
    for public in builder.exposed:
        try:
            builder._source_measure(public)
        except InvalidQueryError:
            continue
        usable.add(public)
    off_root = {p for p, (_, cube, _m) in builder.exposed.items() if cube != builder.home}
    return builder.home, usable, off_root


_PLAIN_RATIO = re.compile(
    r"(?:ROUND\(\s*)?(?:1(?:\.0+)?\s*\*\s*)?(?:CAST\(\s*)?\{([\w.]+)\}(?:\s*::\s*\w+|\s+AS\s+\w+\s*\))?"
    r"\s*/\s*NULLIF\(\s*\{([\w.]+)\}(?:\s*::\s*\w+)?\s*,\s*0\s*\)(?:\s*,\s*\d+\s*\))?",
    re.IGNORECASE,
)


def ratio_measures(model: dict[str, Any], view: str, numerator: str, denominator: str) -> list[str]:

    exposed = exposed_members(model, view)
    if numerator not in exposed or denominator not in exposed:
        return []
    wanted = [exposed[numerator][1:], exposed[denominator][1:]]
    sql = {
        (cube["name"], m["name"]): str(m.get("sql") or "")
        for cube in model["cubes"]
        for m in cube.get("measures", [])
    }
    out = []
    for public, (_, cube, name) in exposed.items():
        found = _PLAIN_RATIO.fullmatch(sql.get((cube, name), "").strip())
        if found is None:
            continue
        parts = [ref.rpartition(".") for ref in found.groups()]
        if [(cube if q in ("", "CUBE") else q, member) for q, _, member in parts] == wanted:
            out.append(public)
    return out


def apply_overlay(model: dict[str, Any], view: str, overlay: QueryOverlay) -> dict[str, Any]:

    out = copy.deepcopy(model)
    builder = _Builder(out, view)
    ordered = canonical(overlay)
    for measure in ordered.measures:
        builder.measure(measure)
    for item in ordered.bins:
        builder.bin(item)
    for calc in ordered.calculations:
        builder.calculation(calc)
    return out


def _is_warehouse(base: registry.Artifact) -> bool:

    bindings = base.definition.get("bindings") or {}
    return any(isinstance(item, dict) and item.get("registration_id") for item in bindings.values())


def overlay_artifact(
    base: registry.Artifact, view: str, overlay: QueryOverlay
) -> registry.Artifact:

    ordered = canonical(overlay)
    if (ordered.measures or ordered.bins or ordered.calculations) and _is_warehouse(base):
        raise InvalidQueryError(
            "直连数仓的模型暂不支持报表自定义字段：这些字段按 PostgreSQL 语法生成，在数仓里可能算错"
        )
    model = apply_overlay(base.model, view, ordered)
    model_key = registry.digest(
        {
            "model": model,
            "revision": base.semantic_revision,
            "engine_version": registry.COMPILE_FORMAT,
        }
    )
    snapshots = base.definition.get("snapshots", {})
    definition = {
        **base.definition,
        "overlay": {"view": view, **ordered.model_dump(mode="json")},
        "base_artifact": base.id,
        "base_model": base.compilation_key,
    }
    identity = {
        "model_key": model_key,
        "model_id": base.definition.get("semantic_model"),
        "snapshots": snapshots,
    }
    return registry.Artifact(
        registry.digest(identity),
        base.semantic_revision,
        base.source_id,
        base.version_id,
        definition,
        model,
        model_key,
        base.snapshot_set_id,
    )
