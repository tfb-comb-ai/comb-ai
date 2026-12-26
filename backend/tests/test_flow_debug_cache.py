from __future__ import annotations

from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from core.settings import get_settings

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT 1 FROM flow_debug_cache LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as s:
        yield s
        s.rollback()


def test_debug_cache_does_not_store_the_rows_twice(session) -> None:

    from db.models import FlowDebugCache
    from modules.flow import debug as debug_cache
    from modules.flow.variables import VariablePool

    rows = [{"a": "1"}, {"a": "2"}]
    pool = VariablePool()
    pool.publish("n1", label="取数", value=rows, rows=rows)

    debug_cache.save(session, "wf", "tester", pool)
    session.flush()
    record = session.get(FlowDebugCache, ("wf", "tester", "n1"))
    assert record.value is None, "value 就是 rows 时不该再存一份"
    assert record.value_is_rows is True
    assert record.rows == rows

    back, _ = debug_cache.load(session, "wf", "tester")
    assert back.rows_of("n1") == rows
    assert back.snapshot()["n1"]["value"] == rows


def test_a_scalar_value_is_still_stored(session) -> None:

    from db.models import FlowDebugCache
    from modules.flow import debug as debug_cache
    from modules.flow.variables import VariablePool

    pool = VariablePool()
    pool.publish("t1", label="模板", value="abc")
    debug_cache.save(session, "wf2", "tester", pool)
    session.flush()
    assert session.get(FlowDebugCache, ("wf2", "tester", "t1")).value == "abc"


def test_one_node_at_a_time(session) -> None:

    from db.models import FlowDebugCache
    from modules.flow import debug as debug_cache
    from modules.flow.variables import VariablePool

    pool = VariablePool()
    pool.publish("a", label="取数", rows=[{"x": "1"}])
    pool.publish("b", label="清洗", rows=[{"x": "2"}])

    debug_cache.save_one(session, "wf3", "tester", pool, "a")
    session.flush()
    assert session.get(FlowDebugCache, ("wf3", "tester", "a")) is not None
    assert session.get(FlowDebugCache, ("wf3", "tester", "b")) is None, "只写点名的那一个"


def test_the_final_save_skips_what_was_already_written(session) -> None:

    from db.models import FlowDebugCache
    from modules.flow import debug as debug_cache
    from modules.flow.variables import VariablePool

    pool = VariablePool()
    pool.publish("a", label="取数", rows=[{"x": "1"}])
    pool.publish("b", label="清洗", rows=[{"x": "2"}])

    debug_cache.save_one(session, "wf4", "tester", pool, "a")
    session.flush()
    written_at = session.get(FlowDebugCache, ("wf4", "tester", "a")).updated_at

    debug_cache.save(session, "wf4", "tester", pool, skip={"a"})
    session.flush()
    again = session.get(FlowDebugCache, ("wf4", "tester", "a")).updated_at
    assert again == written_at, "a 不该被重写"
    assert session.get(FlowDebugCache, ("wf4", "tester", "b")) is not None, "b 要补上"


def test_a_scalar_producing_node_is_not_invisible(session) -> None:

    from modules.flow import debug as debug_cache
    from modules.flow.variables import VariablePool

    pool = VariablePool()
    pool.publish("t1", label="提交取数任务", value="2c0e0d0b-c7e4-4716-a35a-d292034aab6c")
    debug_cache.save(session, "wf_scalar", "tester", pool)
    session.flush()

    cached = debug_cache.rows_of(session, "wf_scalar", "tester", "t1")
    assert cached.rows == []
    assert cached.value == "2c0e0d0b-c7e4-4716-a35a-d292034aab6c", "标量必须带出来"
    assert cached.label == "提交取数任务"


def test_a_row_producing_node_does_not_repeat_itself(session) -> None:

    from modules.flow import debug as debug_cache
    from modules.flow.variables import VariablePool

    rows = [{"a": "1"}, {"a": "2"}]
    pool = VariablePool()
    pool.publish("t2", label="取数", value=rows, rows=rows)
    debug_cache.save(session, "wf_rows", "tester", pool)
    session.flush()

    cached = debug_cache.rows_of(session, "wf_rows", "tester", "t2")
    assert cached.rows == rows
    assert cached.value is None, "行节点不该再带一份 value"


def test_响应形状一路存到读回来(session) -> None:

    from modules.flow import debug as debug_cache
    from modules.flow.shape import describe
    from modules.flow.variables import VariablePool

    payload = {"code": 0, "data": {"rows": [{"a": 1}] * 500, "total": 500}}
    rows = [{"a": "1"}]
    pool = VariablePool()
    pool.publish("n1", label="取数", value=rows, rows=rows, shape=describe(payload))

    debug_cache.save(session, "wf-shape", "tester", pool)
    session.flush()
    back = debug_cache.rows_of(session, "wf-shape", "tester", "n1")

    paths = [e["path"] for e in back.shape]

    assert "$.code" in paths and "$.data.total" in paths
    assert next(e for e in back.shape if e["path"] == "$.data.rows")["count"] == 500


def test_形状不进变量池的桶(session) -> None:

    import pytest as _pytest

    from contracts.errors import InvalidRequestError
    from modules.flow.shape import describe
    from modules.flow.variables import VariablePool

    pool = VariablePool()
    pool.publish("n1", label="取数", value={"a": 1}, rows=[], shape=describe({"x": 1}))

    assert pool.shape_of("n1")
    with _pytest.raises(InvalidRequestError):
        pool.resolve_selector(["取数", "shape"])
