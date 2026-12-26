from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path

import duckdb
import pytest

from contracts.errors import InvalidRequestError
from contracts.flow import FlowNode
from contracts.outbound_policy import OutboundPolicyRules
from modules.flow import frames
from modules.flow.frames import Frame, FrameWriter
from modules.flow.nodes import NodeContext, run_condition, run_transform
from modules.flow.variables import VariablePool


def _frame(root: Path, batches: list[list[dict]], name: str = "up") -> Frame:
    writer = FrameWriter(frames.run_dir(root, "run-test") / name, source=name)
    for batch in batches:
        writer.add_rows(batch)
    frame = writer.finish()
    assert frame is not None
    return frame


def _ctx(root: Path, pool: VariablePool, inputs: list[str]) -> NodeContext:
    return NodeContext(
        pool=pool,
        session=None,  # type: ignore[arg-type]
        session_factory=None,  # type: ignore[arg-type]
        data_root=root,
        outbound_policy=OutboundPolicyRules(),
        client=None,  # type: ignore[arg-type]
        inputs=inputs,
        spool=frames.run_dir(root, "run-test"),
    )


def _read(frame: Frame) -> list[tuple]:
    return duckdb.sql(f"SELECT * FROM {frame.source_sql()} ORDER BY ALL NULLS FIRST").fetchall()


def test_schema_drift_between_batches_opens_a_new_part(tmp_path: Path) -> None:

    frame = _frame(tmp_path, [[{"a": None, "b": 1}], [{"a": "x", "b": 2}]])
    assert len(frame.parts) == 2
    assert frame.rows == 2 and not frame.mixed
    assert _read(frame) == [(None, 1), ("x", 2)]


def test_scalar_conflicts_are_recorded_not_silently_accepted(tmp_path: Path) -> None:

    within = _frame(tmp_path, [[{"a": 1}, {"a": "一"}]], name="within")
    across = _frame(tmp_path, [[{"a": 1}], [{"a": "一"}]], name="across")
    assert within.mixed == {"a"} and across.mixed == {"a"}

    assert not _frame(tmp_path, [[{"a": 1}], [{"a": 1.5}]], name="numbers").mixed


def test_missing_keys_are_counted(tmp_path: Path) -> None:

    frame = _frame(tmp_path, [[{"a": 1, "b": 2}, {"a": 3}]])
    assert frame.partial == {"b"}
    assert not _frame(tmp_path, [[{"a": 1, "b": None}]], name="nulls").partial


def test_nested_values_become_json_text(tmp_path: Path) -> None:
    frame = _frame(tmp_path, [[{"k": 1, "tags": ["a", "b"], "meta": {"x": 1}}]])
    assert frame.nested == {"tags", "meta"}
    [(k, meta, tags)] = duckdb.sql(
        f"SELECT k, meta->>'x', tags FROM {frame.source_sql()}"
    ).fetchall()
    assert (k, meta, json.loads(tags)) == (1, "1", ["a", "b"])


def test_cache_reference_cannot_point_outside_the_spool(tmp_path: Path) -> None:

    frame = _frame(tmp_path, [[{"a": 1}]])
    assert Frame.load(frame.dump(tmp_path), tmp_path) == frame
    evil = {**frame.dump(tmp_path), "parts": ["../../etc/passwd"]}
    with pytest.raises(InvalidRequestError, match="临时区"):
        Frame.load(evil, tmp_path)


def test_condition_passes_a_frame_through_without_reading_it(tmp_path: Path) -> None:

    pool = VariablePool()
    pool.max_rows = 2
    frame = _frame(tmp_path, [[{"a": i} for i in range(5)]])
    pool.publish("up", label="取数", frame=frame)
    node = FlowNode(
        id="c",
        kind="condition",
        label="有数据才落地",
        config={"conditions": [{"left": "{{取数.count}}", "operator": "gt", "right": "0"}]},
    )
    output = run_condition(node, _ctx(tmp_path, pool, ["up"]))
    assert output.value is True, "{{取数.count}} 直接读帧的行数"
    assert output.frame is not None and output.frame.parts == frame.parts
    assert output.count == 5


def test_row_consumers_hit_the_cap_with_a_clear_message(tmp_path: Path) -> None:
    pool = VariablePool()
    pool.max_rows = 2
    pool.publish("up", label="取数", frame=_frame(tmp_path, [[{"a": i} for i in range(5)]]))
    assert pool.render("{{取数.count}}") == "5"
    with pytest.raises(InvalidRequestError, match="超过逐行处理的上限"):
        pool.rows_of("up")
    with pytest.raises(InvalidRequestError, match="转换"):
        pool.render("{{取数}}")


def test_transform_reads_and_writes_frames(tmp_path: Path) -> None:

    pool = VariablePool()
    pool.max_rows = 2
    pool.publish(
        "up",
        label="取数",
        frame=_frame(
            tmp_path, [[{"k": "a", "v": "1.10"}, {"k": "b", "v": "2.20"}, {"k": "a", "v": "3"}]]
        ),
    )
    node = FlowNode(
        id="t",
        kind="transform",
        label="汇总",
        config={
            "sql": 'SELECT k, SUM(CAST(v AS DECIMAL(18,2))) AS total FROM "取数" GROUP BY k ORDER BY k'
        },
    )
    output = run_transform(node, _ctx(tmp_path, pool, ["up"]))
    assert output.frame is not None and output.rows is None
    assert output.frame.materialize(limit=10, label="汇总") == [
        {"k": "a", "total": "4.10"},
        {"k": "b", "total": "2.20"},
    ]


def test_transform_refuses_mixed_columns_from_frames(tmp_path: Path) -> None:

    pool = VariablePool()
    pool.publish("up", label="取数", frame=_frame(tmp_path, [[{"amount": 1}], [{"amount": "一"}]]))
    node = FlowNode(id="t", kind="transform", label="清洗", config={"sql": "SELECT * FROM input"})
    with pytest.raises(InvalidRequestError, match="类型不一致"):
        run_transform(node, _ctx(tmp_path, pool, ["up"]))


def test_transform_mixes_frames_and_small_rows(tmp_path: Path) -> None:

    pool = VariablePool()
    pool.publish("big", label="取合同", frame=_frame(tmp_path, [[{"id": "1", "amt": 10}]]))
    pool.publish("small", label="取主体", rows=[{"id": "1", "name": "上海"}])
    node = FlowNode(
        id="t",
        kind="transform",
        label="关联",
        config={
            "sql": "SELECT a.id, b.name, (SELECT count(*) FROM input) AS n "
            'FROM "取合同" a JOIN "取主体" b USING (id)'
        },
    )
    output = run_transform(node, _ctx(tmp_path, pool, ["big", "small"]))
    assert output.frame is not None
    assert output.frame.materialize(limit=10, label="关联") == [{"id": "1", "name": "上海", "n": 2}]


def test_purge_keeps_what_is_still_needed(tmp_path: Path) -> None:
    root = frames.spool_root(tmp_path)
    for name in ("running", "cached", "done"):
        (root / name / "n").mkdir(parents=True)
    assert frames.purge(tmp_path, keep={"running", "cached"}, min_age_seconds=0) == 1
    assert sorted(p.name for p in root.iterdir()) == ["cached", "running"]

    (root / "fresh").mkdir()
    assert frames.purge(tmp_path, keep=set(), min_age_seconds=600) == 0
    old = time.time() - 3600
    for child in root.iterdir():
        os.utime(child, (old, old))
    assert frames.purge(tmp_path, keep=set(), min_age_seconds=600) == 3


@pytest.fixture
def land_env(tmp_path):
    from sqlalchemy import create_engine, delete
    from sqlalchemy.orm import sessionmaker

    from contracts.dataset import DatasetSpec
    from core.settings import get_settings
    from db.models import TableAsset, Workflow, WorkflowLandBinding

    engine = create_engine(get_settings().database_url)
    try:
        engine.connect().close()
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"无可用 PostgreSQL：{exc}")
    factory = sessionmaker(engine, expire_on_commit=False)
    wid = "wf_" + uuid.uuid4().hex[:10]
    aid = "land_" + uuid.uuid4().hex[:10]
    with factory.begin() as s:
        s.add(Workflow(id=wid, name=wid))
    spec = DatasetSpec(
        id=aid,
        name=aid,
        primary_key=["id"],
        columns=[
            {"column": "id", "type": "integer", "nullable": False},
            {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
        ],
    )
    yield factory, wid, spec, tmp_path
    with engine.begin() as c:
        c.execute(delete(WorkflowLandBinding).where(WorkflowLandBinding.workflow_id == wid))
        c.execute(delete(Workflow.__table__).where(Workflow.id == wid))
        c.execute(delete(TableAsset.__table__).where(TableAsset.id == aid))
    engine.dispose()


def _land(env, frame: Frame):
    from contracts.flow import LandConfig
    from modules.flow import landing

    factory, wid, spec, root = env
    return landing.execute(
        LandConfig(new_table=spec, mode="full"),
        workflow_id=wid,
        node_id="land",
        frame=frame,
        workdir=frames.run_dir(root, "run-test") / "land" / "mapped",
        session_factory=factory,
        tenant_id="default",
        data_root=root,
    )


@pytest.mark.integration
def test_land_from_a_frame_maps_in_batches(land_env) -> None:

    import pyarrow.parquet as pq

    _, _, _, root = land_env
    frame = _frame(
        root, [[{"id": i, "amount": f"{i}.50"} for i in range(3)], [{"id": 3, "amount": "9"}]]
    )
    outcome = _land(land_env, frame)
    assert outcome.status == "success" and outcome.rows_written == 4
    written = next((root / land_env[2].id).rglob("*.parquet"))
    amounts = sorted(str(v) for v in pq.read_table(written).column("amount").to_pylist())
    assert amounts == ["0.50", "1.50", "2.50", "9.00"], "金额按 DECIMAL 落，不过 float"


@pytest.mark.integration
def test_land_from_a_frame_keeps_the_rules(land_env) -> None:

    root = land_env[3]
    partial = _frame(root, [[{"id": 1, "amount": "1"}, {"id": 2}]], name="partial")
    with pytest.raises(InvalidRequestError, match="缺少源字段"):
        _land(land_env, partial)
    duplicated = _frame(root, [[{"id": 1, "amount": "1"}], [{"id": 1, "amount": "2"}]], name="dup")
    with pytest.raises(InvalidRequestError, match="唯一键重复"):
        _land(land_env, duplicated)


@pytest.mark.integration
def test_debug_cache_keeps_a_reference_not_the_rows(land_env) -> None:

    from db.models import FlowDebugCache
    from modules.flow import debug as debug_cache

    factory, wid, _, root = land_env
    frame = _frame(root, [[{"a": i} for i in range(debug_cache.MAX_PREVIEW_ROWS + 1)]])
    pool = VariablePool()
    pool.publish("up", label="取数", frame=frame)
    with factory() as session:
        try:
            debug_cache.save_one(session, wid, "tester", pool, "up", data_root=root)
            session.flush()
            record = session.get(FlowDebugCache, (wid, "tester", "up"))
            assert record.rows is None and record.frame is not None
            assert record.row_count == frame.rows

            back, unavailable = debug_cache.load(session, wid, "tester", data_root=root)
            assert not unavailable
            assert back.frame_of("up") == frame, "再大也能放回池子，下游转换/落地直接读磁盘"

            cached = debug_cache.rows_of(session, wid, "tester", "up", data_root=root)
            assert cached.reason == debug_cache.OVERSIZED, "数据面板翻不动这么多行"
            head = debug_cache.rows_of(session, wid, "tester", "up", limit=3, data_root=root)
            assert head.rows == [{"a": 0}, {"a": 1}, {"a": 2}], "预检照样能取样本"
            assert "run-test" in debug_cache.referenced_runs(session)
        finally:
            session.rollback()


@pytest.mark.integration
def test_land_casts_follow_the_row_mapper_rules(land_env, tmp_path) -> None:

    from contracts.dataset import DatasetSpec
    from contracts.flow import LandConfig
    from modules.flow import landing

    spec = DatasetSpec(
        id="casts",
        name="casts",
        primary_key=["id"],
        columns=[
            {"column": "id", "type": "integer", "nullable": False},
            {"column": "flag", "type": "boolean"},
            {"column": "day", "type": "date"},
            {"column": "at", "type": "timestamp"},
        ],
    )
    root = land_env[3]

    def cast(rows: list[dict], name: str):
        frame = _frame(root, [rows], name=name)
        return landing.prepare_frame(LandConfig(new_table=spec), spec, frame, tmp_path / name)

    from datetime import date, datetime, timezone

    import pyarrow.parquet as pq

    _, path, _ = cast(
        [{"id": "7", "flag": "是", "day": "2026-09-24T08:00:00", "at": "2026-09-24 08:00:00"}], "ok"
    )
    [row] = pq.read_table(path).to_pylist()
    assert row["id"] == 7 and row["flag"] is True and row["day"] == date(2026, 9, 24)
    assert row["at"] == datetime(2026, 9, 24, 8, 0, tzinfo=timezone.utc), "没带时区按 UTC 解释"

    with pytest.raises(InvalidRequestError, match="列 id 的值 '1.5' 无法转换为 integer"):
        cast([{"id": 1.5, "flag": None, "day": None, "at": None}], "truncate")
    with pytest.raises(InvalidRequestError, match="列 flag 的值 '也许' 无法转换为 boolean"):
        cast([{"id": 1, "flag": "也许", "day": None, "at": None}], "words")
    with pytest.raises(InvalidRequestError, match="列 id 不允许为空"):
        cast([{"id": None, "flag": None, "day": None, "at": None}], "nulls")


@pytest.mark.integration
def test_land_without_key_keeps_duplicate_rows(land_env) -> None:

    from contracts.flow import LandConfig
    from modules.data_platform import versioning
    from modules.flow import landing

    factory, wid, spec, root = land_env
    keyless = spec.model_copy(update={"primary_key": []})
    frame = _frame(root, [[{"id": 1, "amount": "1"}, {"id": 1, "amount": "1"}]], name="same")
    _, path, _ = landing.prepare_frame(
        LandConfig(new_table=keyless), keyless, frame, root / "prepared"
    )
    assert duckdb.sql(f"SELECT count(*) FROM read_parquet('{path}')").fetchone() == (2,)

    outcome = landing.execute(
        LandConfig(new_table=keyless, mode="full"),
        workflow_id=wid,
        node_id="land",
        frame=frame,
        workdir=frames.run_dir(root, "run-test") / "land" / "mapped",
        session_factory=factory,
        tenant_id="default",
        data_root=root,
    )
    assert outcome.status == "success" and outcome.rows_written == 2
    with factory() as s:
        current = versioning.current_version(s, spec.id)
        assert current is not None and current.version_id == outcome.version_id
    written = root / spec.id / outcome.version_id / f"{keyless.table}.parquet"
    assert duckdb.sql(f"SELECT count(*) FROM read_parquet('{written}')").fetchone() == (2,)


@pytest.mark.integration
def test_land_without_key_rejects_incremental(land_env) -> None:

    from contracts.flow import LandConfig
    from modules.data_platform import versioning
    from modules.data_platform.merge import NO_KEY_INCREMENTAL
    from modules.flow import landing

    factory, wid, spec, root = land_env
    keyless = spec.model_copy(update={"primary_key": []})
    first = landing.execute(
        LandConfig(new_table=keyless, mode="full"),
        workflow_id=wid,
        node_id="land",
        frame=_frame(root, [[{"id": 1, "amount": "1"}]], name="first"),
        workdir=frames.run_dir(root, "run-test") / "land" / "first",
        session_factory=factory,
        tenant_id="default",
        data_root=root,
    )
    assert first.status == "success"

    config = LandConfig(dataset_id=spec.id, mode="incremental")
    frame = _frame(root, [[{"id": 2, "amount": "2"}]], name="more")
    with factory() as s, pytest.raises(InvalidRequestError) as checked:
        landing.check(config, space_id=None, frame=frame, workdir=root / "check", session=s)
    assert checked.value.message == NO_KEY_INCREMENTAL

    with pytest.raises(InvalidRequestError) as executed:
        landing.execute(
            config,
            workflow_id=wid,
            node_id="land",
            frame=frame,
            workdir=frames.run_dir(root, "run-test") / "land" / "more",
            session_factory=factory,
            tenant_id="default",
            data_root=root,
        )
    assert executed.value.message == NO_KEY_INCREMENTAL
    with factory() as s:
        assert versioning.current_version(s, spec.id).version_id == first.version_id
