from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Literal

import yaml
from dulwich.object_store import BaseObjectStore

from modules.codebase import codecs, structmerge
from modules.codebase.codecs import MANIFEST_OF, parse_yaml
from modules.repository import engine
from modules.repository.textmerge import merge_text

STRUCTURED = frozenset({"chart", "dashboard", "dataset"})
PREVIEW = 400


@dataclass
class ConflictItem:
    key: str
    kind: str
    code: str
    name: str
    path: str
    label: str
    type: Literal["value", "file_deleted", "text"]
    mine: str | None
    latest: str | None


def manifest_name(
    store: BaseObjectStore, files: engine.Files, kind: str, directory: str, code: str
) -> str:

    if kind == "file":
        return code
    manifest = MANIFEST_OF[kind]  # type: ignore[index]
    blob = files.get(f"{directory}/{manifest}" if directory else manifest)
    if blob is None:
        return code
    try:
        return name_in(engine.get_blob(store, blob).decode(), code)
    except UnicodeDecodeError:
        return code


def name_in(manifest: str, code: str) -> str:

    try:
        data = parse_yaml(manifest)
    except yaml.YAMLError:
        return code
    return str(data.get("name") or code) if isinstance(data, dict) else code


def _show(value: object) -> str:
    text = json.dumps(value, ensure_ascii=False, default=str)
    return text if len(text) <= PREVIEW else text[: PREVIEW - 1] + "…"


class Merger:
    def __init__(
        self,
        store: BaseObjectStore,
        universe: Iterable[str],
        *,
        mine_is_ours: bool = True,
        choices: Mapping[str, str] | None = None,
        names: Mapping[str, engine.Files] | None = None,
    ) -> None:
        self.store = store
        self.mine_is_ours = mine_is_ours
        self.choices = choices or {}
        self.conflicts: list[ConflictItem] = []
        paths = list(universe)
        found, _issues = codecs.discover(paths)
        self._owners = sorted(
            ((r.directory + "/", r) for r in found if r.directory), key=lambda item: -len(item[0])
        )
        self._trees = list((names or {}).values())

    @classmethod
    def for_commits(
        cls,
        store: BaseObjectStore,
        ours: str,
        theirs: str,
        *,
        theirs_files: engine.Files | None = None,
        mine_is_ours: bool,
        choices: Mapping[str, str] | None = None,
    ) -> Merger:

        trees: dict[str, engine.Files] = {
            "ours": engine.files_at(store, ours),
            "theirs": engine.files_at(store, theirs) if theirs_files is None else theirs_files,
        }
        for index, base in enumerate(engine.merge_bases(store, ours, theirs)):
            trees[f"base{index}"] = engine.files_at(store, base)
        universe = {path for tree in trees.values() for path in tree}
        return cls(store, universe, mine_is_ours=mine_is_ours, choices=choices, names=trees)

    def _owner(self, path: str) -> codecs.Resource | None:
        return next((r for prefix, r in self._owners if path.startswith(prefix)), None)

    def _name(self, resource: codecs.Resource) -> str:
        for tree in self._trees:
            if resource.file(MANIFEST_OF[resource.kind]) in tree:
                return manifest_name(
                    self.store, tree, resource.kind, resource.directory, resource.code
                )
        return resource.code

    def _item(self, path: str, **fields: object) -> ConflictItem:
        owner = self._owner(path)
        kind, code, name = (
            ("file", path, path) if owner is None else (owner.kind, owner.code, self._name(owner))
        )
        return ConflictItem(kind=kind, code=code, name=name, path=path, **fields)  # type: ignore[arg-type]

    def _text(self, blob: str | None) -> str | None:
        return None if blob is None else engine.get_blob(self.store, blob).decode(errors="replace")

    def __call__(
        self, path: str, base: str | None, ours: str | None, theirs: str | None
    ) -> tuple[str | None, bool] | None:
        mine, latest = (ours, theirs) if self.mine_is_ours else (theirs, ours)
        file_key = f"{path}::"
        if ours is None or theirs is None:
            return self._file_level(path, file_key, mine, latest, "file_deleted")
        owner = self._owner(path)
        if base is not None and owner and owner.kind in STRUCTURED and path.endswith(".yaml"):
            merged = self._structured(path, base, mine, latest)
            if merged is not None:
                return merged

        text, conflict = merge_text(
            self._text(base) or "",
            self._text(ours) or "",
            self._text(theirs) or "",
            ours_label="ours",
            theirs_label="theirs",
        )
        if not conflict:
            return engine.put_blob(self.store, text.encode()), False
        choice = self.choices.get(file_key)
        if choice in ("mine", "latest"):
            return (mine if choice == "mine" else latest), False
        self.conflicts.append(
            self._item(
                path,
                key=file_key,
                label="",
                type="text",
                mine=(self._text(mine) or "")[:PREVIEW],
                latest=(self._text(latest) or "")[:PREVIEW],
            )
        )
        return engine.put_blob(self.store, text.encode()), True

    def _file_level(
        self,
        path: str,
        key: str,
        mine: str | None,
        latest: str | None,
        kind: Literal["file_deleted", "text"],
    ) -> tuple[str | None, bool]:
        choice = self.choices.get(key)
        if choice in ("mine", "latest"):
            return (mine if choice == "mine" else latest), False
        self.conflicts.append(
            self._item(
                path,
                key=key,
                label="",
                type=kind,
                mine=None if mine is None else (self._text(mine) or "")[:PREVIEW],
                latest=None if latest is None else (self._text(latest) or "")[:PREVIEW],
            )
        )
        return (mine or latest), True

    def _structured(
        self, path: str, base: str, mine: str | None, latest: str | None
    ) -> tuple[str | None, bool] | None:
        texts = [self._text(base), self._text(mine), self._text(latest)]
        try:
            values = [parse_yaml(text or "") for text in texts]
        except yaml.YAMLError:
            return None
        if not all(isinstance(v, dict) for v in values):
            return None
        prefix = f"{path}::"
        picked = {
            key[len(prefix) :]: choice
            for key, choice in self.choices.items()
            if key.startswith(prefix) and choice in ("mine", "latest")
        }
        merged, conflicts = structmerge.merge(values[0], values[1], values[2], picked)  # type: ignore[arg-type]

        out = codecs.dump_yaml(merged, existing=texts[1])
        for c in conflicts:
            self.conflicts.append(
                self._item(
                    path,
                    key=f"{prefix}{c.key}",
                    label=c.label,
                    type="value",
                    mine=None if c.mine_missing else _show(c.mine),
                    latest=None if c.latest_missing else _show(c.latest),
                )
            )
        return engine.put_blob(self.store, out.encode()), bool(conflicts)
