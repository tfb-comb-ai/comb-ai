from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import duckdb
import pyarrow as pa
import pytest

from contracts.connection import ConnectionSpec
from contracts.dataset_collection import DatasetCollectionDraft, DatasetTableEntry
from contracts.sql import ExternalSource
from modules.data_platform import collection_jobs, external_sql, preparation_sql


def _entry(id="query", *, steps=()):
    return DatasetTableEntry(
        id=id,
        name=id,
        source={
            "kind": "sql",
            "sql": "SELECT amount FROM revenue",
            "externals": [
                {"alias": "revenue", "connection_id": "dw", "sql": "SELECT * FROM revenue"}
            ],
        },
        prep_steps=list(steps),
    )


def test_spill_emits_first_batch_before_source_is_exhausted(tmp_path, monkeypatch):
    spec = ConnectionSpec(id="dw", name="DW", kind="duckdb", dsn="duckdb:///:memory:")
    source = ExternalSource(alias="revenue", connection_id="dw", sql="SELECT * FROM revenue")
    monkeypatch.setattr(external_sql, "_prepare", lambda *args: [(source, spec, spec.dsn)])
    monkeypatch.setattr(external_sql, "_check_disk", lambda *args: None)
    batches = []

    def fetch(*args, consume, **kwargs):
        assert kwargs["first_batch_rows"] == 200
        assert kwargs["batch_rows"] == 5000
        assert kwargs["deadline"] == 123456789.0
        consume(pa.table({"amount": [Decimal("1.23")]}))
        assert len(batches) == 1
        consume(pa.table({"amount": [Decimal("9.0001")]}))

    monkeypatch.setattr(external_sql.db_engine, "for_each_batch", fetch)
    [result] = external_sql.resolve(
        MagicMock(),
        [source],
        data_root=tmp_path,
        spill_dir=tmp_path / "spill",
        first_batch_rows=200,
        batch_rows=5000,
        deadline=123456789.0,
        on_batch=lambda src, table, labels: batches.append((src, table, labels)),
    )
    assert result.table is None and result.rows == 2
    assert [batch[1].column("amount").to_pylist() for batch in batches] == [
        [Decimal("1.23")],
        [Decimal("9.0001")],
    ]


def test_fetch_hook_identifies_entry_and_direct_result(tmp_path, monkeypatch):
    entry = _entry()
    session = MagicMock()
    session.info = {"tenant_id": "default"}
    session.get.return_value = SimpleNamespace(kind="duckdb", enabled=True, tenant_id="default")
    seen = []

    def resolve(session, sources, *, on_batch, **kwargs):
        [source] = sources
        assert source.alias == external_sql.DIRECT_ALIAS
        on_batch(source, pa.table({"amount": [Decimal("1.00")]}), {"amount": "金额"})
        return []

    monkeypatch.setattr(preparation_sql.external_sql, "resolve", resolve)
    preparation_sql.fetch_externals(
        session,
        [entry],
        data_root=tmp_path,
        spill_dir=tmp_path,
        on_external_batch=lambda *args: seen.append(args),
        first_batch_rows=200,
        batch_rows=5000,
    )
    assert seen[0][0] is entry
    assert seen[0][1].alias == external_sql.DIRECT_ALIAS
    assert seen[0][3] == {"amount": "金额"}


def test_stream_only_returns_merged_schema_and_real_count_without_input_spill(
    tmp_path, monkeypatch
):
    source = ExternalSource(
        alias=external_sql.DIRECT_ALIAS, connection_id="dw", sql="SELECT amount FROM revenue"
    )
    spec = ConnectionSpec(id="dw", name="DW", kind="duckdb", dsn="duckdb:///:memory:")
    prepared = MagicMock(return_value=[(source, spec, spec.dsn)])
    monkeypatch.setattr(external_sql, "_prepare", prepared)
    batches = [
        pa.table({"amount": [None] * 200}),
        pa.table({"amount": [Decimal("1.23")]}),
        pa.table({"amount": [Decimal("12345678901234567890.123456")]}),
    ]
    monkeypatch.setattr(
        external_sql.db_engine,
        "for_each_batch",
        lambda *args, consume, **kwargs: [consume(batch) for batch in batches],
    )
    monkeypatch.setattr(
        external_sql, "_check_disk", lambda *args: pytest.fail("不该写第二份input缓存")
    )
    seen = []
    [result] = external_sql.resolve(
        MagicMock(),
        [source],
        data_root=tmp_path,
        spill_dir=tmp_path / "input",
        stream_only=True,
        on_batch=lambda *args: seen.append(args),
    )
    prepared.assert_called_once()
    assert len(seen) == 3 and result.rows == 202
    assert result.paths == [] and result.table is not None and result.table.num_rows == 0
    assert result.table.schema.field("amount").type == pa.decimal128(26, 6)
    assert not (tmp_path / "input").exists()


@pytest.mark.parametrize(
    "steps, final_result_only, expected",
    [
        ([], True, True),
        ([], False, False),
        ([{"id": "pick", "kind": "select_columns", "columns": ["amount"]}], True, False),
    ],
)
def test_only_final_prepless_preview_may_discard_input_rows(
    tmp_path, monkeypatch, steps, final_result_only, expected
):
    earlier, final = _entry("earlier"), _entry("final", steps=steps)
    session = MagicMock()
    session.info = {"tenant_id": "default"}
    session.get.return_value = SimpleNamespace(kind="duckdb", enabled=True, tenant_id="default")
    flags = []

    def resolve(session, sources, **kwargs):
        flags.append(kwargs.get("stream_only", False))
        return []

    monkeypatch.setattr(preparation_sql.external_sql, "resolve", resolve)
    preparation_sql.fetch_externals(
        session,
        [earlier, final],
        data_root=tmp_path,
        spill_dir=tmp_path,
        final_result_only=final_result_only,
        on_external_batch=lambda *args: None,
    )
    assert flags == [False, expected]


def test_stream_only_cannot_promote_decimal_to_float(tmp_path, monkeypatch):
    from contracts.errors import InvalidRequestError

    source = ExternalSource(
        alias=external_sql.DIRECT_ALIAS, connection_id="dw", sql="SELECT amount FROM revenue"
    )
    spec = ConnectionSpec(id="dw", name="DW", kind="duckdb", dsn="duckdb:///:memory:")
    monkeypatch.setattr(external_sql, "_prepare", lambda *args: [(source, spec, spec.dsn)])
    batches = [pa.table({"amount": [Decimal("1.23")]}), pa.table({"amount": [1.23]})]
    monkeypatch.setattr(
        external_sql.db_engine,
        "for_each_batch",
        lambda *args, consume, **kwargs: [consume(batch) for batch in batches],
    )
    with pytest.raises(InvalidRequestError, match="DECIMAL"):
        external_sql.resolve(
            MagicMock(), [source], data_root=tmp_path, stream_only=True, on_batch=lambda *args: None
        )


def test_schema_only_final_metadata_preserves_null_prefix_and_decimal_values(tmp_path, monkeypatch):
    from modules.data_platform.preview_store import read_page

    entry = _entry()
    draft = DatasetCollectionDraft(id="schema", name="schema", tables=[entry])
    session = MagicMock()
    session.info = {"collection_definition": draft, "collection_job_id": "schema"}
    session.get.return_value = SimpleNamespace(kind="duckdb", enabled=True, tenant_id="default")
    spec = ConnectionSpec(id="dw", name="DW", kind="duckdb", dsn="duckdb:///:memory:")
    monkeypatch.setattr(
        external_sql, "_prepare", lambda session, sources: [(sources[0], spec, spec.dsn)]
    )
    batches = [
        pa.table({"amount": [None] * 200}),
        pa.table({"amount": [Decimal("1.23")]}),
        pa.table({"amount": [Decimal("12345678901234567890.123456")]}),
    ]
    monkeypatch.setattr(
        external_sql.db_engine,
        "for_each_batch",
        lambda *args, consume, **kwargs: [consume(batch) for batch in batches],
    )
    monkeypatch.setattr(external_sql, "_check_disk", lambda *args: pytest.fail("不能写input spill"))
    result = collection_jobs._run_preview(session, draft, entry.id, None, "schema", tmp_path)
    assert result["columns"][0]["type"] == "decimal"
    assert result["columns"][0]["precision"] == 26 and result["columns"][0]["scale"] == 6
    assert result["total_rows"] == 202
    assert read_page(tmp_path, "schema", page=2)[0] == [
        {"amount": Decimal("1.230000")},
        {"amount": Decimal("12345678901234567890.123456")},
    ]


def test_direct_results_are_views_with_stable_entry_specific_bindings():
    first, second = _entry("first"), _entry("second")
    last = DatasetTableEntry(
        id="last",
        name="last",
        source={
            "kind": "sql",
            "sql": "SELECT a.amount AS first_amount, b.amount AS second_amount FROM a CROSS JOIN b",
            "inputs": [{"alias": "a", "table_id": "first"}, {"alias": "b", "table_id": "second"}],
        },
    )
    live = {
        entry.id: [
            external_sql.ExternalTable(
                external_sql.DIRECT_ALIAS, "dw", pa.table({"amount": [n]}), 1
            )
        ]
        for entry, n in ((first, 1), (second, 2))
    }
    with duckdb.connect() as conn:
        view = preparation_sql.register_inputs(
            conn, MagicMock(), [first, second, last], None, None, live
        )
        assert conn.execute(f"SELECT * FROM {view}").fetchall() == [(1, 2)]
        assert (
            conn.execute(
                "SELECT count(*) FROM duckdb_tables() WHERE table_name IN ('__shuzi_0_src', '__shuzi_1_src')"
            ).fetchone()[0]
            == 0
        )


def test_preview_publishes_direct_batch_early_without_rewriting_result(tmp_path, monkeypatch):
    entry = _entry()
    draft = DatasetCollectionDraft(id="c", name="c", tables=[entry])
    session = MagicMock()
    session.info = {"collection_definition": draft, "collection_job_id": "job"}
    session.get.return_value = SimpleNamespace(kind="duckdb", enabled=True, tenant_id="default")
    published = []

    def fetch(session, entries, *, spill_dir, on_external_batch, **kwargs):
        assert spill_dir is not None
        assert kwargs["final_result_only"] is True
        assert kwargs["first_batch_rows"] == 200 and kwargs["batch_rows"] == 5000
        batch = pa.table({"amount": [Decimal("12345678901234567890.123456")]})
        source = ExternalSource(
            alias=external_sql.DIRECT_ALIAS, connection_id="dw", sql=entry.source.sql
        )
        on_external_batch(entry, source, batch, {})
        assert published and published[0]["complete"] is False
        assert published[0]["total_rows"] is None
        assert published[0]["rows"][0]["amount"] == "12345678901234567890.123456"
        return {entry.id: [external_sql.ExternalTable(source.alias, "dw", batch, 1)]}

    monkeypatch.setattr(collection_jobs, "fetch_externals", fetch)
    result = collection_jobs._run_preview(
        session, draft, entry.id, None, "c", tmp_path, on_progress=published.append
    )
    assert result["complete"] is True and result["total_rows"] == 1
    assert result["available_rows"] == 1
    assert result["columns"][0]["type"] == "decimal"
    assert len(result["rows"]) == 1


def test_local_preparation_publishes_only_after_complete_input(tmp_path, monkeypatch):
    entry = _entry(
        steps=[
            {
                "id": "double",
                "kind": "computed_column",
                "column": "doubled",
                "expression": "amount * 2",
                "type": "integer",
            }
        ]
    )
    draft = DatasetCollectionDraft(id="c", name="c", tables=[entry])
    session = MagicMock()
    session.info = {"collection_definition": draft, "collection_job_id": "local"}
    session.get.return_value = SimpleNamespace(kind="duckdb", enabled=True, tenant_id="default")
    published = []

    def fetch(session, entries, *, spill_dir, on_external_batch, **kwargs):
        source = ExternalSource(
            alias=external_sql.DIRECT_ALIAS, connection_id="dw", sql=entry.source.sql
        )
        batch = pa.table({"amount": [0, 2]})
        on_external_batch(entry, source, batch, {})
        assert not published
        return {entry.id: [external_sql.ExternalTable(source.alias, "dw", batch, 2)]}

    monkeypatch.setattr(collection_jobs, "fetch_externals", fetch)
    result = collection_jobs._run_preview(
        session, draft, entry.id, None, "c", tmp_path, on_progress=published.append
    )
    assert result["rows"] == [{"amount": 0, "doubled": 0}, {"amount": 2, "doubled": 4}]
    assert result["total_rows"] == 2


def test_preview_failure_keeps_already_published_first_page(tmp_path, monkeypatch):
    from contracts.errors import AppError

    entry = _entry()
    draft = DatasetCollectionDraft(id="c", name="c", tables=[entry])
    session = MagicMock()
    session.info = {"collection_definition": draft, "collection_job_id": "failed"}
    session.get.return_value = SimpleNamespace(kind="duckdb", enabled=True, tenant_id="default")
    published = []

    def fetch(session, entries, *, on_external_batch, **kwargs):
        source = ExternalSource(
            alias=external_sql.DIRECT_ALIAS, connection_id="dw", sql=entry.source.sql
        )
        on_external_batch(entry, source, pa.table({"amount": [2]}), {})
        raise AppError("源连接断开")

    monkeypatch.setattr(collection_jobs, "fetch_externals", fetch)
    with pytest.raises(AppError, match="源连接断开"):
        collection_jobs._run_preview(
            session, draft, entry.id, None, "c", tmp_path, on_progress=published.append
        )
    assert published[-1]["rows"] == [{"amount": 2}]
    assert published[-1]["complete"] is False


@pytest.mark.parametrize("status", ["running", "failed", "cancelled"])
def test_job_with_partial_data_rechecks_source_access(status, monkeypatch):
    from apps.api.routers import dataset_collections as router
    from contracts.errors import ForbiddenError

    session = MagicMock()
    session.get.return_value = SimpleNamespace(
        id="job",
        kind="preview",
        status=status,
        collection_id="c",
        actor_id="a",
        tenant_id="t",
        table_id="query",
        trigger=None,
        result={"columns": [], "rows": [{"id": 1}]},
        error=None,
    )
    principal = SimpleNamespace(actor_id="a", tenant_id="t")
    monkeypatch.setattr(
        router.collections,
        "get_collection",
        lambda *args: SimpleNamespace(draft=SimpleNamespace(space_id="")),
    )
    monkeypatch.setattr(router, "check_dataset_space_access", lambda *args: None)
    monkeypatch.setattr(
        router,
        "check_preview_access",
        lambda *args: (_ for _ in ()).throw(ForbiddenError("已撤权")),
    )
    with pytest.raises(ForbiddenError, match="已撤权"):
        router.get_collection_job("job", session, principal)


@pytest.mark.parametrize("status", ["running", "failed", "cancelled"])
def test_partial_rows_are_available_with_unknown_total(status, monkeypatch):
    from apps.api.routers import dataset_collections as router

    session = MagicMock()
    session.get.return_value = SimpleNamespace(
        id="job",
        kind="preview",
        trigger=None,
        status=status,
        collection_id="c",
        result={"columns": []},
    )
    monkeypatch.setattr(
        router.collections,
        "get_collection",
        lambda *args: SimpleNamespace(draft=SimpleNamespace(space_id="")),
    )
    monkeypatch.setattr(router, "check_dataset_space_access", lambda *args: None)
    monkeypatch.setattr(router, "check_preview_access", lambda *args: None)
    monkeypatch.setattr(router, "read_page", lambda *args, **kwargs: ([{"id": 1}], None, None))
    monkeypatch.setattr(
        router,
        "preview_info",
        lambda *args: {"complete": False, "available_rows": 200, "has_more": status == "running"},
        raising=False,
    )
    result = router.preview_rows(
        "job",
        session,
        SimpleNamespace(),
        page=1,
        page_size=200,
        sort="",
        direction="asc",
        filters="",
    )
    assert result.rows == [{"id": 1}]
    assert result.total_rows is None and result.matched_rows is None
    assert result.complete is False and result.available_rows == 200


def test_preview_dispatch_has_two_independent_worker_slots(tmp_path, monkeypatch):
    from concurrent.futures import Future

    from apps.scheduler.main import SchedulerApp

    app = SchedulerApp.__new__(SchedulerApp)
    app.settings = SimpleNamespace(data_root=tmp_path, collection_preview_workers=2)
    app._previews = {}
    submitted = []
    app._preview_workers = SimpleNamespace(
        submit=lambda *args, **kwargs: submitted.append(args) or Future()
    )
    session = MagicMock()
    app.session_factory = lambda: session
    jobs = iter([SimpleNamespace(id="one"), SimpleNamespace(id="two"), SimpleNamespace(id="three")])
    monkeypatch.setattr(collection_jobs, "claim_next", lambda *args, **kwargs: next(jobs))
    monkeypatch.setattr("apps.scheduler.main.reachable_for_job", lambda *args: set())
    monkeypatch.setattr(collection_jobs, "execute", lambda *args, **kwargs: None)
    app.drain_collection_jobs()
    assert len(submitted) == 2 and set(app._previews) == {"one", "two"}
    app.drain_collection_jobs()
    assert len(submitted) == 2


def test_scheduler_purge_protects_active_and_new_preview_spill(tmp_path, monkeypatch):
    from apps.scheduler.main import SchedulerApp
    from modules.data_platform import downloads, preview_store

    app = SchedulerApp.__new__(SchedulerApp)
    app.settings = SimpleNamespace(data_root=tmp_path, export_root=tmp_path, export_ttl_hours=24)
    app._previews = {"newly_claimed": object()}
    session = MagicMock()
    session.__enter__.return_value = session
    app.session_factory = lambda: session
    ordered = []

    def clock():
        ordered.append("scan_started")
        return 1234.0

    def active(statement):
        assert ordered == ["scan_started"]
        query = str(statement.compile(compile_kwargs={"literal_binds": True}))
        assert "'preview'" in query and "'queued'" in query and "'running'" in query
        return ["queued", "running"]

    monkeypatch.setattr("apps.scheduler.main.time.time", clock)
    session.scalars.side_effect = active
    monkeypatch.setattr(downloads, "purge", lambda *args, **kwargs: None)
    purge = MagicMock()
    monkeypatch.setattr(preview_store, "purge_previews", purge)
    app.purge_exports()
    purge.assert_called_once_with(
        tmp_path, active_spill_jobs={"queued", "running", "newly_claimed"}, spill_before=1234.0
    )


def test_progress_uses_fresh_authorized_transaction_before_exposing_rows():
    session = MagicMock()
    session.info = {}
    current = SimpleNamespace(status="running", cancel_requested=False, result=None)
    session.get.return_value = current
    session.__enter__.return_value = session
    job = SimpleNamespace(id="job", tenant_id="t", actor_id="a")
    checks = []

    def bind(fresh, pinned):
        assert fresh.info == {"tenant_id": "t", "actor_id": "a"}
        assert pinned is job
        fresh.info["authorize_collection_run"] = lambda *args: checks.append("authorized")

    result = {"complete": False, "available_rows": 200}
    collection_jobs._preview_progress(lambda: session, job, result, bind, lambda: None)
    assert checks == ["authorized"] and current.result is result
    session.commit.assert_called_once()


def test_revocation_blocks_progress_before_result_is_published():
    from contracts.errors import ForbiddenError

    session = MagicMock()
    session.info = {}
    session.__enter__.return_value = session
    current = SimpleNamespace(status="running", cancel_requested=False, result=None)
    session.get.return_value = current
    job = SimpleNamespace(id="job", tenant_id="t", actor_id="a")

    def bind(fresh, pinned):
        fresh.info["authorize_collection_run"] = lambda *args: (_ for _ in ()).throw(
            ForbiddenError("已撤权")
        )

    with pytest.raises(ForbiddenError, match="已撤权"):
        collection_jobs._preview_progress(lambda: session, job, {"rows": [1]}, bind, lambda: None)
    assert current.result is None
    session.commit.assert_not_called()


def test_cancellation_blocks_late_progress_and_sets_reader_stop():
    from core.duckdb_sandbox import QueryCancelledError

    session = MagicMock()
    session.info = {}
    session.__enter__.return_value = session
    current = SimpleNamespace(status="running", cancel_requested=True, result=None)
    session.get.return_value = current
    stop = MagicMock()
    job = SimpleNamespace(id="job", tenant_id="t", actor_id="a")
    with pytest.raises(QueryCancelledError):
        collection_jobs._preview_progress(lambda: session, job, {"rows": [1]}, None, stop)
    stop.assert_called_once()
    assert current.result is None
    session.commit.assert_not_called()


@pytest.mark.parametrize("status", ["failed", "cancelled"])
def test_finish_preserves_pages_but_never_reports_late_failure_as_complete(status, monkeypatch):
    session = MagicMock()
    session.__enter__.return_value = session
    job = SimpleNamespace(
        kind="preview",
        trigger=None,
        status="running",
        id="job",
        cancel_requested=False,
        input_versions={},
        result={
            "complete": True,
            "available_rows": 500,
            "rows": [{"id": 1}],
            "total_rows": 500,
            "matched_rows": 500,
        },
    )
    session.get.return_value = job
    monkeypatch.setattr(collection_jobs.version_references, "release", lambda *args, **kwargs: None)
    collection_jobs._finish(lambda: session, "job", status=status)
    assert job.result["rows"] == [{"id": 1}] and job.result["available_rows"] == 500
    assert job.result["complete"] is False and job.result["has_more"] is False
    assert job.result["total_rows"] is None


def test_stale_preview_is_reclaimed_without_promising_more_pages(monkeypatch):
    from datetime import datetime, timezone

    session = MagicMock()
    job = SimpleNamespace(
        id="stale",
        kind="preview",
        trigger=None,
        snapshot_id=None,
        input_versions={},
        result={"complete": False, "has_more": True, "available_rows": 200},
    )
    session.scalars.return_value.all.return_value = [job]
    monkeypatch.setattr(collection_jobs.version_references, "release", lambda *args, **kwargs: None)
    assert collection_jobs.reclaim_stale_builds(session, now=datetime.now(timezone.utc)) == 1
    query = session.scalars.call_args.args[0].compile(compile_kwargs={"literal_binds": True})
    assert "'preview'" in str(query)
    assert job.status == "failed" and job.result["has_more"] is False


def test_late_worker_cannot_resurrect_a_reclaimed_preview():
    session = MagicMock()
    session.__enter__.return_value = session
    job = SimpleNamespace(
        kind="preview", trigger=None, status="failed", result={"complete": False}, error="执行中断"
    )
    session.get.return_value = job
    collection_jobs._finish(lambda: session, "late", status="success", result={"complete": True})
    assert job.status == "failed" and job.result["complete"] is False


@pytest.mark.parametrize("status", ["success", "failed"])
def test_cancel_between_reader_finish_and_job_finish_wins_over_success(monkeypatch, status):
    session = MagicMock()
    session.__enter__.return_value = session
    job = SimpleNamespace(
        id="late_cancel",
        kind="preview",
        trigger=None,
        status="running",
        cancel_requested=True,
        input_versions={},
        result={"complete": False, "available_rows": 200, "rows": [{"id": 1}]},
    )
    session.get.return_value = job
    monkeypatch.setattr(collection_jobs.version_references, "release", lambda *args, **kwargs: None)
    complete = {
        "complete": True,
        "has_more": False,
        "available_rows": 400,
        "total_rows": 400,
        "matched_rows": 400,
        "rows": [{"id": 1}],
    }
    collection_jobs._finish(
        lambda: session,
        job.id,
        status=status,
        result=complete if status == "success" else None,
        error="RPC连接失败" if status == "failed" else None,
    )
    assert job.status == "cancelled" and job.error == "已取消"
    assert job.result["rows"] == [{"id": 1}]
    assert job.result["available_rows"] == (400 if status == "success" else 200)
    assert job.result["complete"] is False and job.result["has_more"] is False
    assert job.result["total_rows"] is None and job.result["matched_rows"] is None


@pytest.mark.parametrize("status", ["failed", "cancelled"])
def test_partial_failed_preview_cannot_sort_even_if_disk_was_marked_complete(status, monkeypatch):
    from apps.api.routers import dataset_collections as router
    from contracts.errors import ConflictError

    session = MagicMock()
    session.get.return_value = SimpleNamespace(
        id="job",
        kind="preview",
        trigger=None,
        status=status,
        collection_id="c",
        result={"columns": [], "complete": False},
    )
    monkeypatch.setattr(
        router.collections,
        "get_collection",
        lambda *args: SimpleNamespace(draft=SimpleNamespace(space_id="")),
    )
    monkeypatch.setattr(router, "check_dataset_space_access", lambda *args: None)
    monkeypatch.setattr(router, "check_preview_access", lambda *args: None)
    monkeypatch.setattr(router, "read_page", lambda *args, **kwargs: ([{"id": 1}], 1, 1))
    monkeypatch.setattr(
        router,
        "preview_info",
        lambda *args: {"complete": True, "available_rows": 1, "total_rows": 1, "has_more": False},
    )
    with pytest.raises(ConflictError, match="完整"):
        router.preview_rows(
            "job",
            session,
            SimpleNamespace(),
            page=1,
            page_size=200,
            sort="id",
            direction="asc",
            filters="",
        )


def test_rows_and_metadata_share_the_same_published_snapshot(monkeypatch):
    from apps.api.routers import dataset_collections as router

    session = MagicMock()
    session.get.return_value = SimpleNamespace(
        id="job",
        kind="preview",
        trigger=None,
        status="running",
        collection_id="c",
        result={"columns": []},
    )
    monkeypatch.setattr(
        router.collections,
        "get_collection",
        lambda *args: SimpleNamespace(draft=SimpleNamespace(space_id="")),
    )
    monkeypatch.setattr(router, "check_dataset_space_access", lambda *args: None)
    monkeypatch.setattr(router, "check_preview_access", lambda *args: None)
    snapshot = {
        "complete": False,
        "available_rows": 250,
        "total_rows": None,
        "has_more": True,
        "parts": [200, 50],
    }
    monkeypatch.setattr(router, "preview_info", lambda *args: snapshot)

    def read(*args, **kwargs):
        assert kwargs.get("info") is snapshot
        return ([{"id": i} for i in range(200, 250)], None, None)

    monkeypatch.setattr(router, "read_page", read)
    result = router.preview_rows(
        "job",
        session,
        SimpleNamespace(),
        page=2,
        page_size=200,
        sort="",
        direction="asc",
        filters="",
    )
    assert result.available_rows == 250 and len(result.rows) == 50 and result.complete is False


def test_partial_preview_retains_only_real_input_versions_until_cache_expires(monkeypatch):
    session = MagicMock()
    session.__enter__.return_value = session
    job = SimpleNamespace(
        id="pinned",
        kind="preview",
        trigger=None,
        status="running",
        result={"complete": False, "available_rows": 200},
        input_versions={"asset": "v1", "connection:dw": None},
    )
    session.get.return_value = job
    acquire, release = MagicMock(), MagicMock()
    monkeypatch.setattr(collection_jobs.version_references, "acquire", acquire)
    monkeypatch.setattr(collection_jobs.version_references, "release", release)
    collection_jobs._finish(lambda: session, job.id, status="cancelled")
    acquire.assert_called_once_with(
        session,
        [("asset", "v1")],
        kind="collection_job",
        owner_id=job.id,
        ttl_seconds=collection_jobs.PREVIEW_TTL_SECONDS,
    )
    release.assert_not_called()


def test_real_external_preview_exceeds_100k_and_first_200_are_published(tmp_path, monkeypatch):
    from modules.data_platform.preview_store import read_page

    database = tmp_path / "warehouse.duckdb"
    with duckdb.connect(str(database)) as conn:
        conn.execute("CREATE TABLE revenue AS SELECT i::BIGINT AS amount FROM range(100005) t(i)")
    spec = ConnectionSpec(id="dw", name="DW", kind="duckdb", dsn="duckdb:///warehouse.duckdb")
    monkeypatch.setattr(
        external_sql, "_prepare", lambda session, sources: [(sources[0], spec, spec.dsn)]
    )
    monkeypatch.setattr(
        external_sql, "_check_disk", lambda *args: pytest.fail("纯直连不应写input spill")
    )
    monkeypatch.setattr(
        external_sql.db_engine,
        "read_arrow",
        lambda *args, **kwargs: pytest.fail("预览不得全量Arrow取数"),
    )

    settings = collection_jobs.get_settings().model_copy(
        update={"data_root": tmp_path, "collection_preview_max_rows": 0}
    )
    monkeypatch.setattr(collection_jobs, "get_settings", lambda: settings)
    entry = _entry()
    draft = DatasetCollectionDraft(id="large", name="large", tables=[entry])
    session = MagicMock()
    session.info = {"collection_definition": draft, "collection_job_id": "large"}
    session.get.return_value = SimpleNamespace(kind="duckdb", enabled=True, tenant_id="default")
    published = []
    native_fetch = MagicMock(wraps=external_sql.db_engine.for_each_batch)
    monkeypatch.setattr(external_sql.db_engine, "for_each_batch", native_fetch)
    result = collection_jobs._run_preview(
        session, draft, entry.id, None, "large", tmp_path, on_progress=published.append
    )
    assert published[0]["available_rows"] == 200 and published[0]["total_rows"] is None
    native_fetch.assert_called_once()
    assert result["total_rows"] == result["available_rows"] == 100005
    assert len(result["rows"]) == 200
    assert read_page(tmp_path, "large", page=501)[0] == [
        {"amount": i} for i in range(100000, 100005)
    ]
    assert not list((tmp_path / "_collection_preview_spill").iterdir())


def _large_preview(tmp_path, monkeypatch, *, rows: int, cap: int, steps=()):

    database = tmp_path / "warehouse.duckdb"
    with duckdb.connect(str(database)) as conn:
        conn.execute(f"CREATE TABLE revenue AS SELECT i::BIGINT AS amount FROM range({rows}) t(i)")
    spec = ConnectionSpec(id="dw", name="DW", kind="duckdb", dsn="duckdb:///warehouse.duckdb")
    monkeypatch.setattr(
        external_sql, "_prepare", lambda session, sources: [(sources[0], spec, spec.dsn)]
    )
    if not steps:
        monkeypatch.setattr(
            external_sql, "_check_disk", lambda *args: pytest.fail("纯直连不应写input spill")
        )
    settings = collection_jobs.get_settings().model_copy(
        update={"data_root": tmp_path, "collection_preview_max_rows": cap}
    )
    monkeypatch.setattr(collection_jobs, "get_settings", lambda: settings)
    entry = _entry(steps=steps)
    draft = DatasetCollectionDraft(id="cap", name="cap", tables=[entry])
    session = MagicMock()
    session.info = {"collection_definition": draft, "collection_job_id": "cap"}
    session.get.return_value = SimpleNamespace(kind="duckdb", enabled=True, tenant_id="default")
    read = []
    native = external_sql.db_engine.for_each_batch

    def counting(*args, consume, **kwargs):
        return native(
            *args, consume=lambda batch: (read.append(batch.num_rows), consume(batch)), **kwargs
        )

    monkeypatch.setattr(external_sql.db_engine, "for_each_batch", counting)
    result = collection_jobs._run_preview(session, draft, entry.id, None, "cap", tmp_path)
    return result, sum(read)


def test_预览读够行数上限就收工_作业成功_标记不是整份(tmp_path, monkeypatch):

    from modules.data_platform.preview_store import read_page

    result, read = _large_preview(tmp_path, monkeypatch, rows=100_005, cap=1000)
    assert result["capped"] is True and result["complete"] is True
    assert result["available_rows"] == 1000 and result["total_rows"] is None
    assert result["has_more"] is False and len(result["rows"]) == 200

    assert 1000 < read < 100_005
    assert read_page(tmp_path, "cap", page=5)[0] == [{"amount": i} for i in range(800, 1000)]
    assert read_page(tmp_path, "cap", page=6)[0] == []


def test_行数刚好等于上限不算截断(tmp_path, monkeypatch):
    result, read = _large_preview(tmp_path, monkeypatch, rows=1000, cap=1000)
    assert result["capped"] is False and result["complete"] is True
    assert result["total_rows"] == result["available_rows"] == read == 1000


def test_少于上限的结果照旧完整(tmp_path, monkeypatch):
    result, _ = _large_preview(tmp_path, monkeypatch, rows=300, cap=1000)
    assert result["capped"] is False and result["total_rows"] == 300


def test_有准备步骤的预览不受上限限制_样本上算出的汇总是错的(tmp_path, monkeypatch):

    step = {
        "id": "double",
        "kind": "computed_column",
        "column": "doubled",
        "expression": "amount * 2",
        "type": "integer",
    }
    result, read = _large_preview(tmp_path, monkeypatch, rows=2500, cap=1000, steps=[step])
    assert read == 2500 and result["capped"] is False
    assert result["total_rows"] == result["available_rows"] == 2500
