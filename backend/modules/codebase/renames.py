from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from contracts.report_library import CHART_TIME_GRAINS
from modules.codebase import impact, lineage


@dataclass
class ModelRenames:
    views: dict[str, str] = field(default_factory=dict)
    fields: dict[str, dict[str, str]] = field(default_factory=dict)
    time: set[tuple[str, str]] = field(default_factory=set)

    def __bool__(self) -> bool:
        return bool(self.views or any(self.fields.values()))

    def report_renames(self, model_code: str) -> list[dict[str, str]]:

        out: list[dict[str, str]] = [
            {"explore": f"{model_code}__{old}", "type": "view", "from": old, "to": new}
            for old, new in sorted(self.views.items())
        ]
        for view, names in sorted(self.fields.items()):
            for old, new in sorted(names.items()):
                pairs = [(old, new)]
                if (view, new) in self.time:
                    pairs += [(f"{old}_{g}", f"{new}_{g}") for g in CHART_TIME_GRAINS]
                for a, b in pairs:
                    out.append(
                        {
                            "explore": f"{model_code}__{view}",
                            "type": "field",
                            "from": f"{view}_{a}",
                            "to": f"{view}_{b}",
                        }
                    )
        return out


def _by_source(
    fields: dict[str, tuple[str, str, str]], ids: dict[str, str]
) -> dict[str, tuple[str, str]]:

    seen: dict[str, list[tuple[str, str]]] = {}
    for public, (_kind, type_, source) in fields.items():
        seen.setdefault(ids.get(source, source), []).append((public, type_))
    return {k: v[0] for k, v in seen.items() if len(v) == 1}


def model_renames(
    before: tuple[dict[str, Any], dict[str, str]] | None,
    after: tuple[dict[str, Any], dict[str, str]] | None,
) -> ModelRenames:

    out = ModelRenames()
    if before is None or after is None:
        return out
    (old_native, old_lineage), (new_native, new_lineage) = before, after
    old_ids = lineage.model_ids(old_native, old_lineage)
    new_ids = lineage.model_ids(new_native, new_lineage)
    old_views, new_views = impact.exposed(old_native), impact.exposed(new_native)
    new_by_id = {new_ids.get(name, name): name for name in new_views}
    for old_view, old_fields in old_views.items():
        new_view = new_by_id.get(old_ids.get(old_view, old_view))
        if new_view is None:
            continue
        if new_view != old_view:
            out.views[old_view] = new_view
        was = _by_source(old_fields, old_ids)
        now = _by_source(new_views[new_view], new_ids)
        names: dict[str, str] = {}
        for source, (old_public, _type) in was.items():
            if source in now and now[source][0] != old_public:
                new_public, type_ = now[source]
                names[old_public] = new_public
                if type_ == "time":
                    out.time.add((new_view, new_public))
        if names:
            out.fields[new_view] = names
    return out


def column_renames(
    before: list[dict[str, Any]], after: list[dict[str, Any]]
) -> dict[str, dict[str, str]]:

    old_ids = lineage.dataset_ids(before)
    new_ids = lineage.dataset_ids(after)
    new_by_id = {v: k for k, v in new_ids.items()}
    out: dict[str, dict[str, str]] = {}
    for path, stable in old_ids.items():
        now = new_by_id.get(stable)
        if now is None or now == path:
            continue
        table, _, old = path.partition(".")
        new_table, _, new = now.partition(".")
        if new_table == table:
            out.setdefault(table, {})[old] = new
    return out


def suggest_field(
    native: dict[str, Any], lineage_: dict[str, str], view: str, field: str
) -> str | None:

    fields = impact.exposed(native).get(view)
    prefix = f"{view}_"
    if not fields or not field.startswith(prefix):
        return None
    ids = lineage.model_ids(native, lineage_)
    name = field[len(prefix) :]
    tries = [(name, "")] + [
        (name[: -len(g) - 1], f"_{g}") for g in CHART_TIME_GRAINS if name.endswith(f"_{g}")
    ]
    for base, suffix in tries:
        hits = [
            public
            for public, (_kind, type_, source) in fields.items()
            if public != base
            and ids.get(source) == f"{ids.get(source.split('.')[0], source.split('.')[0])}.{base}"
            and (not suffix or type_ == "time")
        ]
        if len(hits) == 1:
            return f"{view}_{hits[0]}{suffix}"
    return None
