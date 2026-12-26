from __future__ import annotations

from dataclasses import dataclass

from contracts.flow import FlowNode, TransformConfig, WriteConfig

DIALECTS: dict[str, str] = {
    "postgresql": "postgres",
    "kingbase": "postgres",
    "mysql": "mysql",
    "tidb": "mysql",
    "clickhouse": "clickhouse",
}


@dataclass(frozen=True)
class Chain:
    connection_id: str

    sql: str

    node_ids: list[str]

    target: tuple[str, str] | None = None


def transpile(sql: str, *, kind: str) -> str | None:

    target = DIALECTS.get(kind)
    if target is None:
        return None
    try:
        import sqlglot
        from sqlglot import exp
    except ImportError:  # pragma: no cover - 依赖缺失时退回内存路径
        return None
    try:
        tree = sqlglot.parse_one(sql, read="duckdb")
    except Exception:  # noqa: BLE001
        return None
    if tree is None or not isinstance(tree, exp.Query):
        return None
    if any(True for _ in tree.find_all(exp.Anonymous)):
        return None
    try:
        return tree.sql(dialect=target)
    except Exception:  # noqa: BLE001
        return None


def compile_chain(
    *,
    kind: str,
    source_sql: str,
    source_label: str,
    transforms: list[tuple[str, TransformConfig]],
) -> str | None:

    from modules.flow.transform_steps import compile_steps, quote

    sql = source_sql.strip().rstrip(";")
    label = source_label
    for _node_id, config in transforms:
        body = compile_steps(config.steps) if config.mode == "steps" else config.sql
        body = body.strip().rstrip(";")
        if not body:
            return None

        sql = f'WITH {quote(label)} AS ({sql}), "input" AS (SELECT * FROM {quote(label)}) {body}'
        label = "input"
    return transpile(sql, kind=kind)


def writes_to_same_source(write: FlowNode, connection_id: str) -> bool:

    config = WriteConfig.model_validate(write.config)
    return bool(config.connection_id) and config.connection_id == connection_id


__all__ = ["Chain", "DIALECTS", "compile_chain", "transpile", "writes_to_same_source"]
