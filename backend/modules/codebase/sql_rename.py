from __future__ import annotations

import re
from typing import Any

from sqlglot.errors import TokenError
from sqlglot.tokens import Token, Tokenizer, TokenType

_BARE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_NAMES = (TokenType.VAR, TokenType.IDENTIFIER)


class SqlRenameError(ValueError):
    pass


def _quoted(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _cube_of_brace(tokens: list[Token], close: int) -> str | None:

    if close >= 2 and tokens[close - 2].token_type == TokenType.L_BRACE:
        inner = tokens[close - 1]
        if inner.token_type in (*_NAMES, TokenType.CUBE):
            return inner.text
    return None


def rename_columns(sql: str, cube: str, renames: dict[str, dict[str, str]]) -> str:

    if not any(old in sql for names in renames.values() for old in names):
        return sql
    try:
        tokens = Tokenizer().tokenize(sql)
    except TokenError as error:
        raise SqlRenameError(f"分不了词：{error}") from None
    edits: list[tuple[int, int, str]] = []
    depth = 0
    for i, token in enumerate(tokens):
        kind = token.token_type
        if kind == TokenType.L_BRACE:
            depth += 1
            continue
        if kind == TokenType.R_BRACE:
            depth -= 1
            continue
        if depth > 0 or kind not in _NAMES:
            continue
        prev = tokens[i - 1] if i > 0 else None
        nxt = tokens[i + 1] if i + 1 < len(tokens) else None
        if nxt is not None and nxt.token_type in (TokenType.DOT, TokenType.L_PAREN):
            continue
        if prev is not None and prev.token_type == TokenType.ALIAS:
            continue
        owner: str | None = cube
        if prev is not None and prev.token_type == TokenType.DOT:
            qualifier = tokens[i - 2] if i >= 2 else None
            if qualifier is None or qualifier.token_type != TokenType.R_BRACE:
                continue
            named = _cube_of_brace(tokens, i - 2)
            owner = cube if named == "CUBE" else named
        new = renames.get(owner or "", {}).get(token.text)
        if new is None:
            continue
        if kind == TokenType.IDENTIFIER:
            replacement = _quoted(new)
        else:
            replacement = new if _BARE.match(new) else _quoted(new)
        edits.append((token.start, token.end + 1, replacement))
    for start, end, text in sorted(edits, reverse=True):
        sql = sql[:start] + text + sql[end:]
    return sql


def rename_in_cube(cube: dict[str, Any], renames: dict[str, dict[str, str]]) -> dict[str, Any]:

    name = str(cube.get("name") or "")

    def walk(value: Any, key: str = "") -> Any:
        if isinstance(value, dict):
            return {k: walk(v, k) for k, v in value.items()}
        if isinstance(value, list):
            return [walk(v, key) for v in value]
        if key == "sql" and isinstance(value, str):
            return rename_columns(value, name, renames)
        return value

    return walk(cube)  # type: ignore[no-any-return]
