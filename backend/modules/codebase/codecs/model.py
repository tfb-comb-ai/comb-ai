from __future__ import annotations

import json
from typing import Any

from pydantic import ValidationError

from contracts.semantic_model import CubeBinding, CubeLayout, SemanticModelDraft
from modules.codebase.codecs import (
    IDENTIFIER,
    CodecError,
    Context,
    Issue,
    Resource,
    dump_yaml,
    load_yaml,
    localized,
    pydantic_issues,
)
from modules.codebase.codecs import dataset as dataset_codec
from modules.codebase.lineage import MEMBER_KINDS
from modules.semantic_models.checks import member_reference_issues

MANIFEST = "model.yaml"
LOCALES = "locales.yaml"
LAYOUT = "layout.json"
_MANIFEST_KEYS = {"name", "description", "timezone", "localizations"}


def _members(files: dict[str, str], folder: str) -> list[tuple[str, str]]:
    return sorted(
        (name.removeprefix(f"{folder}/").rpartition(".")[0], name)
        for name in files
        if name.startswith(f"{folder}/")
        and name.endswith((".yml", ".yaml"))
        and name.count("/") == 1
    )


_WAREHOUSE_KEYS = {"connection", "schema", "table", "primary_key", "columns"}


def _warehouse(
    raw: Any, path: str, ctx: Context, issues: list[Issue], sql: str | None, sql_name: str
) -> CubeBinding | None:
    if not isinstance(raw, dict):
        issues.append(
            Issue(path, "warehouse 要写成映射：connection、schema、table、primary_key、columns")
        )
        return None
    for key in sorted(set(raw) - _WAREHOUSE_KEYS):
        issues.append(Issue(path, f"warehouse 里不认识的字段：{key}"))
    name = str(raw.get("connection") or "")
    connection = ctx.connection(name) if name else ""
    registration = next((rid for rid, cid in ctx.registrations.items() if cid == connection), None)
    if registration is None:
        issues.append(Issue(path, f"这个空间没有登记连接「{name}」（或没有获得它的授权）"))
        return None
    if sql is not None and raw.get("table"):
        issues.append(Issue(path, f"warehouse 的 table 和 {sql_name} 只能有一个"))
        return None
    columns = dataset_codec._columns(raw.get("columns"), path, issues)
    return CubeBinding(
        registration_id=registration,
        schema_name=str(raw.get("schema") or ""),
        table=str(raw.get("table") or "") or None,
        sql=sql.strip() if sql is not None else None,
        primary_key=[str(k) for k in raw.get("primary_key") or []],
        columns=columns,
    )


def _take_lineage(
    item: dict[str, Any], key: str, path: str, lineage: dict[str, str], issues: list[Issue]
) -> None:

    meta = item.get("meta")
    if not isinstance(meta, dict) or "lineage" not in meta:
        return
    value = meta.pop("lineage")
    if not meta:
        item.pop("meta")
    if isinstance(value, str) and value.strip():
        lineage[key] = value.strip()
    else:
        issues.append(Issue(path, f"{key} 的 meta.lineage 要写成字符串，已忽略", "warning"))


def _lineage_of(
    cube: dict[str, Any], path: str, lineage: dict[str, str], issues: list[Issue]
) -> None:
    name = str(cube.get("name"))
    _take_lineage(cube, name, path, lineage, issues)
    for kind in MEMBER_KINDS:
        for member in cube.get(kind) or []:
            if isinstance(member, dict) and isinstance(member.get("name"), str):
                _take_lineage(member, f"{name}.{member['name']}", path, lineage, issues)


def _put_lineage(item: dict[str, Any], key: str, lineage: dict[str, str]) -> dict[str, Any]:
    value = lineage.get(key)
    if not value:
        return item
    meta = item.get("meta")
    return {**item, "meta": {**(meta if isinstance(meta, dict) else {}), "lineage": value}}


def _cube_with_lineage(cube: dict[str, Any], lineage: dict[str, str]) -> dict[str, Any]:
    name = str(cube.get("name"))
    out = _put_lineage(cube, name, lineage)
    for kind in MEMBER_KINDS:
        members = out.get(kind)
        if isinstance(members, list):
            out = {
                **out,
                kind: [
                    _put_lineage(m, f"{name}.{m['name']}", lineage)
                    if isinstance(m, dict) and isinstance(m.get("name"), str)
                    else m
                    for m in members
                ],
            }
    return out


def _binding(ref: str, ctx: Context) -> CubeBinding:
    if ref.startswith("asset:"):
        return CubeBinding(dataset_id=ctx.instance("asset", ref.removeprefix("asset:")))
    dataset, dot, table = ref.partition(".")
    if not dot or not IDENTIFIER.match(dataset) or not IDENTIFIER.match(table):
        raise ValueError("sql_table 要写成 数据集编码.表编码 或 asset:表资产编码")
    return CubeBinding(
        collection_id=ctx.instance("dataset", dataset),
        definition_revision=ctx.revision(dataset),
        table_id=table,
    )


def decode(
    resource: Resource, files: dict[str, str], ctx: Context
) -> tuple[SemanticModelDraft | None, list[Issue]]:
    issues: list[Issue] = []
    manifest_path = resource.file(MANIFEST)
    manifest = load_yaml(files.get(MANIFEST, ""), manifest_path, issues)
    for key in sorted(set(manifest) - _MANIFEST_KEYS):
        issues.append(Issue(manifest_path, f"不认识的字段：{key}"))
    cubes: list[dict[str, Any]] = []
    cube_files: dict[str, str] = {}
    bindings: dict[str, CubeBinding] = {}
    lineage: dict[str, str] = {}
    for stem, name in _members(files, "cubes"):
        path = resource.file(name)
        cube = load_yaml(files[name], path, issues)
        if not cube:
            continue
        if cube.setdefault("name", stem) != stem:
            issues.append(Issue(path, f"cube 名 {cube['name']} 和文件名 {stem} 不一致"))
            continue
        if "sql" in cube:
            issues.append(
                Issue(path, "cube 不能写 sql：数据由 sql_table 指定的表提供，SQL 由平台注入")
            )
            continue
        ref = cube.pop("sql_table", None)
        direct = cube.pop("warehouse", None)
        sql = files.get(f"cubes/{stem}.sql")
        if sql is not None and direct is None:
            issues.append(
                Issue(path, f"cubes/{stem}.sql 只给数仓直连的 cube 用：cube 里要写 warehouse")
            )
        if ref is not None and direct is not None:
            issues.append(Issue(path, "sql_table 和 warehouse 只能写一个"))
        elif direct is not None:
            try:
                found = _warehouse(direct, path, ctx, issues, sql, f"cubes/{stem}.sql")
                if found is not None:
                    bindings[stem] = found
            except (ValueError, ValidationError) as error:
                issues.extend(pydantic_issues(path, error))
        elif ref is None:
            issues.append(Issue(path, f"cube {stem} 还没写 sql_table，不能发布", "warning"))
        else:
            try:
                bindings[stem] = _binding(str(ref), ctx)
            except (ValueError, ValidationError) as error:
                issues.extend(pydantic_issues(path, error))
        _lineage_of(cube, path, lineage, issues)
        cubes.append(cube)
        cube_files[stem] = path
    views: list[dict[str, Any]] = []
    for stem, name in _members(files, "views"):
        path = resource.file(name)
        view = load_yaml(files[name], path, issues)
        if view and view.setdefault("name", stem) != stem:
            issues.append(Issue(path, f"view 名 {view['name']} 和文件名 {stem} 不一致"))
        elif view:
            _take_lineage(view, stem, path, lineage, issues)
            views.append(view)
    locales = load_yaml(files.get(LOCALES, ""), resource.file(LOCALES), issues)
    for problem in member_reference_issues({"cubes": cubes}):
        issues.append(Issue(cube_files[problem.path[1]], problem.message))
    layout: dict[str, Any] = {}
    if LAYOUT in files:
        try:
            layout = json.loads(files[LAYOUT]) or {}
        except json.JSONDecodeError as error:
            issues.append(Issue(resource.file(LAYOUT), f"JSON 语法错误：第 {error.lineno} 行"))
    try:
        draft = SemanticModelDraft(
            id=ctx.instance("model", resource.code),
            name=str(manifest.get("name") or resource.code),
            description=str(manifest.get("description") or ""),
            localizations=manifest.get("localizations") or {},
            view_localizations=locales.get("views") or {},
            member_localizations=locales.get("members") or {},
            space_id=ctx.space_id,
            native={"cubes": cubes, "views": views},
            bindings=bindings,
            layout={
                k: CubeLayout.model_validate(v) for k, v in (layout.get("layout") or {}).items()
            },
            collections=list(layout.get("collections") or []),
            timezone=str(manifest.get("timezone") or "UTC"),
            lineage=lineage,
        )
    except (ValidationError, ValueError) as error:
        issues.extend(pydantic_issues(manifest_path, error))
        return None, issues
    if any(i.severity == "error" for i in issues):
        return None, issues
    return draft, issues


def _direct(binding: CubeBinding, ctx: Context) -> dict[str, Any]:
    assert binding.registration_id is not None
    connection = ctx.registrations.get(binding.registration_id)
    if connection is None:
        raise CodecError("直连模型绑的连接登记在这个空间里不存在（或已撤销授权）")
    block: dict[str, Any] = {"connection": ctx.connection_name(connection)}
    if binding.schema_name:
        block["schema"] = binding.schema_name
    if binding.sql is None:
        block["table"] = binding.table
    block["primary_key"] = list(binding.primary_key)
    block["columns"] = {
        c.column: c.model_dump(mode="json", exclude={"column"}, exclude_defaults=True) or None
        for c in binding.columns
    }
    return block


def _ref(binding: CubeBinding, ctx: Context) -> str:
    if binding.collection_id and binding.table_id:
        return f"{ctx.code_of('dataset', binding.collection_id)}.{binding.table_id}"
    return f"asset:{ctx.code_of('asset', binding.dataset_id or '')}"


def encode(
    draft: SemanticModelDraft, existing: dict[str, str], ctx: Context
) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    manifest = {
        k: v
        for k, v in {
            "name": draft.name if draft.name != ctx.code_of("model", draft.id) else None,
            "description": draft.description,
            "timezone": draft.timezone if draft.timezone != "UTC" else None,
            "localizations": localized(draft.localizations),
        }.items()
        if v
    }
    out[MANIFEST] = dump_yaml(manifest, existing.get(MANIFEST)) if manifest else ""
    for cube in draft.native.get("cubes") or []:
        name = str(cube.get("name") or "")
        if not IDENTIFIER.match(name):
            raise CodecError(f"cube 名不合法：{name or '（空）'}")
        head: dict[str, Any] = {"name": name}
        binding = draft.bindings.get(name)
        if binding is not None and binding.registration_id:
            head["warehouse"] = _direct(binding, ctx)
            if binding.sql is not None:
                out[f"cubes/{name}.sql"] = binding.sql.strip() + "\n"
        elif binding is not None:
            head["sql_table"] = _ref(binding, ctx)
        body = _cube_with_lineage(cube, draft.lineage)
        out[f"cubes/{name}.yml"] = dump_yaml(
            head | {k: v for k, v in body.items() if k != "name"}, existing.get(f"cubes/{name}.yml")
        )
    for view in draft.native.get("views") or []:
        name = str(view.get("name") or "")
        if not IDENTIFIER.match(name):
            raise CodecError(f"view 名不合法：{name or '（空）'}")
        body = _put_lineage(view, name, draft.lineage)
        out[f"views/{name}.yml"] = dump_yaml(
            {"name": name} | {k: v for k, v in body.items() if k != "name"},
            existing.get(f"views/{name}.yml"),
        )
    locales = {
        k: v
        for k, v in {
            "views": {name: localized(item) for name, item in draft.view_localizations.items()},
            "members": {name: localized(item) for name, item in draft.member_localizations.items()},
        }.items()
        if v
    }
    out[LOCALES] = dump_yaml(locales, existing.get(LOCALES)) if locales else None
    layout = {
        k: v
        for k, v in {
            "layout": {
                k: v.model_dump(mode="json", exclude_none=True) for k, v in draft.layout.items()
            },
            "collections": list(draft.collections),
        }.items()
        if v
    }
    out[LAYOUT] = (
        json.dumps(layout, ensure_ascii=False, indent=2, sort_keys=True) + "\n" if layout else None
    )
    for name in existing:
        if name.startswith(("cubes/", "views/")) and name not in out:
            out[name] = None
    return {name: text for name, text in out.items() if not (text is None and name not in existing)}
