from __future__ import annotations

import re
import threading
import unicodedata

import duckdb
import sqlglot
from sqlalchemy.dialects.mssql.base import RESERVED_WORDS as _TSQL_RESERVED
from sqlglot import Dialect, exp
from sqlglot.dialects.doris import Doris
from sqlglot.dialects.starrocks import StarRocks
from sqlglot.errors import SqlglotError
from sqlglot.optimizer.normalize_identifiers import normalize_identifiers
from sqlglot.optimizer.scope import traverse_scope
from sqlglot.tokens import Token, TokenType

from contracts.errors import ErrorCode, InvalidRequestError

_MISCLASSIFIED_PREFIXES = ("pragma", "call", "export", "import")


def _statement_type(statement: object) -> str:

    raw = getattr(statement, "type", None)
    return str(raw).rsplit(".", 1)[-1].lower()


_REMOTE: dict[str, tuple[str, str]] = {
    "postgresql": ("postgres", "PostgreSQL"),
    "kingbase": ("postgres", "KingBase（PostgreSQL）"),
    "mysql": ("mysql", "MySQL"),
    "tidb": ("mysql", "TiDB（MySQL）"),
    "doris": ("doris", "Doris"),
    "starrocks": ("starrocks", "StarRocks"),
    "clickhouse": ("clickhouse", "ClickHouse"),
    "hive": ("hive", "Hive"),
    "spark": ("spark", "Spark SQL"),
    "impala": ("hive", "Impala（Hive）"),
    "oracle": ("oracle", "Oracle"),
    "sqlserver": ("tsql", "SQL Server"),
}
_MYSQL_FAMILY = frozenset({"mysql", "tidb", "doris", "starrocks"})
_MYSQL_LEXICAL = frozenset({"mysql", "tidb"})


class _DorisReadDialect(Doris):
    class Tokenizer(Doris.Tokenizer):
        COMMENTS = ["--", ("/*", "*/")]
        NESTED_COMMENTS = True


class _StarRocksReadDialect(StarRocks):
    class Tokenizer(StarRocks.Tokenizer):
        COMMENTS = ["--", ("/*", "*/")]


_READ_DIALECTS: dict[str, Dialect] = {
    "doris": _DorisReadDialect(),
    "starrocks": _StarRocksReadDialect(),
}


_WRITES: tuple[type[exp.Expression], ...] = (
    exp.Insert,
    exp.Update,
    exp.Delete,
    exp.Merge,
    exp.Create,
    exp.Drop,
    exp.Alter,
    exp.Copy,
    exp.Into,
    exp.Lock,
    exp.Command,
)

_IMPALA_HINT = re.compile(r"\[\s*(?:no)?(?:shuffle|broadcast|clustered)\s*\]", re.I)


def _line_comment_end(text: str, index: int) -> int:

    for offset in range(index, len(text)):
        if text[offset] in ("\n", "\r"):
            return offset
    return len(text)


def _parser_text(text: str, kind: str, positions: list[int] | None = None) -> str:

    pieces: list[str] = []
    index = 0
    previous = ""
    mysql = kind in _MYSQL_LEXICAL
    nested_comments = kind in {"impala", "doris"}

    def append(piece: str, start: int) -> None:
        pieces.append(piece)
        if positions is not None:
            positions.extend(start + offset for offset in range(len(piece)))

    while index < len(text):
        start = index
        char = text[index]
        if char in {"'", '"', "`"}:
            index += 1
            while index < len(text):
                if text[index] == "\\" and char != "`":
                    index += 2
                elif text[index] == char:
                    index += 1
                    if index < len(text) and text[index] == char:
                        index += 1
                    else:
                        break
                else:
                    index += 1
            append(text[start:index], start)
            previous = ""
            continue
        if text.startswith("/*", index):
            index += 2
            depth = 1
            while index < len(text) and depth:
                if nested_comments and text.startswith("/*", index):
                    depth += 1
                    index += 2
                elif text.startswith("*/", index):
                    depth -= 1
                    index += 2
                else:
                    index += 1
            append(text[start:index], start)
            continue
        if text.startswith("--", index):
            following = text[index + 2 : index + 3]
            if mysql and following and not following.isspace():
                append("- -", start)
                index += 2
                previous = ""
                continue
            index = _line_comment_end(text, index)
            append(text[start:index], start)
            continue
        if mysql and char == "#":
            index = _line_comment_end(text, index)
            append(text[start:index], start)
            continue
        if kind == "impala" and previous == "join":
            hint = _IMPALA_HINT.match(text, index)
            if hint:
                append(" ", start)
                index = hint.end()
                previous = ""
                continue
        if char.isalpha() or char == "_":
            index += 1
            while index < len(text) and (text[index].isalnum() or text[index] in {"_", "$"}):
                index += 1
            previous = text[start:index].lower()
            append(text[start:index], start)
            continue
        append(char, start)
        index += 1
        if not char.isspace():
            previous = ""
    return "".join(pieces)


_ODD_BREAK = re.compile(r"\r(?!\n)|[\x0b\x0c\x85\u2028\u2029]")


def _reject_odd_breaks(text: str, kind: str) -> None:

    stray = _ODD_BREAK.search(text)
    if stray is None:
        return
    hint = "改用 NCHAR(编号) 拼接" if kind == "sqlserver" else "改用 CHR/CHAR 拼接"
    raise InvalidRequestError(
        f"SQL 里有一个特殊的换行字符（U+{ord(stray.group()):04X}），请换成普通换行；"
        f"如果它是文字内容的一部分，请{hint}。",
        code=ErrorCode.INVALID_QUERY,
    )


_TSQL_BARE = frozenset(
    {
        "user",
        "identity",
        "identitycol",
        "rowguidcol",
        "holdlock",
        "disk",
        "precision",
        "securityaudit",
    }
)


def _tsql_name_char(c: str) -> bool:

    return (c.isascii() and c.isprintable()) or c.isalnum() or unicodedata.category(c)[0] == "M"


def _reject_tsql_money_dot(tokens: list[Token], index: int) -> None:

    token = tokens[index]
    if token.text.strip("$0123456789"):
        return
    cursor = index + 1
    if token.text == "$":
        if cursor < len(tokens) and tokens[cursor].token_type in (TokenType.PLUS, TokenType.DASH):
            cursor += 1
        if cursor < len(tokens) and tokens[cursor].token_type == TokenType.NUMBER:
            if tokens[cursor].text.endswith("."):
                raise InvalidRequestError(
                    f"金额 {token.text}{tokens[cursor].text} 后面要写小数，"
                    "例如 $1.5；不要小数就去掉这个点。",
                    code=ErrorCode.INVALID_QUERY,
                )
            cursor += 1
    if cursor < len(tokens) and tokens[cursor].token_type == TokenType.DOT:
        next_token = tokens[cursor + 1] if cursor + 1 < len(tokens) else None
        if next_token is None or next_token.token_type != TokenType.NUMBER:
            raise InvalidRequestError(
                f"金额 {token.text}. 后面要写小数，例如 $1.5；不要小数就去掉这个点。",
                code=ErrorCode.INVALID_QUERY,
            )


def _reject_hidden_tsql(text: str, root: exp.Query) -> None:

    words: list[str] = []
    tokens = Dialect.get_or_raise("tsql").tokenize(text)
    for index, token in enumerate(tokens):
        if token.token_type in (TokenType.STRING, TokenType.NATIONAL_STRING) or text[
            token.start
        ] in ('"', "["):
            continue
        odd = next((c for c in token.text if not _tsql_name_char(c)), None)
        if odd is not None:
            shown = "".join(c if _tsql_name_char(c) else "□" for c in token.text[:40])
            raise InvalidRequestError(
                f"「{shown}」里有不能直接写的字符（□ 处，U+{ord(odd):04X}，"
                "多半是全角标点、货币符号或看不见的字符）。请删掉它或换成半角；"
                "如果它是列名、表名或别名的一部分，请给整个名字加方括号。",
                code=ErrorCode.INVALID_QUERY,
            )
        if token.token_type == TokenType.IDENTIFIER:
            raise InvalidRequestError(
                f"「{token.text[:40]}」不是完整的十六进制数，请改对；"
                "如果它是列名、表名或别名，请加方括号。",
                code=ErrorCode.INVALID_QUERY,
            )

        if token.token_type == TokenType.NUMBER and token.text[-1:] in ("e", "E"):
            raise InvalidRequestError(
                f"「{token.text[:40]}」不是完整的数，指数后面要写数字，例如 1E5。",
                code=ErrorCode.INVALID_QUERY,
            )
        if token.text.startswith("$"):
            _reject_tsql_money_dot(tokens, index)
            words.append(token.text.lstrip("$0123456789"))
    for name in root.find_all(exp.Identifier):
        args = name.args

        if not (args.get("quoted") or args.get("temporary") or args.get("global_")):
            words.append(name.name.split(" ")[0])

    for call in root.find_all(exp.Anonymous):
        if not isinstance(call.this, str):
            continue
        first = call.this.split(" ")[0]
        if isinstance(call.parent, exp.Dot) or first.lower() in {"exec", "execute"}:
            words.append(first)
    for word in words:
        if word.lower() in _TSQL_RESERVED and word.lower() not in _TSQL_BARE:
            raise InvalidRequestError(
                f"这里不能直接写 {word}：它是 SQL Server 的保留字，会被当成另一条语句的开头。"
                f"如果它是列名、表名或别名，请加方括号，写成 [{word}]；"
                "如果是另一条语句，请去掉，这里一次只能执行一条查询。",
                code=ErrorCode.INVALID_QUERY,
            )


def parse_single_select(sql: str, kind: str = "duckdb") -> exp.Query:

    text = sql.strip()
    _reject_odd_breaks(text, kind)
    if kind not in _REMOTE:
        assert_single_select(sql, kind)
    dialect, label = _REMOTE.get(kind, ("duckdb", "DuckDB"))
    if kind in _MYSQL_FAMILY and "/*!" in text:
        raise InvalidRequestError(
            "不支持 MySQL 的可执行注释 /*! … */，请去掉后再执行", code=ErrorCode.INVALID_QUERY
        )
    if kind in _MYSQL_LEXICAL or kind == "impala":
        text = _parser_text(text, kind)
    try:
        statements = [
            s for s in sqlglot.parse(text, read=_READ_DIALECTS.get(kind, dialect)) if s is not None
        ]
    except SqlglotError as exc:
        raise InvalidRequestError(
            f"SQL 解析失败（按 {label} 语法）：{str(exc).splitlines()[0][:300]}",
            code=ErrorCode.INVALID_QUERY,
        ) from exc
    if not statements:
        raise InvalidRequestError("SQL 不能为空", code=ErrorCode.INVALID_QUERY)
    if len(statements) != 1:
        raise InvalidRequestError(
            f"一次只能执行一条语句，这里解析出 {len(statements)} 条。分号后面的内容请单独执行。",
            code=ErrorCode.INVALID_QUERY,
        )
    root = statements[0]
    if not isinstance(root, exp.Query):
        raise InvalidRequestError(
            f"只允许 SELECT 查询，这条是 {root.key.upper()}。"
            "控制台是只读的，改数据请走数据源配置与同步。",
            code=ErrorCode.INVALID_QUERY,
        )
    found = next(root.find_all(*_WRITES), None)
    if found is not None:
        raise InvalidRequestError(
            f"只允许只读查询，这条里有 {found.key.upper()}。",
            code=ErrorCode.INVALID_QUERY,
        )
    if kind == "sqlserver":
        _reject_hidden_tsql(text, root)
    return normalize_identifiers(root, dialect=dialect)


def qualify_select(sql: str, kind: str, schema: str) -> str:

    if not schema:
        return sql
    if len(schema) > 128 or re.search(r"[\x00-\x1f\x7f]", schema):
        raise InvalidRequestError("数据库名称不合法", code=ErrorCode.INVALID_QUERY)
    tree = parse_single_select(sql, kind)
    text = sql.strip()
    leading = len(sql) - len(sql.lstrip())
    positions: list[int] = []
    if kind in _MYSQL_LEXICAL or kind == "impala":
        _parser_text(text, kind, positions)
    else:
        positions = list(range(len(text)))
    starts: set[int] = set()
    for scope in traverse_scope(tree):
        for _, target in scope.selected_sources.values():
            if (
                isinstance(target, exp.Table)
                and isinstance(target.this, exp.Identifier)
                and not target.db
                and not target.catalog
            ):
                start = target.this.meta.get("start")
                if not isinstance(start, int) or not 0 <= start < len(positions):
                    raise InvalidRequestError(
                        "无法确认表引用位置，请显式使用库.表", code=ErrorCode.INVALID_QUERY
                    )
                starts.add(leading + positions[start])
    dialect = _READ_DIALECTS.get(kind, _REMOTE.get(kind, ("duckdb", "DuckDB"))[0])
    prefix = exp.Identifier(this=schema, quoted=True).sql(dialect=dialect) + "."
    for start in sorted(starts, reverse=True):
        sql = sql[:start] + prefix + sql[start:]
    return sql


def count_select(sql: str, kind: str) -> str:

    tree = parse_single_select(sql, kind)
    ctes = tree.args.get("with_")
    tree.set("with_", None)
    tree.set("order", None)

    counted = exp.select(exp.Count(this=exp.Star())).from_(tree.subquery("shuzi_count"))
    if ctes is not None:
        counted.set("with_", ctes)
    return counted.sql(dialect=_READ_DIALECTS.get(kind, _REMOTE.get(kind, ("duckdb", ""))[0]))


_PARSERS = threading.local()


def _parser() -> duckdb.DuckDBPyConnection:

    connection = getattr(_PARSERS, "connection", None)
    if connection is None:
        connection = _PARSERS.connection = duckdb.connect()
    return connection


def assert_single_select(sql: str, kind: str = "duckdb") -> None:

    text = sql.strip()
    if not text:
        raise InvalidRequestError("SQL 不能为空", code=ErrorCode.INVALID_QUERY)
    _reject_odd_breaks(text, kind)
    if kind in _REMOTE:
        parse_single_select(text, kind)
        return

    try:
        statements = _parser().extract_statements(text)
    except Exception as exc:
        raise InvalidRequestError(
            f"SQL 解析失败：{str(exc).splitlines()[0]}", code=ErrorCode.INVALID_QUERY
        ) from exc

    if len(statements) != 1:
        raise InvalidRequestError(
            f"一次只能执行一条语句，这里解析出 {len(statements)} 条。分号后面的内容请单独执行。",
            code=ErrorCode.INVALID_QUERY,
        )

    kind = _statement_type(statements[0])
    if kind != "select":
        raise InvalidRequestError(
            f"只允许 SELECT 查询，这条是 {kind.upper()}。"
            "控制台是只读的，改数据请走数据源配置与同步。",
            code=ErrorCode.INVALID_QUERY,
        )

    lowered = text.lstrip("( \t\r\n").lower()
    for prefix in _MISCLASSIFIED_PREFIXES:
        if lowered.startswith(prefix):
            raise InvalidRequestError(
                f"只允许 SELECT 查询，不支持 {prefix.upper()}。",
                code=ErrorCode.INVALID_QUERY,
            )


__all__ = ["assert_single_select", "count_select", "parse_single_select", "qualify_select"]
