from __future__ import annotations

import json
import os
import pathlib
import uuid
from datetime import datetime, timezone

import pytest
from apscheduler.triggers.cron import CronTrigger

from contracts.errors import InvalidRequestError
from modules.tasks.schedules import next_fire, validate
from tests.downgrades import downgrade

UTC = timezone.utc


def at(*parts: int) -> datetime:
    return datetime(*parts, tzinfo=UTC)


def test_上海时区的每天两点_是UTC前一天十八点() -> None:
    assert next_fire("0 2 * * *", "Asia/Shanghai", at(2026, 11, 22, 0, 0)) == at(2026, 11, 22, 18)

    assert next_fire("0 2 * * *", "Asia/Shanghai", at(2026, 11, 22, 18)) == at(2026, 11, 23, 18)

    half = datetime(2026, 11, 22, 17, 59, 59, 500000, tzinfo=UTC)
    assert next_fire("0 2 * * *", "Asia/Shanghai", half) == at(2026, 11, 22, 18)


def test_月末_每月最后几天和31号() -> None:

    assert next_fire("0 0 31 * *", "UTC", at(2026, 3, 31, 1)) == at(2026, 5, 31)

    assert next_fire("0 0 1 * *", "Asia/Shanghai", at(2026, 12, 15)) == at(2026, 12, 31, 16)


def test_闰年二月二十九() -> None:
    assert next_fire("0 2 29 2 *", "UTC", at(2026, 11, 22)) == at(2028, 2, 29, 2)
    assert next_fire("0 2 29 2 *", "UTC", at(2028, 2, 29, 2)) == at(2032, 2, 29, 2)


def test_每N小时() -> None:
    assert next_fire("0 */6 * * *", "UTC", at(2026, 11, 22, 5, 59)) == at(2026, 11, 22, 6)
    assert next_fire("0 */6 * * *", "UTC", at(2026, 11, 22, 18)) == at(2026, 11, 23, 0)

    assert next_fire("0 */6 * * *", "Asia/Shanghai", at(2026, 11, 22, 4)) == at(2026, 11, 22, 10)


def test_UTC的存量计划_不写星期的触发时刻和原来APScheduler一样() -> None:

    start = datetime(2026, 11, 22, 3, 17, 42, 123000, tzinfo=UTC)
    for cron in ("0 3 * * *", "30 */2 * * *", "15 4 1,15 * *", "*/10 * * * *"):
        old = CronTrigger.from_crontab(cron, timezone="UTC")
        fired = old.get_next_fire_time(None, start)
        mine = next_fire(cron, "UTC", start)
        for _ in range(40):
            assert mine == fired.astimezone(UTC), cron
            fired = old.get_next_fire_time(fired, fired)
            mine = next_fire(cron, "UTC", mine)


def test_写了星期的存量计划_改按标准写法_不再错一天() -> None:

    start = datetime(2026, 11, 22, 3, 0, tzinfo=UTC)
    at, days = start, set()
    for _ in range(10):
        at = next_fire("0 9 * * 1-5", "UTC", at)
        days.add(at.strftime("%a"))
    assert days == {"Mon", "Tue", "Wed", "Thu", "Fri"}


def test_不合法的时区和cron被拒() -> None:
    with pytest.raises(InvalidRequestError):
        validate("0 2 * * *", "Mars/Olympus")
    with pytest.raises(InvalidRequestError):
        validate("nope", "UTC")
    validate("0 2 * * *", "Asia/Shanghai")


def _alembic():
    from alembic.config import Config

    root = pathlib.Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "db/migrations"))
    config.set_main_option("sqlalchemy.url", os.environ["DATABASE_URL"])
    return config


@pytest.mark.integration
def test_迁移把存量定时搬过来_时区UTC_指向不存在的不搬_能降回去() -> None:
    from alembic import command
    from sqlalchemy import create_engine, text

    config = _alembic()
    engine = create_engine(os.environ["DATABASE_URL"])
    tag = uuid.uuid4().hex[:8]
    space, repo, env = f"tsk_sp_{tag}", f"tsk_rp_{tag}", f"tsk_env_{tag}"
    kept, gone, staged = f"tsk_ds_{tag}", f"tsk_gone_{tag}", f"tsk_stg_{tag}"
    fresh = f"tsk_new_{tag}"
    tenant = f"tsk_{tag}"
    owner = {"actor_id": "bob", "tenant_id": tenant}
    try:
        downgrade(config, "0186_collection_job_follow")
        with engine.begin() as db:
            db.execute(
                text(
                    "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                    "VALUES (:s, :t, '迁移', 'team', 'owner')"
                ),
                {"s": space, "t": tenant},
            )
            db.execute(
                text(
                    "INSERT INTO dataset_collection (id, tenant_id, space_id, draft) "
                    "VALUES (:c, :t, :s, '{}'::jsonb)"
                ),
                {"c": kept, "s": space, "t": tenant},
            )
            for collection_id, cron in ((kept, "0 3 * * *"), (gone, "0 4 * * *")):
                db.execute(
                    text(
                        "INSERT INTO dataset_schedule (collection_id, tenant_id, cron, tables, set_by) "
                        "VALUES (:c, :t, :cron, '[\"orders\"]'::jsonb, 'alice')"
                    ),
                    {"c": collection_id, "cron": cron, "t": tenant},
                )
            db.execute(
                text(
                    "INSERT INTO code_repo (id, tenant_id, space_id, created_by, default_branch, "
                    "required_approvals, require_code_owner_review, allow_self_approval) "
                    "VALUES (:r, :t, :s, 'owner', 'main', 0, false, true)"
                ),
                {"r": repo, "s": space, "t": tenant},
            )
            db.execute(
                text(
                    "INSERT INTO code_environment (id, tenant_id, repo_id, name, auto_deploy, "
                    "connections, uploads, row_policies, approvers, separate_author, revision, "
                    "refresh_cron, refresh_owner, deployed_commit) VALUES (:e, :t, :r, :n, false, "
                    "'{}', '{}', '{}', '[]', false, 1, '30 2 * * *', "
                    "CAST(:owner AS jsonb), :commit)"
                ),
                [
                    {
                        "e": env,
                        "r": repo,
                        "t": tenant,
                        "owner": json.dumps(owner),
                        "n": "production",
                        "commit": "a" * 40,
                    },
                    {
                        "e": fresh,
                        "r": repo,
                        "t": tenant,
                        "owner": json.dumps(owner),
                        "n": "test",
                        "commit": None,
                    },
                ],
            )

            db.execute(
                text(
                    "INSERT INTO dataset_collection (id, tenant_id, space_id, draft, environment_id) "
                    "VALUES (:c, :t, :s, '{}'::jsonb, :e)"
                ),
                {"c": staged, "s": space, "t": tenant, "e": env},
            )
            db.execute(
                text(
                    "INSERT INTO dataset_schedule (collection_id, tenant_id, cron, tables, set_by) "
                    "VALUES (:c, :t, '0 5 * * *', '[]'::jsonb, 'alice')"
                ),
                {"c": staged, "t": tenant},
            )
        command.upgrade(config, "head")
        with engine.begin() as db:
            rows = {
                r.target_id: r
                for r in db.execute(
                    text("SELECT * FROM task_schedule WHERE tenant_id = :t"), {"t": tenant}
                )
            }
        assert set(rows) == {kept, env}, "已不存在的数据集、非生产的数据集、没上线过的环境都不搬"
        dataset_row, env_row = rows[kept], rows[env]
        assert (dataset_row.kind, dataset_row.cron, dataset_row.timezone) == (
            "dataset",
            "0 3 * * *",
            "UTC",
        )
        assert dataset_row.tables == ["orders"] and dataset_row.space_id == space
        assert dataset_row.created_by == "alice" and dataset_row.enabled
        assert (env_row.kind, env_row.cron, env_row.timezone, env_row.space_id) == (
            "environment",
            "30 2 * * *",
            "UTC",
            space,
        )
        assert env_row.owner == owner

        now = datetime.now(UTC)
        for row, (hour, minute) in ((dataset_row, (3, 0)), (env_row, (2, 30))):
            upcoming = row.next_fire_at
            assert (upcoming.astimezone(UTC).hour, upcoming.minute) == (hour, minute)
            assert 0 < (upcoming - now).total_seconds() <= 86400
        with engine.begin() as db:
            missing = db.execute(
                text(
                    "SELECT count(*) FROM information_schema.tables WHERE table_name = 'dataset_schedule'"
                )
            ).scalar()
            columns = {
                r[0]
                for r in db.execute(
                    text(
                        "SELECT column_name FROM information_schema.columns "
                        "WHERE table_name = 'code_environment'"
                    )
                )
            }
        assert missing == 0 and "refresh_cron" not in columns, "旧表 / 旧列删掉：计划只有一个来源"

        with engine.begin() as db:
            db.execute(
                text("UPDATE task_schedule SET enabled = false WHERE target_id = :e"), {"e": env}
            )
        downgrade(config, "0186_collection_job_follow")
        with engine.begin() as db:
            back = db.execute(
                text("SELECT cron, tables, set_by FROM dataset_schedule WHERE collection_id = :c"),
                {"c": kept},
            ).one()
            env_back = db.execute(
                text("SELECT refresh_cron, refresh_owner FROM code_environment WHERE id = :e"),
                {"e": env},
            ).one()
        assert (back.cron, back.tables, back.set_by) == ("0 3 * * *", ["orders"], "alice")
        assert env_back.refresh_cron is None, "暂停的计划降级后不能变成启用"
    finally:
        command.upgrade(config, "head")
        with engine.begin() as db:
            db.execute(text("DELETE FROM task_schedule WHERE tenant_id = :t"), {"t": tenant})
            db.execute(text("DELETE FROM dataset_collection WHERE id = :c"), {"c": staged})
            db.execute(
                text("DELETE FROM code_environment WHERE id IN (:e, :f)"), {"e": env, "f": fresh}
            )
            db.execute(text("DELETE FROM code_repo WHERE id = :r"), {"r": repo})
            db.execute(text("DELETE FROM dataset_collection WHERE id = :c"), {"c": kept})
            db.execute(text("DELETE FROM workspace WHERE id = :s"), {"s": space})
        engine.dispose()


_SCHEDULE_COLUMNS = (
    "INSERT INTO task_schedule (id, tenant_id, kind, target_id, cron, timezone, enabled, retry_max, "
    'retry_interval_seconds, timeout_seconds, with_upstream, "after", channel_ids, tables, '
    "consecutive_skips, created_by, updated_by"
)


@pytest.mark.integration
def test_迁移0190_上游触发和工作流节点_升上去存量是按时间_降回去不丢计划() -> None:

    from alembic import command
    from sqlalchemy import create_engine, text

    config = _alembic()
    engine = create_engine(os.environ["DATABASE_URL"])
    tag = uuid.uuid4().hex[:8]
    tenant, kept, upstream, run = f"t90_{tag}", f"t90c_{tag}", f"t90u_{tag}", f"t90r_{tag}"
    try:
        downgrade(config, "0189_role_redraw")
        with engine.begin() as db:
            db.execute(
                text(
                    _SCHEDULE_COLUMNS
                    + ") VALUES (:i, :t, 'dataset', :i, '0 3 * * *', 'UTC', true, "
                    "2, 300, 3600, true, '[]', '[]', '[]', 0, 'a', 'a')"
                ),
                {"i": kept, "t": tenant},
            )
        command.upgrade(config, "head")
        with engine.begin() as db:
            row = db.execute(
                text(
                    "SELECT trigger_mode, min_interval_seconds, upstream_seen "
                    "FROM task_schedule WHERE id = :i"
                ),
                {"i": kept},
            ).one()
            assert (row.trigger_mode, row.min_interval_seconds, row.upstream_seen) == (
                "cron",
                600,
                None,
            )
            db.execute(
                text(
                    _SCHEDULE_COLUMNS + ", trigger_mode, upstream_seen) VALUES (:i, :t, 'dataset', "
                    ":i, '', 'UTC', true, 2, 300, 3600, true, '[]', '[]', '[]', 0, 'a', 'a', "
                    "'upstream', CAST(:seen AS jsonb))"
                ),
                {"i": upstream, "t": tenant, "seen": json.dumps({"x": "v1"})},
            )
            db.execute(
                text(
                    "INSERT INTO task_run (id, tenant_id, kind, target_id, trigger_type, status, "
                    "plan, retry_max, retry_interval_seconds, timeout_seconds, actor_id) "
                    "VALUES (:r, :t, 'dataset', 'x', 'upstream', 'succeeded', '{}', 0, 10, 60, '')"
                ),
                {"r": run, "t": tenant},
            )
            db.execute(
                text(
                    "INSERT INTO task_run_node (run_id, key, tenant_id, position, kind, target_id, "
                    '"after", status, attempt, detail) '
                    "VALUES (:r, 'workflow:w', :t, 0, 'workflow', 'w', '[]', 'succeeded', 1, '{}')"
                ),
                {"r": run, "t": tenant},
            )
        downgrade(config, "0189_role_redraw")
        with engine.begin() as db:
            back = db.execute(
                text("SELECT cron, enabled FROM task_schedule WHERE id = :i"), {"i": upstream}
            ).one()
            node = db.execute(
                text("SELECT kind FROM task_run_node WHERE run_id = :r"), {"r": run}
            ).scalar()
        assert (back.cron, back.enabled) == ("0 * * * *", False), "上游触发的计划不删、停用"
        assert node == "check"
    finally:
        command.upgrade(config, "head")
        with engine.begin() as db:
            db.execute(text("DELETE FROM task_run WHERE tenant_id = :t"), {"t": tenant})
            db.execute(text("DELETE FROM task_schedule WHERE tenant_id = :t"), {"t": tenant})
