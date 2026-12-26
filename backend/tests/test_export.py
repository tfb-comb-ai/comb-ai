from __future__ import annotations

import csv
import uuid
from collections.abc import Iterator
from decimal import Decimal
from pathlib import Path

import pytest
from pydantic import ValidationError
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.errors import AppError
from contracts.query import ExportRequest, NativeQueryRequest
from db.models import ExportJobRecord
from modules.cube_gateway import export
from modules.data_platform import downloads
from modules.governance.tokens import Principal

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    from core.settings import get_settings

    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT 1 FROM export_job LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as s:
        yield s
        s.rollback()


def _request(key: str | None = None) -> ExportRequest:
    return ExportRequest(
        query=NativeQueryRequest(
            model_id="valuation",
            view="report",
            query={
                "measures": ["report.metric_valuation_amount"],
                "dimensions": ["report.period"],
            },
        ),
        format="csv",
        idempotency_key=key,
    )


def _principal(actor: str = "analyst", *, tenant: str = "default") -> Principal:
    return Principal(
        actor_type="user",
        actor_id=actor,
        role="viewer",
        tenant_id=tenant,
        auth_version=3,
    )


def _submit(
    session: Session,
    request: ExportRequest,
    principal: Principal | None = None,
    **kwargs,
):
    principal = principal or _principal()
    return export.submit(
        session,
        request,
        tenant_id=principal.tenant_id,
        actor_type=principal.actor_type,
        requested_by=principal.actor_id,
        auth_version=principal.auth_version,
        **kwargs,
    )


def _get_job(session: Session, job_id: str, principal: Principal | None = None):
    principal = principal or _principal()
    return export.get_job(
        session,
        job_id,
        tenant_id=principal.tenant_id,
        actor_type=principal.actor_type,
        actor_id=principal.actor_id,
    )


def test_same_idempotency_key_returns_the_same_job(session: Session) -> None:

    key = f"k_{uuid.uuid4().hex[:8]}"
    first = _submit(session, _request(key))
    second = _submit(session, _request(key))
    session.commit()

    assert first.job_id == second.job_id
    session.execute(text("DELETE FROM export_job WHERE id = :i"), {"i": first.job_id})
    session.commit()


def test_idempotency_and_job_visibility_are_actor_scoped(session: Session) -> None:
    key = f"actor_{uuid.uuid4().hex[:8]}"
    alice = _principal("alice")
    bob = _principal("bob")

    alice_job = _submit(session, _request(key), alice)
    bob_job = _submit(session, _request(key), bob)

    assert alice_job.job_id != bob_job.job_id
    assert _get_job(session, alice_job.job_id, alice).job_id == alice_job.job_id
    with pytest.raises(AppError):
        _get_job(session, alice_job.job_id, bob)

    rows = session.query(ExportJobRecord).filter(
        ExportJobRecord.id.in_([alice_job.job_id, bob_job.job_id])
    )
    assert {(row.tenant_id, row.requested_by, row.auth_version) for row in rows} == {
        ("default", "alice", 3),
        ("default", "bob", 3),
    }
    rows.delete(synchronize_session=False)
    session.commit()


def test_jobs_without_idempotency_key_are_independent(session: Session) -> None:

    a = _submit(session, _request())
    b = _submit(session, _request())
    session.commit()

    assert a.job_id != b.job_id
    session.execute(
        text("DELETE FROM export_job WHERE id = ANY(:ids)"), {"ids": [a.job_id, b.job_id]}
    )
    session.commit()


def test_pending_job_has_no_download_url(session: Session) -> None:

    job = _submit(session, _request())
    session.commit()
    assert job.status == "pending"
    assert job.download_url is None

    session.execute(text("DELETE FROM export_job WHERE id = :i"), {"i": job.job_id})
    session.commit()


def test_unknown_job_raises_not_found(session: Session) -> None:
    with pytest.raises(AppError):
        _get_job(session, "exp_does_not_exist")


def test_claim_marks_running_and_does_not_hand_out_twice(session: Session) -> None:

    job = _submit(session, _request())
    session.commit()

    claimed = export.claim_next(session)
    assert claimed is not None
    assert claimed.status == "running"
    assert claimed.started_at is not None
    session.commit()

    again = export.claim_next(session)
    assert again is None or again.id != claimed.id
    session.rollback()

    session.execute(text("DELETE FROM export_job WHERE id = :i"), {"i": job.job_id})
    session.commit()


def test_claim_returns_none_on_empty_queue(session: Session) -> None:
    session.execute(text("DELETE FROM export_job WHERE status = 'pending'"))
    session.commit()
    assert export.claim_next(session) is None


def test_csv_export_keeps_full_decimal_precision(tmp_path: Path) -> None:

    exact = "245696148.208605"
    sql = f"SELECT CAST('{exact}' AS DECIMAL(38,6)) AS amount"

    name, rows = export.write_result(
        sql=sql, params={}, export_root=tmp_path, job_id="exp_precision", fmt="csv"
    )

    assert rows == 1
    with (tmp_path / name).open(newline="", encoding="utf-8") as fh:
        written = next(csv.DictReader(fh))["amount"]
    assert written == exact, f"精度在导出时丢了：{written} != {exact}"
    assert Decimal(written) == Decimal(exact)


def test_parquet_export_roundtrips_decimal(tmp_path: Path) -> None:

    import duckdb

    exact = Decimal("123456789.123456")
    sql = f"SELECT CAST('{exact}' AS DECIMAL(38,6)) AS amount"
    name, _ = export.write_result(
        sql=sql, params={}, export_root=tmp_path, job_id="exp_pq", fmt="parquet"
    )

    path = str(tmp_path / name).replace("'", "''")
    conn = duckdb.connect()
    try:
        value = conn.execute(f"SELECT amount FROM read_parquet('{path}')").fetchone()
    finally:
        conn.close()
    assert value is not None
    assert isinstance(value[0], Decimal)
    assert value[0] == exact


def test_partial_file_is_never_visible_under_the_final_name(tmp_path: Path) -> None:

    name, _ = export.write_result(
        sql="SELECT 1 AS n", params={}, export_root=tmp_path, job_id="exp_atomic", fmt="csv"
    )
    leftovers = [p.name for p in tmp_path.iterdir() if p.name.startswith(".")]
    assert not leftovers, f"临时文件没清掉: {leftovers}"
    assert (tmp_path / name).is_file()


def test_rewriting_the_same_job_overwrites_cleanly(tmp_path: Path) -> None:

    for _ in range(2):
        name, rows = export.write_result(
            sql="SELECT 1 AS n", params={}, export_root=tmp_path, job_id="exp_twice", fmt="csv"
        )
        assert rows == 1
    assert (tmp_path / name).is_file()


def test_purge_deletes_the_file_but_keeps_the_record_as_expired(
    session: Session, tmp_path: Path
) -> None:

    job = _submit(session, _request())
    session.commit()

    name, _ = export.write_result(
        sql="SELECT 1 AS n", params={}, export_root=tmp_path, job_id=job.job_id, fmt="csv"
    )
    export.mark_done(
        session,
        job.job_id,
        export.ExportOutput(file_name=name, row_count=1, version_id="v20260901T120000000"),
    )

    session.execute(
        text("UPDATE export_job SET finished_at = now() - interval '48 hours' WHERE id = :i"),
        {"i": job.job_id},
    )
    session.commit()

    result = downloads.purge(session, export_root=tmp_path, ttl_hours=24)
    session.commit()

    assert job.job_id in result["expired"]
    assert not (tmp_path / name).exists(), "文件没删，磁盘会被攒满"
    record = session.get(ExportJobRecord, job.job_id)
    assert record is not None and record.status == "expired"
    session.delete(record)
    session.commit()


def test_done_exports_record_their_file_size(session: Session, tmp_path: Path) -> None:

    job = _submit(session, _request())
    session.commit()
    export.mark_done(
        session,
        job.job_id,
        export.ExportOutput(
            file_name="x.csv", row_count=1, version_id="v20260901T120000000", size_bytes=42
        ),
    )
    session.commit()
    record = session.get(ExportJobRecord, job.job_id, populate_existing=True)
    assert record is not None and record.size_bytes == 42
    session.delete(record)
    session.commit()


def test_purge_keeps_jobs_inside_the_retention_window(session: Session, tmp_path: Path) -> None:
    job = _submit(session, _request())
    session.commit()

    result = downloads.purge(session, export_root=tmp_path, ttl_hours=24)
    session.commit()
    assert job.job_id not in result["expired"] + result["removed"]

    session.execute(text("DELETE FROM export_job WHERE id = :i"), {"i": job.job_id})
    session.commit()


def test_bad_format_in_database_fails_loudly() -> None:

    assert export.parse_format("csv") == "csv"
    with pytest.raises(AppError, match="不支持的导出格式"):
        export.parse_format("xlsx")


def test_bad_status_in_database_fails_loudly() -> None:
    assert export.parse_status("done") == "done"
    with pytest.raises(AppError, match="未知的导出任务状态"):
        export.parse_status("halfway")


def test_stored_query_is_revalidated_not_trusted() -> None:

    record = ExportJobRecord(
        id="x",
        query={"model_id": "m", "view": "v", "query": {"measures": ["v.total"]}},
        format="csv",
        status="pending",
    )
    assert export.query_of(record).query.measures == ["v.total"]

    broken = ExportJobRecord(id="y", query={"nope": 1}, format="csv", status="pending")
    with pytest.raises(ValidationError):
        export.query_of(broken)


def test_idempotent_retry_does_not_resolve_a_new_snapshot(session: Session) -> None:
    request = _request(key="cube_freeze_" + uuid.uuid4().hex)
    calls = []

    def freeze(session: Session, query: NativeQueryRequest) -> NativeQueryRequest:
        calls.append(query)
        return query.model_copy(update={"release_id": "release-1", "snapshot_set_id": "a" * 64})

    first = _submit(session, request, freeze=freeze)
    second = _submit(session, request, freeze=freeze)
    assert first.job_id == second.job_id
    assert len(calls) == 1
    assert session.get(ExportJobRecord, first.job_id).query["snapshot_set_id"] == "a" * 64


def test_export_rejects_post_processing():

    from pydantic import ValidationError

    with pytest.raises(ValidationError, match="后处理"):
        ExportRequest(
            query=NativeQueryRequest.model_validate(
                {
                    "model_id": "m",
                    "view": "v",
                    "query": {"measures": ["v.amt"], "limit": 10},
                    "post": {"calculations": [{"name": "x_c0", "sql": "1"}]},
                }
            )
        )


@pytest.mark.parametrize("locale", ["en", "ja", "ko", "fr", "de", "es", "pt-BR"])
def test_export_freezes_locale_and_headers_before_queueing(session: Session, locale: str) -> None:
    request = ExportRequest.model_validate(
        {
            **_request().model_dump(mode="json"),
            "locale": locale,
            "header_mode": "localized",
        }
    )
    calls = []

    def freeze_headers(session, query, locale):
        calls.append((query.release_id, locale))
        return {"report.period": "Period", "report.metric_valuation_amount": "Valuation amount"}

    def freeze(session, query):
        return query.model_copy(update={"release_id": "release-1", "snapshot_set_id": "a" * 64})

    job = _submit(session, request, freeze=freeze, freeze_headers=freeze_headers)
    record = session.get(ExportJobRecord, job.job_id)
    assert record.locale == locale
    assert record.headers["report.metric_valuation_amount"] == "Valuation amount"
    assert calls == [("release-1", locale)]
    assert export.query_of(record).release_id == "release-1"


def test_raw_export_keeps_machine_headers_even_when_a_locale_is_set(session: Session) -> None:
    request = ExportRequest.model_validate({**_request().model_dump(mode="json"), "locale": "en"})
    job = _submit(session, request)
    record = session.get(ExportJobRecord, job.job_id)
    assert record.locale == "en"
    assert record.headers == {}
