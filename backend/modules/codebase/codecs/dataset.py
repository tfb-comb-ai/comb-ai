from __future__ import annotations

from typing import Any

from pydantic import ValidationError

from contracts.dataset import DatasetColumn
from contracts.dataset_collection import (
    NO_UPLOAD,
    DatasetCollectionDraft,
    DatasetTableEntry,
    DateTableSource,
    PythonSource,
    SqlInput,
    SqlQueryContext,
    SqlSource,
    TableAssetSource,
    UploadSource,
)
from modules.codebase.codecs import (
    CodecError,
    Context,
    Issue,
    Resource,
    dump_yaml,
    load_yaml,
    localized,
    pydantic_issues,
    python_issues,
    sql_issues,
)

MANIFEST = "dataset.yaml"
_MANIFEST_KEYS = {"name", "description", "tags", "localizations", "tables"}
_TABLE_KEYS = {
    "name",
    "description",
    "localizations",
    "source",
    "inputs",
    "connection",
    "schema",
    "wide_decimals",
    "sheet",
    "start",
    "end",
    "period",
    "grain",
    "asset",
    "storage",
    "columns",
    "tests",
    "lineage",
    "timeout_seconds",
    "memory_mb",
}
_SOURCES = {"upload", "calendar", "asset"}


def _unknown(meta: dict[str, Any], allowed: set[str], path: str, issues: list[Issue]) -> None:
    for key in sorted(set(meta) - allowed):
        issues.append(Issue(path, f"不认识的字段：{key}"))


def _inputs(raw: Any, path: str, issues: list[Issue], ctx: Context) -> list[SqlInput]:
    pairs: list[tuple[str, str]] = []
    if isinstance(raw, list):
        for item in raw:
            text = str(item)
            pairs.append((text.removeprefix("asset:"), text))
    elif isinstance(raw, dict):
        pairs = [(str(alias), str(ref)) for alias, ref in raw.items()]
    elif raw is not None:
        issues.append(Issue(path, "inputs 要写成列表或「别名: 引用」映射"))
    out: list[SqlInput] = []
    for alias, ref in pairs:
        target = ref.removeprefix("asset:")
        try:
            out.append(
                SqlInput(alias=alias, table_asset_id=ctx.instance("asset", target))
                if ref.startswith("asset:")
                else SqlInput(alias=alias, table_id=target)
            )
        except ValidationError as error:
            issues.extend(pydantic_issues(path, error))
    return out


def _columns(raw: Any, path: str, issues: list[Issue]) -> list[DatasetColumn]:
    if raw is None:
        return []
    if not isinstance(raw, dict):
        issues.append(Issue(path, "columns 要写成「列名: 说明」映射"))
        return []
    out: list[DatasetColumn] = []
    for name, spec in raw.items():
        try:
            out.append(DatasetColumn(column=str(name), **(spec or {})))
        except (ValidationError, TypeError) as error:
            issues.extend(pydantic_issues(f"{path} · {name}", error))
    return out


def decode(
    resource: Resource, files: dict[str, str], ctx: Context
) -> tuple[DatasetCollectionDraft | None, list[Issue]]:
    issues: list[Issue] = []
    manifest_path = resource.file(MANIFEST)
    manifest = load_yaml(files.get(MANIFEST, ""), manifest_path, issues)
    _unknown(manifest, _MANIFEST_KEYS, manifest_path, issues)
    codes: set[str] = set()
    for name in files:
        if name == MANIFEST:
            continue
        if "/" in name:
            issues.append(Issue(resource.file(name), "数据集目录里不支持子目录", "warning"))
            continue
        stem, dot, ext = name.rpartition(".")
        if not dot or ext not in ("sql", "yaml", "py"):
            continue
        codes.add(stem)
    order = [str(c) for c in manifest.get("tables") or []]
    ordered = [c for c in order if c in codes] + sorted(codes - set(order))
    for code in sorted(set(order) - codes):
        issues.append(Issue(manifest_path, f"tables 里列出的表 {code} 没有对应文件"))

    tables: list[DatasetTableEntry] = []
    soft: list[Issue] = []
    for code in ordered:
        meta_path = resource.file(f"{code}.yaml")
        meta = load_yaml(files.get(f"{code}.yaml", ""), meta_path, issues)
        _unknown(meta, _TABLE_KEYS, meta_path, issues)
        sql = files.get(f"{code}.sql")
        python = files.get(f"{code}.py")
        source: Any
        unavailable = ""
        if sql is not None and python is not None:
            issues.append(Issue(meta_path, f"表 {code} 同时有 .sql 和 .py，只能留一个"))
            continue
        if python is not None:
            soft.extend(python_issues(resource.file(f"{code}.py"), python))

            if "source" in meta:
                issues.append(Issue(meta_path, "已经有 .py 文件，不能再写 source"))
            if meta.get("storage", "materialized") != "materialized":
                issues.append(Issue(meta_path, "Python 表只能 storage: materialized"))
            meta["storage"] = "materialized"
            try:
                source = PythonSource(
                    code=python,
                    inputs=_inputs(meta.get("inputs"), meta_path, issues, ctx),
                    **{k: meta[k] for k in ("timeout_seconds", "memory_mb") if k in meta},
                )
            except ValidationError as error:
                issues.extend(pydantic_issues(resource.file(f"{code}.py"), error))
                continue
        elif sql is not None:
            if "source" in meta:
                issues.append(Issue(meta_path, "已经有 .sql 文件，不能再写 source"))
            if not meta.get("connection"):
                soft.extend(sql_issues(resource.file(f"{code}.sql"), sql))
            if meta.get("connection"):
                if meta.get("inputs"):
                    issues.append(Issue(meta_path, "在连接上执行的 SQL 不能再声明平台输入"))
                try:
                    source = SqlSource(
                        sql=sql.rstrip() or " ",
                        query_context=SqlQueryContext(
                            connection_id=ctx.connection(str(meta["connection"])),
                            schema_name=str(meta.get("schema") or ""),
                        ),
                        wide_decimals=meta.get("wide_decimals") or {},
                    )
                except ValidationError as error:
                    issues.extend(pydantic_issues(meta_path, error))
                    continue
            else:
                source = SqlSource(
                    sql=sql.rstrip() or " ",
                    inputs=_inputs(meta.get("inputs"), meta_path, issues, ctx),
                )
        else:
            kind = meta.get("source")
            if kind not in _SOURCES:
                issues.append(
                    Issue(meta_path, "没有 .sql 文件时要写 source: upload / calendar / asset")
                )
                continue
            try:
                if kind == "upload":
                    upload = ctx.upload(resource.code, code)
                    if upload is None:
                        unavailable = "还没有上传文件，请先上传文件"
                        issues.append(
                            Issue(meta_path, f"表 {code} 还没有上传文件，请先上传文件", "warning")
                        )
                    source = UploadSource(
                        upload_id=upload or NO_UPLOAD, sheet=str(meta.get("sheet") or "")
                    )
                elif kind == "calendar":
                    source = DateTableSource.model_validate(
                        {"start": meta.get("start"), "end": meta.get("end")}
                        | ({"grain": meta["period"]} if meta.get("period") else {})
                    )
                else:
                    asset = str(meta.get("asset") or "")
                    source = TableAssetSource(
                        table_asset_id=ctx.instance("asset", asset) if asset else ""
                    )
            except ValidationError as error:
                issues.extend(pydantic_issues(meta_path, error))
                continue
        try:
            tables.append(
                DatasetTableEntry(
                    id=code,
                    name=str(meta.get("name") or code),
                    description=str(meta.get("description") or ""),
                    localizations=meta.get("localizations") or {},
                    source=source,
                    columns=_columns(meta.get("columns"), meta_path, issues),
                    grain=meta.get("grain") or [],
                    storage_mode=meta.get("storage") or "query_ref",
                    tests=meta.get("tests") or [],
                    lineage=meta.get("lineage") or None,
                    **(
                        {"availability": "unavailable", "unavailable_reason": unavailable}
                        if unavailable
                        else {}
                    ),
                )
            )
        except ValidationError as error:
            issues.extend(pydantic_issues(meta_path, error))
            continue
    try:
        draft = DatasetCollectionDraft(
            id=ctx.instance("dataset", resource.code),
            name=str(manifest.get("name") or resource.code),
            description=str(manifest.get("description") or ""),
            localizations=manifest.get("localizations") or {},
            space_id=ctx.space_id,
            tags=[str(t) for t in manifest.get("tags") or []],
            tables=tables,
        )
    except ValidationError as error:
        issues.extend(pydantic_issues(manifest_path, error))
        return None, issues
    hard = any(i.severity == "error" for i in issues)
    issues += soft
    return (None if hard else draft), issues


def _drop_empty(value: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in value.items() if v not in (None, "", [], {})}


def _input_refs(inputs: list[SqlInput], ctx: Context) -> list[str] | dict[str, str] | None:

    if not inputs:
        return None
    targets = {i.alias: i.table_id or ctx.code_of("asset", i.table_asset_id) for i in inputs}
    plain = all(alias == target for alias, target in targets.items())
    refs = {i.alias: (i.table_id if i.table_id else f"asset:{targets[i.alias]}") for i in inputs}
    return list(refs.values()) if plain else refs


def encode(
    draft: DatasetCollectionDraft, existing: dict[str, str], ctx: Context
) -> dict[str, str | None]:

    out: dict[str, str | None] = {}
    ids = [t.id for t in draft.tables]
    manifest = _drop_empty(
        {
            "name": draft.name if draft.name != ctx.code_of("dataset", draft.id) else None,
            "description": draft.description,
            "tags": list(draft.tags),
            "localizations": localized(draft.localizations),
            "tables": ids if ids != sorted(ids) else None,
        }
    )
    out[MANIFEST] = dump_yaml(manifest, existing.get(MANIFEST)) if manifest else ""
    for table in draft.tables:
        if table.prep_steps:
            raise CodecError(f"表 {table.name} 还有图形化准备步骤：先转成 SQL 再保存")
        meta: dict[str, Any] = {
            "name": table.name if table.name != table.id else None,
            "description": table.description,
            "localizations": localized(table.localizations),
        }
        source = table.source
        sql: str | None = None
        python: str | None = None
        budget: dict[str, Any] = {}
        if isinstance(source, PythonSource):
            python = source.code
            meta["inputs"] = _input_refs(source.inputs, ctx)
            defaults = PythonSource(code="def handle(inputs): ...")
            if source.timeout_seconds != defaults.timeout_seconds:
                seconds = source.timeout_seconds
                budget["timeout_seconds"] = int(seconds) if seconds.is_integer() else seconds
            if source.memory_mb != defaults.memory_mb:
                budget["memory_mb"] = source.memory_mb
        elif isinstance(source, SqlSource):
            if source.externals:
                raise CodecError(
                    f"表 {table.name} 用的是旧的混合取数方式，请改成在连接上执行的 SQL"
                )
            sql = source.sql.rstrip() + "\n"
            if source.query_context is not None:
                meta["connection"] = ctx.connection_name(source.query_context.connection_id)
                meta["schema"] = source.query_context.schema_name
                meta["wide_decimals"] = dict(source.wide_decimals) or None
            elif source.inputs:
                meta["inputs"] = _input_refs(source.inputs, ctx)
        elif isinstance(source, UploadSource):
            meta.update(source="upload", sheet=source.sheet)
        elif isinstance(source, DateTableSource):
            meta.update(
                source="calendar",
                start=source.start.isoformat(),
                end=source.end.isoformat(),
                period=source.grain if source.grain != "day" else None,
            )
        else:
            meta.update(source="asset", asset=ctx.code_of("asset", source.table_asset_id))
        meta["grain"] = list(table.grain)
        meta["storage"] = table.storage_mode if table.storage_mode != "query_ref" else None
        meta.update(budget)
        meta["columns"] = {
            c.column: c.model_dump(mode="json", exclude={"column"}, exclude_defaults=True) or None
            for c in table.columns
        }
        meta["tests"] = [t.model_dump(mode="json") for t in table.tests]
        meta["lineage"] = (
            table.lineage.model_dump(mode="json", exclude_defaults=True) if table.lineage else None
        )
        meta = _drop_empty(meta)
        out[f"{table.id}.sql"] = sql
        out[f"{table.id}.py"] = python
        out[f"{table.id}.yaml"] = (
            dump_yaml(meta, existing.get(f"{table.id}.yaml")) if meta else None
        )
    for name in existing:
        stem, dot, ext = name.rpartition(".")
        if dot and ext in ("sql", "yaml", "py") and name != MANIFEST and stem not in ids:
            out[name] = None
    return {name: text for name, text in out.items() if not (text is None and name not in existing)}
