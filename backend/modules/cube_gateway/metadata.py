import copy
from typing import Any

from contracts.semantic_model import (
    DISPLAY_UNITS,
    MAX_SYNONYM_LENGTH,
    MAX_SYNONYMS,
    FilterValue,
    PublishedSemanticMember,
    PublishedSemanticView,
)
from modules.cube_gateway.overlay import exposed_members


def member_localizations(definition: dict[str, Any], view: str) -> dict[str, dict[str, Any]]:

    translations = definition.get("member_localizations") or {}
    native = definition.get("native") or {}
    target = next((item for item in native.get("views", []) if item.get("name") == view), None)
    result: dict[str, dict[str, Any]] = {}
    if target is not None:
        for name, (_path, cube, member) in exposed_members(native, view).items():
            base = translations.get(f"{cube}.{member}") or {}
            if base:
                result[f"{view}.{name}"] = {locale: dict(text) for locale, text in base.items()}
    for name, locales in translations.items():
        if not name.startswith(view + "."):
            continue
        merged = result.setdefault(name, {})
        for locale, text in locales.items():
            merged[locale] = {**merged.get(locale, {}), **text}
    return result


def member_display(
    definition: dict[str, Any], view: str
) -> dict[str, tuple[int | None, str | None]]:

    native = definition.get("native") or {}
    if not any(item.get("name") == view for item in native.get("views", [])):
        return {}
    cubes = {cube.get("name"): cube for cube in native.get("cubes", [])}
    result: dict[str, tuple[int | None, str | None]] = {}
    for name, (_path, cube, member) in exposed_members(native, view).items():
        raw = next(
            (
                item
                for kind in ("measures", "dimensions")
                for item in (cubes.get(cube) or {}).get(kind, [])
                if item.get("name") == member
            ),
            None,
        )
        meta = raw.get("meta") if isinstance(raw, dict) else None
        if not isinstance(meta, dict):
            continue
        decimals = meta.get("decimals")
        if not (
            isinstance(decimals, int) and not isinstance(decimals, bool) and 0 <= decimals <= 10
        ):
            decimals = None
        unit = meta.get("unit") if meta.get("unit") in DISPLAY_UNITS else None
        if decimals is not None or unit is not None:
            result[name] = (decimals, unit)
    return result


def synonyms_of(item: Any) -> list[str] | None:

    meta = item.get("meta") if isinstance(item, dict) else None
    raw = meta.get("synonyms") if isinstance(meta, dict) else None
    if not isinstance(raw, list):
        return None
    seen: set[str] = set()
    out: list[str] = []
    for value in raw:
        if not isinstance(value, str):
            return None
        text = value.strip()
        if not text or len(text) > MAX_SYNONYM_LENGTH or text.casefold() in seen:
            continue
        seen.add(text.casefold())
        out.append(text)
    return out[:MAX_SYNONYMS] or None


def without_synonyms(native: dict[str, Any]) -> dict[str, Any]:

    def has(item: Any) -> bool:
        meta = item.get("meta") if isinstance(item, dict) else None
        return isinstance(meta, dict) and "synonyms" in meta

    def items(doc: dict[str, Any]) -> list[dict[str, Any]]:
        found = [v for v in doc.get("views") or [] if isinstance(v, dict)]
        for cube in doc.get("cubes") or []:
            if not isinstance(cube, dict):
                continue
            for kind in ("measures", "dimensions", "segments"):
                found.extend(m for m in cube.get(kind) or [] if isinstance(m, dict))
        return found

    if not any(has(item) for item in items(native)):
        return native
    stripped = copy.deepcopy(native)
    for item in items(stripped):
        if has(item):
            item["meta"].pop("synonyms")
            if not item["meta"]:
                item.pop("meta")
    return stripped


def member_synonyms(definition: dict[str, Any], view: str) -> dict[str, list[str]]:

    native = definition.get("native") or {}
    if not any(item.get("name") == view for item in native.get("views", [])):
        return {}
    cubes = {cube.get("name"): cube for cube in native.get("cubes", [])}
    result: dict[str, list[str]] = {}
    for name, (_path, cube, member) in exposed_members(native, view).items():
        raw = next(
            (
                item
                for kind in ("measures", "dimensions")
                for item in (cubes.get(cube) or {}).get(kind, [])
                if item.get("name") == member
            ),
            None,
        )
        found = synonyms_of(raw)
        if found:
            result[name] = found
    return result


def view_synonyms(definition: dict[str, Any], view: str) -> list[str] | None:
    native = definition.get("native") or {}
    target = next((v for v in native.get("views", []) if v.get("name") == view), None)
    return synonyms_of(target)


MAX_FILTER_VALUES = 200


def member_filter_values(definition: dict[str, Any], view: str) -> dict[str, list[FilterValue]]:

    native = definition.get("native") or {}
    if not any(item.get("name") == view for item in native.get("views", [])):
        return {}
    cubes = {cube.get("name"): cube for cube in native.get("cubes", [])}
    result: dict[str, list[FilterValue]] = {}
    for name, (_path, cube, member) in exposed_members(native, view).items():
        raw = next(
            (
                item
                for item in (cubes.get(cube) or {}).get("dimensions", [])
                if item.get("name") == member
            ),
            None,
        )
        meta = raw.get("meta") if isinstance(raw, dict) else None
        values = meta.get("filter_values") if isinstance(meta, dict) else None
        if not isinstance(values, list) or not 0 < len(values) <= MAX_FILTER_VALUES:
            continue
        parsed: list[FilterValue] = []
        for item in values:
            if isinstance(item, dict):
                value, label = item.get("value"), item.get("label")
            else:
                value, label = item, None
            if isinstance(value, bool) or not isinstance(value, (str, int, float)):
                parsed = []
                break
            if label is not None and not isinstance(label, str):
                parsed = []
                break
            parsed.append(FilterValue(value=str(value), label=label))
        if parsed and len({v.value for v in parsed}) == len(parsed):
            result[name] = parsed
    return result


def published_members(
    metadata: dict[str, Any], views: list[str], definition: dict[str, Any] | None = None
) -> list[PublishedSemanticView]:
    definition = definition or {}
    view_translations = definition.get("view_localizations") or {}
    result = []
    for view in metadata.get("cubes", []):
        name = view.get("name")
        if name not in views:
            continue
        member_translations = member_localizations(definition, name)
        display = member_display(definition, name)
        choices = member_filter_values(definition, name)
        synonyms = member_synonyms(definition, name)
        groups = {}
        for kind in ("measures", "dimensions"):
            groups[kind] = [
                PublishedSemanticMember(
                    name=member["name"].removeprefix(name + "."),
                    label=member.get("shortTitle") or member.get("title") or member["name"],
                    type=member.get("type", "string"),
                    description=member.get("description") or "",
                    localizations=member_translations.get(member["name"], {}),
                    format=member["format"] if isinstance(member.get("format"), str) else None,
                    agg_type=member.get("aggType") if kind == "measures" else None,
                    decimals=display.get(member["name"].removeprefix(name + "."), (None, None))[0],
                    unit=display.get(member["name"].removeprefix(name + "."), (None, None))[1],
                    filter_values=(
                        choices.get(member["name"].removeprefix(name + "."))
                        if kind == "dimensions"
                        else None
                    ),
                    synonyms=synonyms.get(member["name"].removeprefix(name + ".")),
                    drill_members=(
                        _drill_members(member, name, view) if kind == "measures" else None
                    ),
                )
                for member in view.get(kind, [])
                if member.get("isVisible", True) and member.get("public", True)
            ]
        result.append(
            PublishedSemanticView(
                name=name,
                title=view.get("title") or "",
                description=view.get("description") or "",
                localizations=view_translations.get(name, {}),
                synonyms=view_synonyms(definition, name),
                **groups,
            )
        )
    return result


def _drill_members(member: dict, view: str, meta: dict) -> list[str] | None:

    names = member.get("drillMembers")
    if not isinstance(names, list) or not names:
        return None
    visible = {
        d["name"]
        for d in meta.get("dimensions", [])
        if d.get("isVisible", True) and d.get("public", True)
    }
    picked = [n.removeprefix(view + ".") for n in names if isinstance(n, str) and n in visible]
    return picked or None
