from __future__ import annotations

import json
import re
from collections.abc import Iterator, Sequence
from typing import Any

from jsonpath_ng import parse as parse_jsonpath

from contracts.errors import ErrorCode, InvalidRequestError
from contracts.flow import ShapeEntry
from modules.data_platform.variables import PREFIX as VAR_PREFIX
from modules.flow.frames import Frame

_REF = re.compile(r"\{\{\s*([^}]+?)\s*\}\}")


VALUE = "value"
ROWS = "rows"
COUNT = "count"

LABEL = "label"

FRAME = "frame"


DEFAULT_MAX_ROWS = 1_000_000


class LazyRows(Sequence[dict[str, Any]]):
    def __init__(self, frame: Frame, *, limit: int, label: str) -> None:
        self.frame = frame
        self.total = frame.rows
        self._limit = limit
        self._label = label
        self._rows: list[dict[str, Any]] | None = None

    def rows(self) -> list[dict[str, Any]]:
        if self._rows is None:
            self._rows = self.frame.materialize(limit=self._limit, label=self._label)
        return self._rows

    def __len__(self) -> int:
        return self.total

    def __getitem__(self, index: Any) -> Any:
        return self.rows()[index]

    def __iter__(self) -> Iterator[dict[str, Any]]:
        return iter(self.rows())

    def __str__(self) -> str:
        return json.dumps(self.rows(), ensure_ascii=False)


class VariablePool:
    def __init__(
        self,
        secrets: dict[str, str] | None = None,
        variables: dict[str, str] | None = None,
        secret_hosts: dict[str, list[str]] | None = None,
    ) -> None:

        self._store: dict[str, dict[str, Any]] = {}

        self._secrets = dict(secrets or {})

        self._variables = dict(variables or {})

        self._secret_hosts = dict(secret_hosts or {})

        self._shapes: dict[str, list[dict[str, Any]]] = {}

        self.max_rows = DEFAULT_MAX_ROWS

    @property
    def secret_values(self) -> list[str]:

        return list(self._secrets.values())

    @property
    def secret_bindings(self) -> list[tuple[str, str, list[str]]]:

        return [
            (name, self._secrets[name], hosts)
            for name, hosts in self._secret_hosts.items()
            if hosts and self._secrets.get(name)
        ]

    def publish(
        self,
        node_id: str,
        *,
        label: str = "",
        value: Any = None,
        rows: list[dict[str, Any]] | None = None,
        shape: list[ShapeEntry] | None = None,
        frame: Frame | None = None,
    ) -> None:

        if shape:
            self._shapes[node_id] = [item.model_dump(mode="json") for item in shape]
        if frame is not None:
            lazy = LazyRows(frame, limit=self.max_rows, label=label or node_id)
            self._store[node_id] = {
                VALUE: lazy if value is None else value,
                ROWS: None,
                COUNT: frame.rows,
                LABEL: label or node_id,
                FRAME: frame,
            }
            return
        materialized = rows or []
        self._store[node_id] = {
            VALUE: value,
            ROWS: materialized,
            COUNT: len(materialized),
            LABEL: label or node_id,
        }

    def shape_of(self, node_id: str) -> list[dict[str, Any]]:

        return self._shapes.get(node_id, [])

    def rows_of(self, node_id: str) -> list[dict[str, Any]]:
        bucket = self._store.get(node_id)
        if bucket is None:
            raise InvalidRequestError(
                f"节点 {node_id} 还没有产出，不能作为输入", code=ErrorCode.INVALID_CONFIG
            )
        if bucket[ROWS] is None:
            frame: Frame = bucket[FRAME]
            bucket[ROWS] = frame.materialize(limit=self.max_rows, label=bucket[LABEL])
        rows: list[dict[str, Any]] = bucket[ROWS]
        return rows

    def frame_of(self, node_id: str) -> Frame | None:

        bucket = self._store.get(node_id)
        return bucket.get(FRAME) if bucket else None

    def count_of(self, node_id: str) -> int:
        bucket = self._store.get(node_id)
        return int(bucket[COUNT]) if bucket else 0

    def has(self, node_id: str) -> bool:

        return node_id in self._store

    def known(self) -> list[str]:

        return list(self._store)

    def label_of(self, node_id: str) -> str:
        bucket = self._store.get(node_id)
        return bucket[LABEL] if bucket else node_id

    def known_labels(self) -> list[str]:
        return [bucket[LABEL] for bucket in self._store.values()]

    def _ids_named(self, label: str) -> list[str]:
        return [nid for nid, bucket in self._store.items() if bucket[LABEL] == label]

    def resolve_selector(self, selector: list[str]) -> Any:

        if not selector:
            raise InvalidRequestError("空的变量引用", code=ErrorCode.INVALID_CONFIG)

        name, *path = selector

        if name == VAR_PREFIX:
            if len(path) != 1:
                raise InvalidRequestError(
                    "变量引用只能写成 {{var.名字}}", code=ErrorCode.INVALID_CONFIG
                )
            if path[0] not in self._variables:
                raise InvalidRequestError(
                    f"变量「{path[0]}」没有开启。在编辑器左侧的「变量」里开启它。",
                    code=ErrorCode.INVALID_CONFIG,
                )
            return self._variables[path[0]]

        if name == "secret":
            if len(path) != 1:
                raise InvalidRequestError(
                    "凭证引用只能写成 {{secret.名字}}", code=ErrorCode.INVALID_CONFIG
                )
            if path[0] not in self._secrets:
                raise InvalidRequestError(
                    f"没有名为「{path[0]}」的凭证。去「平台 → 凭证」里建一个。",
                    code=ErrorCode.INVALID_CONFIG,
                )
            return self._secrets[path[0]]

        matched = self._ids_named(name)
        if len(matched) > 1:
            raise InvalidRequestError(
                f"「{name}」同时指向 {len(matched)} 个节点（{'、'.join(matched)}），"
                f"不知道该取哪个。把其中一个改个名字，或者用它的编码引用。",
                code=ErrorCode.INVALID_CONFIG,
            )

        key = matched[0] if matched else name
        bucket = self._store.get(key)
        if bucket is None:
            raise InvalidRequestError(
                f"引用了不存在或还没执行的节点「{name}」。"
                f"当前可用：{', '.join(self.known_labels()) or '（还没有上游节点）'}",
                code=ErrorCode.INVALID_CONFIG,
            )

        if not path:
            return bucket[VALUE]

        if path[0] == ROWS and bucket.get(FRAME) is not None:
            rows = self.rows_of(key)
            if len(path) == 1:
                return rows
            found_rows = parse_jsonpath("$." + ".".join(path[1:])).find(rows)
            if found_rows:
                return found_rows[0].value

        expr = parse_jsonpath("$." + ".".join(path))

        for target in (bucket, bucket[VALUE]):
            if not isinstance(target, (dict, list)):
                continue
            found = expr.find(target)
            if found:
                return found[0].value

        raise InvalidRequestError(
            f"「{name}」的产出里没有 {'.'.join(path)}——上游可能没取到东西",
            code=ErrorCode.INVALID_CONFIG,
        )

    def copy(self) -> VariablePool:

        clone = VariablePool(self._secrets, self._variables)
        clone._store = dict(self._store)
        clone._shapes = dict(self._shapes)
        clone.max_rows = self.max_rows
        return clone

    def with_values(
        self,
        secrets: dict[str, str],
        variables: dict[str, str],
        secret_hosts: dict[str, list[str]] | None = None,
    ) -> VariablePool:

        clone = self.copy()
        clone._secrets = dict(secrets)
        clone._variables = dict(variables)
        clone._secret_hosts = dict(secret_hosts or {})
        return clone

    def snapshot(self) -> dict[str, dict[str, Any]]:

        return {label: dict(bucket) for label, bucket in self._store.items()}

    @classmethod
    def restore(cls, snapshot: dict[str, dict[str, Any]]) -> VariablePool:
        pool = cls()
        for node_id, bucket in snapshot.items():
            pool.publish(
                node_id,
                label=bucket.get(LABEL) or node_id,
                value=bucket.get(VALUE),
                rows=bucket.get(ROWS) or [],
            )
        return pool

    def jinja_context(self) -> dict[str, Any]:

        names = [bucket[LABEL] for bucket in self._store.values()]
        return {
            bucket[LABEL]: bucket[VALUE]
            for bucket in self._store.values()
            if names.count(bucket[LABEL]) == 1
        }

    def child_with_item(self, item: dict[str, Any]) -> VariablePool:

        scoped = VariablePool(self._secrets, self._variables)
        scoped._store = dict(self._store)
        scoped.max_rows = self.max_rows
        scoped._store["item"] = {VALUE: item, ROWS: [item], COUNT: 1, LABEL: "item"}
        return scoped

    def render(self, text: str) -> str:

        def replace(match: re.Match[str]) -> str:
            selector = [part.strip() for part in match.group(1).split(".") if part.strip()]
            value = self.resolve_selector(selector)
            if isinstance(value, (dict, list)):
                return json.dumps(value, ensure_ascii=False)
            return str(value)

        return _REF.sub(replace, text)

    def render_map(self, mapping: dict[str, str]) -> dict[str, str]:
        return {key: self.render(value) for key, value in mapping.items()}

    def referenced_labels(self, text: str) -> set[str]:

        return {match.group(1).split(".")[0].strip() for match in _REF.finditer(text)}


__all__ = ["COUNT", "FRAME", "LABEL", "ROWS", "VALUE", "LazyRows", "VariablePool"]
