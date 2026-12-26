from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from contracts.dataset import RetentionPolicy
from contracts.errors import ConflictError
from db.models import DataVersion
from modules.data_platform import version_references as refs
from modules.data_platform import versioning
from tests import test_data_platform_versioning as fixtures

engine = fixtures.engine
session = fixtures.session


@pytest.fixture
def source_id(engine, session):
    generator = fixtures.source_id.__wrapped__(engine)
    identifier = next(generator)
    try:
        yield identifier
    finally:
        session.rollback()
        next(generator, None)


pytestmark = pytest.mark.integration


def versions(session: Session, source_id: str, root: Path) -> None:
    for index in range(3):
        path = root / source_id / f"v{index}"
        path.mkdir(parents=True)
        (path / "part.parquet").write_bytes(b"data")
        session.add(
            DataVersion(
                source_id=source_id,
                version_id=f"v{index}",
                path=str(path),
                status="ready",
                is_current=index == 2,
                created_at=datetime.now(timezone.utc) - timedelta(days=30 - index),
            )
        )
    session.commit()


def test_pin_blocks_manual_and_automatic_gc(session, source_id, tmp_path):
    from contracts.semantic_model import SemanticModelDraft, SemanticModelSave
    from modules.semantic_models import service as models

    versions(session, source_id, tmp_path)

    model = f"pin_{source_id}"
    models.save_model(session, SemanticModelSave(draft=SemanticModelDraft(id=model, name="钉住")))
    refs.acquire(session, [(source_id, "v0")], kind="publication", owner_id=model)
    session.commit()
    assert [
        candidate.version_id
        for candidate in (
            versioning.plan_purge(
                session,
                source_id=source_id,
                root=tmp_path,
                policy=RetentionPolicy(keep_all_days=0, keep_daily_days=0, keep_monthly_months=0),
            )
        )
    ] == ["v1"]
    with pytest.raises(ConflictError, match="引用"):
        versioning.delete_version(session, source_id=source_id, version_id="v0", root=tmp_path)
    from modules.data_platform import repository

    with pytest.raises(ConflictError, match="引用"):
        repository.delete_dataset(session, source_id)
    refs.release(session, kind="publication", owner_id=model)
    versioning.delete_version(session, source_id=source_id, version_id="v0", root=tmp_path)
    assert not (tmp_path / source_id / "v0").exists()
    session.execute(text("delete from semantic_model where id = :id"), {"id": model})
    session.commit()


def test_expired_lease_does_not_hold_files(session, source_id, tmp_path):
    versions(session, source_id, tmp_path)
    refs.acquire(session, [(source_id, "v0")], kind="query", owner_id="dead-worker", ttl_seconds=-1)
    versioning.delete_version(session, source_id=source_id, version_id="v0", root=tmp_path)
    with pytest.raises(ConflictError):
        refs.acquire(session, [(source_id, "v0")], kind="query", owner_id="late")


def test_failed_delete_remains_retryable(session, source_id, tmp_path):
    versions(session, source_id, tmp_path)
    with (
        patch(
            "modules.data_platform.versioning.shutil.rmtree", side_effect=OSError("disk failure")
        ),
        pytest.raises(OSError),
    ):
        versioning.delete_version(session, source_id=source_id, version_id="v0", root=tmp_path)
    assert (
        session.scalar(
            text("SELECT status FROM data_version WHERE source_id=:s AND version_id='v0'"),
            {"s": source_id},
        )
        == "ready"
    )
    versioning.delete_version(session, source_id=source_id, version_id="v0", root=tmp_path)
    assert not (tmp_path / source_id / "v0").exists()


def test_path_escape_is_rejected(session, source_id, tmp_path):
    versions(session, source_id, tmp_path)
    with pytest.raises(ConflictError, match="根目录"):
        versioning.delete_version(
            session, source_id=source_id, version_id="v0", root=tmp_path / "other"
        )
    assert (tmp_path / source_id / "v0").exists()


def test_gc_lock_excludes_new_lease_transaction(session, engine, source_id, tmp_path):
    versions(session, source_id, tmp_path)
    refs.acquire(session, [(source_id, "v0")], kind="query", owner_id="reader", ttl_seconds=10)
    with engine.begin() as conn:
        acquired = conn.scalar(
            text("SELECT pg_try_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"version-gc:{source_id}"},
        )
        assert acquired is False
    session.commit()
    with engine.begin() as conn:
        assert (
            conn.scalar(
                text("SELECT pg_try_advisory_xact_lock(hashtextextended(:key, 0))"),
                {"key": f"version-gc:{source_id}"},
            )
            is True
        )


def test_building_version_is_not_orphan_while_writer_holds_lock(
    session, engine, source_id, tmp_path
):
    versions(session, source_id, tmp_path)
    session.execute(
        text("UPDATE data_version SET status='building' WHERE source_id=:s AND version_id='v0'"),
        {"s": source_id},
    )
    session.commit()
    with engine.begin() as writer:
        writer.execute(
            text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": f"dataset:{source_id}"}
        )
        candidates = versioning.plan_purge(
            session,
            source_id=source_id,
            root=tmp_path,
            policy=RetentionPolicy(keep_all_days=0, keep_daily_days=0, keep_monthly_months=0),
        )
        assert "v0" not in [item.version_id for item in candidates]
        with pytest.raises(ConflictError, match="写入"):
            versioning.delete_version(session, source_id=source_id, version_id="v0", root=tmp_path)


def test_export_pin_lives_until_job_terminal(session, source_id, tmp_path):
    from db.models import ExportJobRecord

    versions(session, source_id, tmp_path)
    job = ExportJobRecord(id=f"exp_{source_id}", query={}, format="csv", status="pending")
    session.add(job)
    session.flush()
    refs.acquire(session, [(source_id, "v0")], kind="export", owner_id=job.id)
    assert "v0" in refs.protected(session, source_id, now=datetime.now(timezone.utc))
    job.status = "running"
    session.flush()
    assert "v0" in refs.protected(session, source_id, now=datetime.now(timezone.utc))
    job.status = "done"
    session.flush()
    assert "v0" not in refs.protected(session, source_id, now=datetime.now(timezone.utc))
    session.delete(job)


def test_releasing_publication_preserves_explicit_retention(session, source_id, tmp_path):
    versions(session, source_id, tmp_path)
    refs.acquire(
        session, [(source_id, "v0"), (source_id, "v1")], kind="publication", owner_id="model"
    )
    refs.acquire(session, [(source_id, "v0")], kind="retained", owner_id="audit")
    refs.release(session, kind="publication", owner_id="model")
    assert refs.protected(session, source_id, now=datetime.now(timezone.utc)) == {"v0"}


def test_orphan_locks_are_released_and_holders_are_named(session, source_id, tmp_path):

    from contracts.semantic_model import SemanticModelDraft, SemanticModelSave
    from db.models import SemanticModel
    from modules.semantic_models import service as models

    versions(session, source_id, tmp_path)
    model_id = f"refs_{source_id}"[:120]
    models.save_model(
        session,
        SemanticModelSave(draft=SemanticModelDraft(id=model_id, name="锁住表的模型")),
    )
    session.execute(
        text("update semantic_model set deleted_at = now() where id = :id"), {"id": model_id}
    )
    refs.acquire(session, [(source_id, "v0")], kind="publication", owner_id=model_id)
    refs.acquire(session, [(source_id, "v1")], kind="report", owner_id="report-long-gone")
    refs.acquire(session, [(source_id, "v1")], kind="publication", owner_id="model-long-gone")
    refs.acquire(session, [(source_id, "v2")], kind="query", owner_id="q", ttl_seconds=600)
    try:
        assert refs.release_orphans(session, source_id) == 2
        now = datetime.now(timezone.utc)
        assert refs.protected(session, source_id, now=now) == {"v0", "v2"}
        named = refs.holders(session, source_id, now=now)
        assert "语义模型「锁住表的模型」的发布（在回收站里，彻底删除后释放）" in named
        assert "进行中的查询（到期后自动释放）" in named
        assert not any("long-gone" in item for item in named)
    finally:
        session.rollback()
        session.execute(
            text("delete from version_reference where source_id = :s"), {"s": source_id}
        )
        session.query(SemanticModel).filter(SemanticModel.id == model_id).delete()
        session.commit()


def test_query_renewal_never_waits_on_the_dataset_lock(session, source_id, tmp_path):

    import threading

    from db.version_references import VersionReference

    versions(session, source_id, tmp_path)
    pair = [(source_id, "v2")]
    refs.renew(session, pair, kind="query", owner_id="artifact-a", ttl_seconds=86400)
    session.rollback()
    assert session.get(VersionReference, (source_id, "v2", "query", "artifact-a")) is not None

    with Session(session.get_bind()) as holder, holder.begin():
        refs.lock_versions(holder, [source_id])
        done: list[bool] = []

        def query() -> None:
            with Session(session.get_bind()) as other:
                refs.renew(other, pair, kind="query", owner_id="artifact-a", ttl_seconds=86400)
                other.commit()
                done.append(True)

        worker = threading.Thread(target=query, daemon=True)
        worker.start()
        worker.join(timeout=3)
        assert done, "引用还新，查询却排在了数据集锁上"
    worker.join(timeout=10)

    session.execute(
        text(
            "UPDATE version_reference SET expires_at = now() + interval '1 hour' "
            "WHERE source_id = :s AND owner_id = 'artifact-a'"
        ),
        {"s": source_id},
    )
    session.commit()
    refs.renew(session, pair, kind="query", owner_id="artifact-a", ttl_seconds=86400)
    session.rollback()
    renewed = session.get(VersionReference, (source_id, "v2", "query", "artifact-a"))
    session.refresh(renewed)
    assert renewed.expires_at > datetime.now(timezone.utc) + timedelta(hours=23)

    session.execute(
        text(
            "UPDATE data_version SET status = 'expired' WHERE source_id = :s AND version_id = 'v2'"
        ),
        {"s": source_id},
    )
    session.commit()
    with pytest.raises(ConflictError, match="不可用"):
        refs.renew(session, pair, kind="query", owner_id="artifact-a", ttl_seconds=86400)
    session.rollback()
    session.execute(text("DELETE FROM version_reference WHERE source_id = :s"), {"s": source_id})
    session.commit()
