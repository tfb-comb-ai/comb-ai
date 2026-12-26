from __future__ import annotations

import json
import os
import shutil
import subprocess
from collections.abc import Iterator
from pathlib import Path
from typing import Any, cast

import pytest
from sqlalchemy import Connection

CUBE_JS = Path(__file__).resolve().parents[2] / "cube" / "cube.js"

ORIGINAL = "IS NOT DISTINCT FROM"
FAKE_POSTGRES_QUERY = """
class PostgresQuery {
  sqlTemplates() {
    return { operators: { is_not_distinct_from: "IS NOT DISTINCT FROM" }, expressions: { other: "x" } };
  }
}
module.exports = { PostgresQuery };
"""


def _templates_after_loading_cube_js(tmp_path: Path, *, load_twice: bool = False) -> dict:
    adapter = tmp_path / "node_modules/@cubejs-backend/schema-compiler/dist/src/adapter"
    adapter.mkdir(parents=True)
    (adapter / "PostgresQuery.js").write_text(FAKE_POSTGRES_QUERY)
    load = f"require({json.dumps(str(CUBE_JS))});"
    script = (
        load
        + (
            f"delete require.cache[require.resolve({json.dumps(str(CUBE_JS))})];" + load
            if load_twice
            else ""
        )
        + "const { PostgresQuery } = require(require.resolve("
        "'@cubejs-backend/schema-compiler/dist/src/adapter/PostgresQuery', {paths: [process.cwd()]}));"
        "process.stdout.write(JSON.stringify(new PostgresQuery().sqlTemplates()));"
    )
    env = {
        "PATH": os.environ.get("PATH", ""),
        "CUBEJS_API_SECRET": "hashable-join-secret-at-least-32-bytes-long",
        "SHUZI_MODEL_API_URL": "http://127.0.0.1:9",
    }
    out = subprocess.run(
        ["node", "-e", script],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    return cast(dict[str, Any], json.loads(out.stdout))


needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")


@needs_node
def test_加载_cube_js_后多阶段合并键换成可哈希写法(tmp_path: Path) -> None:
    templates = _templates_after_loading_cube_js(tmp_path)
    assert "is_not_distinct_from" not in templates["operators"]
    expression = templates["expressions"]["is_not_distinct_from"]
    assert (
        "COALESCE(CAST({{ left }} AS TEXT), '') = COALESCE(CAST({{ right }} AS TEXT), '')"
        in expression
    )
    assert "{{ left }} IS NOT DISTINCT FROM {{ right }}" in expression
    assert templates["expressions"]["other"] == "x"


@needs_node
def test_cube_js_重新加载不会包两层(tmp_path: Path) -> None:
    templates = _templates_after_loading_cube_js(tmp_path, load_twice=True)
    assert templates["expressions"]["is_not_distinct_from"].count("COALESCE(CAST({{ left }}") == 1


def _expression(left: str, right: str) -> str:

    return (
        f"(COALESCE(CAST({left} AS TEXT), '') = COALESCE(CAST({right} AS TEXT), '')"
        f" AND {left} IS NOT DISTINCT FROM {right})"
    )


@pytest.fixture
def pg() -> Iterator[Connection]:
    from sqlalchemy import create_engine

    url = os.environ.get("DATABASE_URL")
    if not url:
        pytest.skip("需要 PostgreSQL")
    engine = create_engine(url)
    with engine.connect() as connection:
        yield connection
    engine.dispose()


VALUES = {
    "text": ["'a'", "''", "'A'", "'a '", "NULL::text"],
    "numeric(38,6)": [
        "1.5::numeric(38,6)",
        "1.500000::numeric(38,6)",
        "0::numeric(38,6)",
        "-2::numeric(38,6)",
        "NULL::numeric(38,6)",
    ],
    "date": ["DATE '2026-10-01'", "DATE '2026-10-02'", "NULL::date"],
    "timestamptz": [
        "timestamptz '2026-10-01 00:00:00+08'",
        "timestamptz '2026-09-30 16:00:00+00'",
        "NULL::timestamptz",
    ],
    "integer": ["1", "0", "-1", "NULL::integer"],
    "boolean": ["true", "false", "NULL::boolean"],
}


@pytest.mark.integration
@pytest.mark.parametrize("kind", list(VALUES))
def test_新写法和_IS_NOT_DISTINCT_FROM_判断结果一样(pg: Connection, kind: str) -> None:
    from sqlalchemy import text

    values = VALUES[kind]
    differences = []
    for left in values:
        for right in values:
            want, got = pg.execute(
                text(
                    f"SELECT ({left}) {ORIGINAL} ({right}), {_expression(f'({left})', f'({right})')}"
                )
            ).one()
            if want is not got:
                differences.append((left, right, want, got))
    assert differences == []


@pytest.mark.integration
def test_新写法能走哈希或归并连接_原写法只能嵌套循环(pg: Connection) -> None:
    from sqlalchemy import text

    keys = "SELECT g::text AS k, 1 AS hit FROM generate_series(1, 2000) g UNION ALL SELECT NULL, 1"
    sql = f"WITH a AS MATERIALIZED ({keys}), b AS MATERIALIZED ({keys}) SELECT count(b.hit) FROM a LEFT JOIN b ON {{on}}"

    def plan(on: str) -> str:
        return "\n".join(
            row[0] for row in pg.execute(text("EXPLAIN (COSTS OFF) " + sql.format(on=on)))
        )

    assert "Nested Loop" in plan(f"a.k {ORIGINAL} b.k")
    fixed = plan(_expression("a.k", "b.k"))

    assert "Nested Loop" not in fixed and ("Hash" in fixed or "Merge" in fixed)

    assert pg.execute(text(sql.format(on=_expression("a.k", "b.k")))).scalar() == 2001
    assert pg.execute(text(sql.format(on=f"a.k {ORIGINAL} b.k"))).scalar() == 2001
