from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from contracts.common import LocalizedText
from contracts.dataset_collection import DatasetCollectionDraft
from contracts.semantic_model import SemanticModelDraft

EN: dict[str, str] = json.loads((Path(__file__).parent / "en.json").read_text(encoding="utf-8"))


_DATE = re.compile(r"\d{4}(?:-\d{2})?")


def _en(zh: str) -> str | None:
    if zh in EN:
        return EN[zh]
    found = iter(_DATE.findall(zh))
    template = EN.get(_DATE.sub("{}", zh))
    return template and re.sub(r"\{\}", lambda _: next(found), template)


def text(**fields: Any) -> dict[str, LocalizedText]:

    out = {k: e for k, v in fields.items() if isinstance(v, str) and (e := _en(v))}
    return {"en": LocalizedText(**out)} if out else {}


def model(draft: SemanticModelDraft) -> SemanticModelDraft:
    views = {
        v["name"]: loc
        for v in draft.native.get("views", [])
        if (loc := text(title=v.get("title"), description=v.get("description")))
    }
    members = {
        f"{c['name']}.{m['name']}": loc
        for c in draft.native.get("cubes", [])
        for m in [*c.get("dimensions", []), *c.get("measures", [])]
        if (loc := text(label=m.get("title"), description=m.get("description")))
    }
    return draft.model_copy(
        update={
            "localizations": draft.localizations
            or text(name=draft.name, description=draft.description),
            "view_localizations": views | draft.view_localizations,
            "member_localizations": members | draft.member_localizations,
        }
    )


def dataset(draft: DatasetCollectionDraft) -> DatasetCollectionDraft:
    tables = [
        t.model_copy(
            update={
                "localizations": t.localizations or text(name=t.name, description=t.description)
            }
        )
        for t in draft.tables
    ]
    return draft.model_copy(
        update={
            "localizations": draft.localizations
            or text(name=draft.name, description=draft.description),
            "tables": tables,
        }
    )
