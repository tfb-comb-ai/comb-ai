from __future__ import annotations

import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.errors import AppError, GoneError, InvalidRequestError
from db.models import ExportJobRecord
from modules.cube_gateway import export
from modules.data_platform import downloads

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    from core.settings import get_settings

    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT kind FROM export_job LIMIT 0"))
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


def _owner(name: str | None = None) -> downloads.Owner:
    return downloads.Owner(
        tenant_id="default",
        actor_type="user",
        actor_id=name or "dl_" + uuid.uuid4().hex[:10],
        auth_version=0,
    )


def _submit(session: Session, owner: downloads.Owner, content: bytes = b'{"a": 1}') -> str:
    record = downloads.submit(
        session,
        owner=owner,
        kind="workflow",
        title="APM 估值取数（新版）.workflow.json",
        fmt="json",
        content=content,
    )
    session.commit()
    return record.id


def _drain(session: Session, export_root: Path) -> None:

    while (record := downloads.claim_inline(session)) is not None:
        downloads.materialize(session, record, export_root)
        session.commit()


def test_api_only_records_the_content_and_the_scheduler_writes_the_file(
    session: Session, tmp_path: Path
) -> None:
    owner = _owner()
    download_id = _submit(session, owner)
    record = session.get(ExportJobRecord, download_id)
    assert record is not None and record.status == "pending"
    assert record.content == b'{"a": 1}' and record.file_name is None
    assert not any(tmp_path.iterdir()), "提交时就写了盘：api 的数据卷是只读的，上容器就炸"

    _drain(session, tmp_path)
    session.refresh(record)
    assert record.status == "done"
    assert record.content is None, "落盘后还留在库里，PG 会被文件撑大"
    assert record.size_bytes == len(b'{"a": 1}')
    assert (tmp_path / record.file_name).read_bytes() == b'{"a": 1}'
    assert downloads.file_of(record, tmp_path) == tmp_path / record.file_name


def test_content_over_the_inline_limit_is_rejected(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(downloads, "MAX_INLINE_BYTES", 4)
    with pytest.raises(InvalidRequestError):
        downloads.submit(
            session, owner=_owner(), kind="client_file", title="x.csv", fmt="csv", content=b"12345"
        )


def test_expired_files_are_removed_but_the_record_stays(session: Session, tmp_path: Path) -> None:
    owner = _owner()
    download_id = _submit(session, owner)
    _drain(session, tmp_path)
    record = session.get(ExportJobRecord, download_id)
    assert record is not None and record.file_name
    path = tmp_path / record.file_name
    session.execute(
        text("UPDATE export_job SET finished_at = now() - interval '48 hours' WHERE id = :i"),
        {"i": download_id},
    )
    session.commit()

    downloads.purge(session, export_root=tmp_path, ttl_hours=24)
    session.commit()

    session.refresh(record)
    assert not path.exists(), "文件没删，磁盘会被攒满"
    assert record.status == "expired", "记录要永久保留：下载中心是一份历史"
    with pytest.raises(GoneError):
        downloads.file_of(record, tmp_path)
    assert downloads.page(session, owner).items[0].status == "expired"


def test_deleted_records_disappear_and_the_scheduler_removes_file_and_row(
    session: Session, tmp_path: Path
) -> None:
    owner = _owner()
    download_id = _submit(session, owner)
    _drain(session, tmp_path)
    record = session.get(ExportJobRecord, download_id)
    assert record is not None
    path = tmp_path / str(record.file_name)

    downloads.request_delete(session, owner, download_id)
    session.commit()
    assert downloads.page(session, owner).total == 0
    assert path.exists(), "api 删了文件：它不该碰数据卷"

    downloads.purge(session, export_root=tmp_path, ttl_hours=24)
    session.commit()
    assert not path.exists()
    assert session.get(ExportJobRecord, download_id) is None


def test_everyone_only_sees_their_own_downloads(session: Session, tmp_path: Path) -> None:
    alice, bob = _owner(), _owner()
    mine = _submit(session, alice)
    _submit(session, bob)

    page = downloads.page(session, alice)
    assert [item.id for item in page.items] == [mine]
    with pytest.raises(AppError) as caught:
        downloads.owned(session, bob, mine)
    assert caught.value.http_status == 404, "别人的记录要像不存在一样，不能回 403 承认它存在"


def test_query_export_worker_does_not_take_other_kinds(session: Session, tmp_path: Path) -> None:
    owner = _owner()
    download_id = _submit(session, owner)

    claimed = []
    while (record := export.claim_next(session)) is not None:
        claimed.append(record.id)
    session.rollback()
    assert download_id not in claimed, "查询导出的执行器拿到了工作流文件，会按查询去跑它"


def test_scheduler_writes_files_and_records_why_generation_failed(
    session: Session, tmp_path: Path
) -> None:

    from types import SimpleNamespace

    from apps.scheduler.main import SchedulerApp

    owner = _owner()
    ok = _submit(session, owner)
    broken = downloads.submit(
        session,
        owner=owner,
        kind="table_data",
        title="missing.parquet",
        fmt="parquet",
        request={"dataset_id": "missing_" + uuid.uuid4().hex[:8], "version_id": "v"},
    )
    session.commit()

    app = SimpleNamespace(
        settings=SimpleNamespace(export_root=tmp_path),
        session_factory=sessionmaker(bind=session.get_bind(), expire_on_commit=False),
    )
    SchedulerApp.drain_downloads(app)  # type: ignore[arg-type]

    done = session.get(ExportJobRecord, ok, populate_existing=True)
    failed = session.get(ExportJobRecord, broken.id, populate_existing=True)
    assert done is not None and done.status == "done"
    assert (tmp_path / str(done.file_name)).is_file()
    assert failed is not None and failed.status == "failed" and failed.error


def test_同一份导出还没生成好_再提交就用那一份(session: Session) -> None:

    owner = _owner()
    request = {"space_id": "s1", "items": [{"kind": "collection", "id": "sales"}]}

    def submit(who: downloads.Owner, body: dict) -> str:
        return downloads.submit(
            session, owner=who, kind="factory_package", title="包.zip", fmt="zip", request=body
        ).id

    first = submit(owner, request)
    assert submit(owner, dict(request)) == first
    assert submit(owner, {**request, "items": []}) != first, "请求不一样是另一份"
    assert submit(_owner(), request) != first, "别人的是别人的"
    record = session.get(downloads.ExportJobRecord, first)
    record.status = "done"
    session.flush()
    assert submit(owner, request) != first, "生成好了再导出是新的一份"
