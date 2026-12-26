from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import Engine, create_engine, select, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.dataset import RetentionPolicy
from contracts.errors import AppError, ConflictError
from contracts.version import VersionStatus, make_version_id
from core.settings import get_settings
from db.models import DataVersion
from modules.data_platform import versioning
from modules.data_platform.storage import VersionLayout

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT 1 FROM data_version LIMIT 0"))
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


@pytest.fixture
def source_id(engine: Engine) -> Iterator[str]:
    sid = f"src_{uuid.uuid4().hex[:8]}"
    with engine.begin() as conn:
        conn.execute(
            text("""
                INSERT INTO table_asset
                    (id, name, description, table_name, primary_key, columns,
                     retention, enabled)
                VALUES (:id, '测试数据集', '', 't', '["id"]',
                        '[{"column": "id", "type": "string", "nullable": false}]',
                        '{}', true)
            """),
            {"id": sid},
        )
    yield sid
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM table_asset WHERE id = :id"), {"id": sid})


def _layout(tmp_path: Path, source_id: str, moment: datetime) -> VersionLayout:
    layout = VersionLayout(tmp_path, source_id, make_version_id(moment))
    layout.ensure_directory()
    return layout


def _backdate(session: Session, source_id: str, version_id: str, moment: datetime) -> None:

    session.execute(
        text("UPDATE data_version SET created_at = :ts WHERE source_id = :s AND version_id = :v"),
        {"ts": moment, "s": source_id, "v": version_id},
    )


def test_building_version_is_invisible_to_readers(
    session: Session, source_id: str, tmp_path: Path
) -> None:

    layout = _layout(tmp_path, source_id, datetime(2026, 9, 1, 10, tzinfo=timezone.utc))
    versioning.begin_version(session, source_id=source_id, layout=layout)
    session.commit()

    with pytest.raises(AppError, match="还没有可用版本"):
        versioning.current_version(session, source_id)


def test_publish_makes_version_current(session: Session, source_id: str, tmp_path: Path) -> None:
    layout = _layout(tmp_path, source_id, datetime(2026, 9, 1, 10, tzinfo=timezone.utc))
    versioning.begin_version(session, source_id=source_id, layout=layout)
    versioning.publish_version(
        session, source_id=source_id, version_id=layout.version_id, row_counts={"t": 42}
    )
    session.commit()

    ref = versioning.current_version(session, source_id)
    assert ref.version_id == layout.version_id
    assert ref.status is VersionStatus.READY
    assert ref.is_current


def test_publishing_new_version_switches_current(
    session: Session, source_id: str, tmp_path: Path
) -> None:

    first = _layout(tmp_path, source_id, datetime(2026, 9, 1, 10, tzinfo=timezone.utc))
    versioning.begin_version(session, source_id=source_id, layout=first)
    versioning.publish_version(
        session, source_id=source_id, version_id=first.version_id, row_counts={"t": 1}
    )
    session.commit()

    second = _layout(tmp_path, source_id, datetime(2026, 9, 1, 18, tzinfo=timezone.utc))
    versioning.begin_version(session, source_id=source_id, layout=second)
    versioning.publish_version(
        session, source_id=source_id, version_id=second.version_id, row_counts={"t": 2}
    )
    session.commit()

    assert versioning.current_version(session, source_id).version_id == second.version_id
    currents = (
        session.query(DataVersion)
        .filter(DataVersion.source_id == source_id, DataVersion.is_current.is_(True))
        .count()
    )
    assert currents == 1


def test_failed_version_leaves_current_untouched(
    session: Session, source_id: str, tmp_path: Path
) -> None:

    good = _layout(tmp_path, source_id, datetime(2026, 9, 1, 10, tzinfo=timezone.utc))
    versioning.begin_version(session, source_id=source_id, layout=good)
    versioning.publish_version(
        session, source_id=source_id, version_id=good.version_id, row_counts={"t": 1}
    )
    session.commit()

    bad = _layout(tmp_path, source_id, datetime(2026, 9, 1, 20, tzinfo=timezone.utc))
    versioning.begin_version(session, source_id=source_id, layout=bad)
    versioning.fail_version(session, source_id=source_id, version_id=bad.version_id)
    session.commit()

    assert versioning.current_version(session, source_id).version_id == good.version_id


def test_resolve_explicit_version(session: Session, source_id: str, tmp_path: Path) -> None:
    old = _layout(tmp_path, source_id, datetime(2026, 7, 1, 10, tzinfo=timezone.utc))
    new = _layout(tmp_path, source_id, datetime(2026, 9, 1, 10, tzinfo=timezone.utc))
    for layout in (old, new):
        versioning.begin_version(session, source_id=source_id, layout=layout)
        versioning.publish_version(
            session, source_id=source_id, version_id=layout.version_id, row_counts={"t": 1}
        )
    session.commit()

    assert versioning.resolve_version(session, source_id, None).version_id == new.version_id
    assert (
        versioning.resolve_version(session, source_id, old.version_id).version_id == old.version_id
    )


def test_resolve_asof_picks_last_version_before_moment(
    session: Session, source_id: str, tmp_path: Path
) -> None:

    moments = [
        datetime(2026, 7, 15, 10, tzinfo=timezone.utc),
        datetime(2026, 8, 20, 10, tzinfo=timezone.utc),
    ]
    layouts = [_layout(tmp_path, source_id, m) for m in moments]
    for layout in layouts:
        versioning.begin_version(session, source_id=source_id, layout=layout)
        versioning.publish_version(
            session, source_id=source_id, version_id=layout.version_id, row_counts={"t": 1}
        )
    session.commit()
    for layout, moment in zip(layouts, moments, strict=True):
        _backdate(session, source_id, layout.version_id, moment)
    session.commit()

    ref = versioning.resolve_version(session, source_id, "asof:2026-07-31")
    assert ref.version_id == layouts[0].version_id, "应取 7 月 31 日之前最后一个版本"


def test_resolve_unknown_version_raises(session: Session, source_id: str) -> None:
    with pytest.raises(AppError, match="不存在或不可用"):
        versioning.resolve_version(session, source_id, "v20200101T000000000")
    with pytest.raises(AppError, match="无法识别"):
        versioning.resolve_version(session, source_id, "not-a-version")


def test_purge_deletes_files_and_protects_current(
    session: Session, source_id: str, tmp_path: Path
) -> None:

    now = datetime(2026, 9, 1, 12, tzinfo=timezone.utc)
    moments = [now - timedelta(days=days) for days in (400, 300, 200, 0)]
    layouts = []
    for moment in moments:
        layout = _layout(tmp_path, source_id, moment)
        (layout.directory / "t.parquet").write_bytes(b"x")
        versioning.begin_version(session, source_id=source_id, layout=layout)
        versioning.publish_version(
            session, source_id=source_id, version_id=layout.version_id, row_counts={"t": 1}
        )
        layouts.append(layout)
    session.commit()
    for layout, moment in zip(layouts, moments, strict=True):
        _backdate(session, source_id, layout.version_id, moment)
    session.commit()

    deleted = versioning.purge_expired(
        session,
        source_id=source_id,
        policy=RetentionPolicy(keep_all_days=7, keep_daily_days=90, keep_monthly_months=6),
        root=tmp_path,
        now=now,
    )
    session.commit()

    purged = {c.version_id for c in deleted}
    assert layouts[-1].version_id not in purged, "当前版本不能删"
    assert layouts[-1].directory.exists()
    assert not layouts[0].directory.exists(), "过期版本的目录应被真正删除"


def test_purge_respects_grace_period(session: Session, source_id: str, tmp_path: Path) -> None:

    fresh = _layout(tmp_path, source_id, datetime(2020, 1, 1, tzinfo=timezone.utc))
    (fresh.directory / "t.parquet").write_bytes(b"x")
    versioning.begin_version(session, source_id=source_id, layout=fresh)
    session.commit()

    deleted = versioning.purge_expired(
        session,
        source_id=source_id,
        policy=RetentionPolicy(),
        root=tmp_path,
        now=datetime.now(timezone.utc),
    )
    assert fresh.version_id not in {c.version_id for c in deleted}, "宽限期内的版本不应被删"
    assert fresh.directory.exists()


def test_purge_removes_stale_building_leftovers(
    session: Session, source_id: str, tmp_path: Path
) -> None:

    orphan = _layout(tmp_path, source_id, datetime(2026, 1, 1, tzinfo=timezone.utc))
    (orphan.directory / "t.parquet").write_bytes(b"x")
    versioning.begin_version(session, source_id=source_id, layout=orphan)
    session.commit()
    _backdate(
        session,
        source_id,
        orphan.version_id,
        datetime.now(timezone.utc) - timedelta(hours=3),
    )
    session.commit()

    deleted = versioning.purge_expired(
        session,
        source_id=source_id,
        policy=RetentionPolicy(),
        root=tmp_path,
        now=datetime.now(timezone.utc),
    )
    candidate = next(c for c in deleted if c.version_id == orphan.version_id)
    assert candidate.reason == "orphan"

    assert candidate.bytes_reclaimable > 0
    assert not orphan.directory.exists()


def _publish(session: Session, source_id: str, tmp_path: Path, moment: datetime) -> str:
    layout = _layout(tmp_path, source_id, moment)
    versioning.begin_version(session, source_id=source_id, layout=layout)
    versioning.publish_version(
        session, source_id=source_id, version_id=layout.version_id, row_counts={"t": 10}
    )
    session.commit()
    return layout.version_id


def test_activate_switches_current_to_an_older_version(
    session: Session, source_id: str, tmp_path: Path
) -> None:

    first = _publish(session, source_id, tmp_path, datetime(2026, 9, 1, 10, tzinfo=timezone.utc))
    second = _publish(session, source_id, tmp_path, datetime(2026, 9, 1, 11, tzinfo=timezone.utc))
    assert versioning.current_version(session, source_id).version_id == second

    ref = versioning.activate_version(session, source_id=source_id, version_id=first)
    session.commit()

    assert ref.version_id == first
    assert versioning.current_version(session, source_id).version_id == first

    rows = (
        session.execute(
            select(DataVersion).where(
                DataVersion.source_id == source_id, DataVersion.is_current.is_(True)
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1


def test_activate_refuses_non_ready_versions(
    session: Session, source_id: str, tmp_path: Path
) -> None:

    _publish(session, source_id, tmp_path, datetime(2026, 9, 1, 10, tzinfo=timezone.utc))
    layout = _layout(tmp_path, source_id, datetime(2026, 9, 1, 12, tzinfo=timezone.utc))
    versioning.begin_version(session, source_id=source_id, layout=layout)
    versioning.fail_version(session, source_id=source_id, version_id=layout.version_id)
    session.commit()

    with pytest.raises(ConflictError, match="只有 ready"):
        versioning.activate_version(session, source_id=source_id, version_id=layout.version_id)

    assert versioning.current_version(session, source_id) is not None


def test_activate_rejects_unknown_version(session: Session, source_id: str) -> None:
    with pytest.raises(AppError):
        versioning.activate_version(session, source_id=source_id, version_id="v20990101T000000000")


def _published(
    session: Session, source_id: str, tmp_path: Path, moment: datetime, size: int = 1024
):

    layout = _layout(tmp_path, source_id, moment)
    (layout.directory / "t.parquet").write_bytes(b"x" * size)
    versioning.begin_version(session, source_id=source_id, layout=layout)
    versioning.publish_version(
        session, source_id=source_id, version_id=layout.version_id, row_counts={"t": 1}
    )
    return layout


def test_plan_purge_does_not_delete_anything(
    session: Session, source_id: str, tmp_path: Path
) -> None:

    now = datetime(2026, 9, 1, 12, tzinfo=timezone.utc)
    moments = [now - timedelta(days=d) for d in (400, 0)]
    layouts = [_published(session, source_id, tmp_path, m) for m in moments]
    session.commit()
    for layout, moment in zip(layouts, moments, strict=True):
        _backdate(session, source_id, layout.version_id, moment)
    session.commit()

    policy = RetentionPolicy(keep_all_days=7, keep_daily_days=90, keep_monthly_months=6)
    plan = versioning.plan_purge(
        session, source_id=source_id, policy=policy, root=tmp_path, now=now
    )

    assert plan, "老版本应当出现在清理清单里"
    assert all(layout.directory.exists() for layout in layouts), "预览不能删任何目录"
    assert all(c.bytes_reclaimable > 0 for c in plan), "要报出能释放多少，页面靠它显示"


def test_plan_and_purge_agree(session: Session, source_id: str, tmp_path: Path) -> None:

    now = datetime(2026, 9, 1, 12, tzinfo=timezone.utc)
    moments = [now - timedelta(days=d) for d in (400, 300, 0)]
    layouts = [_published(session, source_id, tmp_path, m) for m in moments]
    session.commit()
    for layout, moment in zip(layouts, moments, strict=True):
        _backdate(session, source_id, layout.version_id, moment)
    session.commit()

    policy = RetentionPolicy(keep_all_days=7, keep_daily_days=90, keep_monthly_months=6)
    planned = versioning.plan_purge(
        session, source_id=source_id, policy=policy, root=tmp_path, now=now
    )
    actual = versioning.purge_expired(
        session, source_id=source_id, policy=policy, root=tmp_path, now=now
    )

    assert [c.version_id for c in planned] == [c.version_id for c in actual]


def test_delete_version_frees_space(session: Session, source_id: str, tmp_path: Path) -> None:
    now = datetime(2026, 9, 1, 12, tzinfo=timezone.utc)
    old = _published(session, source_id, tmp_path, now - timedelta(days=30), size=4096)
    _published(session, source_id, tmp_path, now)
    session.commit()

    result = versioning.delete_version(
        session, source_id=source_id, version_id=old.version_id, root=tmp_path
    )

    assert result.bytes_reclaimable >= 4096
    assert result.reason == "manual"
    assert not old.directory.exists()


def test_delete_version_refuses_current(session: Session, source_id: str, tmp_path: Path) -> None:

    now = datetime(2026, 9, 1, 12, tzinfo=timezone.utc)
    _published(session, source_id, tmp_path, now - timedelta(days=30))
    current = _published(session, source_id, tmp_path, now)
    session.commit()

    with pytest.raises(AppError, match="当前版本"):
        versioning.delete_version(
            session, source_id=source_id, version_id=current.version_id, root=tmp_path
        )
    assert current.directory.exists()


def test_delete_version_refuses_last_remaining(
    session: Session, source_id: str, tmp_path: Path
) -> None:

    now = datetime(2026, 9, 1, 12, tzinfo=timezone.utc)
    only = _published(session, source_id, tmp_path, now)
    session.commit()

    session.execute(
        text("UPDATE data_version SET is_current = false WHERE source_id = :s"),
        {"s": source_id},
    )
    session.commit()

    with pytest.raises(AppError, match="唯一可用版本"):
        versioning.delete_version(
            session, source_id=source_id, version_id=only.version_id, root=tmp_path
        )
    assert only.directory.exists()


def test_delete_version_unknown_id(session: Session, source_id: str, tmp_path: Path) -> None:
    with pytest.raises(AppError, match="不存在"):
        versioning.delete_version(
            session, source_id=source_id, version_id="v20260101T000000000", root=tmp_path
        )
