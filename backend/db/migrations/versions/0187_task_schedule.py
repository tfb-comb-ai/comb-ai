import logging
import uuid
from datetime import datetime, timedelta, timezone

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0187_task_schedule"
down_revision = "0186_collection_job_follow"
branch_labels = None
depends_on = None

log = logging.getLogger("alembic.runtime.migration")


def _next_fire(cron: str, zone: str, after: datetime) -> datetime | None:
    from core.cron import trigger as cron_trigger

    try:
        trigger = cron_trigger(cron, zone)
    except ValueError:
        return None
    found = trigger.get_next_fire_time(None, after.replace(microsecond=0) + timedelta(seconds=1))
    return found.astimezone(timezone.utc) if found is not None else None


def upgrade() -> None:
    op.create_table(
        "task_schedule",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("space_id", sa.String(36), sa.ForeignKey("workspace.id", ondelete="CASCADE")),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("target_id", sa.String(128), nullable=False),
        sa.Column("tables", postgresql.JSONB(), nullable=False),
        sa.Column("cron", sa.String(100), nullable=False),
        sa.Column("timezone", sa.String(64), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("next_fire_at", sa.DateTime(timezone=True)),
        sa.Column("retry_max", sa.Integer(), nullable=False),
        sa.Column("retry_interval_seconds", sa.Integer(), nullable=False),
        sa.Column("timeout_seconds", sa.Integer(), nullable=False),
        sa.Column("with_upstream", sa.Boolean(), nullable=False),
        sa.Column("after", postgresql.JSONB(), nullable=False),
        sa.Column("channel_ids", postgresql.JSONB(), nullable=False),
        sa.Column("stale_after_hours", sa.Integer()),
        sa.Column("consecutive_skips", sa.Integer(), nullable=False),
        sa.Column("owner", postgresql.JSONB()),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("kind IN ('dataset', 'environment')", name="ck_task_schedule_kind"),
        sa.UniqueConstraint("kind", "target_id", name="uq_task_schedule_target"),
    )
    op.create_index("ix_task_schedule_space_id", "task_schedule", ["space_id"])
    op.create_index(
        "ix_task_schedule_due",
        "task_schedule",
        ["next_fire_at"],
        postgresql_where=sa.text("enabled"),
    )
    op.create_table(
        "task_run",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("space_id", sa.String(36)),
        sa.Column(
            "schedule_id", sa.String(36), sa.ForeignKey("task_schedule.id", ondelete="SET NULL")
        ),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("target_id", sa.String(128), nullable=False),
        sa.Column("scheduled_for", sa.DateTime(timezone=True)),
        sa.Column("trigger_type", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("reason", sa.Text()),
        sa.Column("plan", postgresql.JSONB(), nullable=False),
        sa.Column("retry_max", sa.Integer(), nullable=False),
        sa.Column("retry_interval_seconds", sa.Integer(), nullable=False),
        sa.Column("timeout_seconds", sa.Integer(), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("retry_of", sa.String(36)),
        sa.Column("cancel_requested", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("waiting", sa.Text()),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed', 'skipped', 'missed', "
            "'cancelled')",
            name="ck_task_run_status",
        ),
        sa.CheckConstraint(
            "trigger_type IN ('schedule', 'manual', 'upstream', 'retry', 'catchup')",
            name="ck_task_run_trigger",
        ),
    )
    op.create_index("ix_task_run_schedule_id", "task_run", ["schedule_id"])
    op.create_index(
        "uq_task_run_schedule_slot",
        "task_run",
        ["schedule_id", "scheduled_for"],
        unique=True,
        postgresql_where=sa.text("scheduled_for IS NOT NULL"),
    )
    op.create_index(
        "ix_task_run_space_created", "task_run", ["tenant_id", "space_id", "created_at"]
    )
    op.create_index("ix_task_run_target", "task_run", ["kind", "target_id"])
    op.create_index(
        "ix_task_run_active",
        "task_run",
        ["status"],
        postgresql_where=sa.text("status IN ('queued', 'running')"),
    )
    op.create_index("ix_task_run_created", "task_run", ["created_at"])
    op.create_table(
        "task_run_node",
        sa.Column(
            "run_id",
            sa.String(36),
            sa.ForeignKey("task_run.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("key", sa.String(200), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("target_id", sa.String(128)),
        sa.Column("after", postgresql.JSONB(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("attempt", sa.Integer(), nullable=False),
        sa.Column("job_id", sa.String(36)),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True)),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.Column("error", sa.Text()),
        sa.Column("detail", postgresql.JSONB(), nullable=False),
        sa.CheckConstraint(
            "status IN ('pending', 'waiting', 'running', 'succeeded', 'failed', 'blocked', "
            "'skipped')",
            name="ck_task_run_node_status",
        ),
        sa.CheckConstraint(
            "kind IN ('dataset', 'check', 'models', 'environment')", name="ck_task_run_node_kind"
        ),
    )
    op.create_index("ix_task_run_node_job_id", "task_run_node", ["job_id"])
    op.create_table(
        "task_run_event",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "run_id",
            sa.String(36),
            sa.ForeignKey("task_run.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("node_key", sa.String(200)),
        sa.Column("level", sa.String(8), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("detail", postgresql.JSONB(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("level IN ('info', 'warning', 'error')", name="ck_task_run_event_level"),
    )
    op.create_index("ix_task_run_event_run_id", "task_run_event", ["run_id"])
    op.add_column("collection_job", sa.Column("task_run_id", sa.String(36)))

    op.create_index(
        "ix_collection_job_task_run",
        "collection_job",
        ["task_run_id"],
        postgresql_where=sa.text("task_run_id IS NOT NULL"),
    )
    op.add_column(
        "system_log_retention",
        sa.Column("task_run_days", sa.Integer(), nullable=False, server_default="90"),
    )
    _move_schedules()
    op.drop_table("dataset_schedule")
    op.drop_column("code_environment", "refresh_cron")
    op.drop_column("code_environment", "refresh_owner")


def _schedule_row(**values: object) -> dict:
    return {
        "id": str(uuid.uuid4()),
        "timezone": "UTC",
        "enabled": True,
        "retry_max": 2,
        "retry_interval_seconds": 300,
        "timeout_seconds": 21600,
        "with_upstream": True,
        "after": [],
        "channel_ids": [],
        "consecutive_skips": 0,
        **values,
    }


_DEFAULTS = "'UTC', true, 2, 300, 21600, true, '[]'::jsonb, '[]'::jsonb, 0"


def _move_offline() -> None:

    columns = (
        "id, tenant_id, space_id, kind, target_id, tables, cron, timezone, enabled, "
        "retry_max, retry_interval_seconds, timeout_seconds, with_upstream, after, channel_ids, "
        "consecutive_skips, owner, created_by, updated_by, updated_at"
    )
    op.execute(
        f"INSERT INTO task_schedule ({columns}) "
        "SELECT gen_random_uuid()::text, s.tenant_id, c.space_id, 'dataset', s.collection_id, "
        f"s.tables, s.cron, {_DEFAULTS}, NULL, s.set_by, s.set_by, s.updated_at "
        "FROM dataset_schedule s JOIN dataset_collection c ON c.id = s.collection_id "
        "WHERE c.environment_id IS NULL"
    )
    op.execute(
        f"INSERT INTO task_schedule ({columns}) "
        "SELECT gen_random_uuid()::text, e.tenant_id, r.space_id, 'environment', e.id, "
        f"'[]'::jsonb, e.refresh_cron, {_DEFAULTS}, e.refresh_owner, "
        "COALESCE(e.refresh_owner->>'actor_id', ''), COALESCE(e.refresh_owner->>'actor_id', ''), "
        "now() FROM code_environment e JOIN code_repo r ON r.id = e.repo_id "
        "WHERE e.refresh_cron IS NOT NULL AND e.deployed_commit IS NOT NULL"
    )


def _move_schedules() -> None:
    if op.get_context().as_sql:
        _move_offline()
        return
    bind = op.get_bind()
    now = datetime.now(timezone.utc)
    json_columns = {"tables", "after", "channel_ids", "owner"}
    time_columns = {"next_fire_at", "updated_at"}
    target = sa.table(
        "task_schedule",
        *(
            sa.column(
                name,
                postgresql.JSONB()
                if name in json_columns
                else sa.DateTime(timezone=True)
                if name in time_columns
                else None,
            )
            for name in [
                "id",
                "tenant_id",
                "space_id",
                "kind",
                "target_id",
                "tables",
                "cron",
                "timezone",
                "enabled",
                "next_fire_at",
                "retry_max",
                "retry_interval_seconds",
                "timeout_seconds",
                "with_upstream",
                "after",
                "channel_ids",
                "consecutive_skips",
                "owner",
                "created_by",
                "updated_by",
                "updated_at",
            ]
        ),
    )
    rows: list[dict] = []
    for item in bind.execute(
        sa.text(
            "SELECT s.collection_id, s.tenant_id, s.cron, s.tables, s.set_by, s.updated_at, "
            "c.id AS found, c.space_id, c.environment_id FROM dataset_schedule s "
            "LEFT JOIN dataset_collection c ON c.id = s.collection_id"
        )
    ):
        upcoming = _next_fire(item.cron, "UTC", now)
        why = (
            "数据集已不存在"
            if item.found is None
            else "不是生产环境的数据集"
            if item.environment_id is not None
            else "cron 解析不了"
            if upcoming is None
            else None
        )
        if why is not None:
            log.warning(
                "定时刷新迁移：数据集 %s 的定时（%s）没有搬，%s", item.collection_id, item.cron, why
            )
            continue
        rows.append(
            _schedule_row(
                tenant_id=item.tenant_id,
                space_id=item.space_id,
                kind="dataset",
                target_id=item.collection_id,
                tables=list(item.tables or []),
                cron=item.cron,
                next_fire_at=upcoming,
                owner=None,
                created_by=item.set_by,
                updated_by=item.set_by,
                updated_at=item.updated_at,
            )
        )
    for item in bind.execute(
        sa.text(
            "SELECT e.id, e.tenant_id, e.refresh_cron, e.refresh_owner, e.deployed_commit, "
            "r.space_id "
            "FROM code_environment e LEFT JOIN code_repo r ON r.id = e.repo_id "
            "WHERE e.refresh_cron IS NOT NULL"
        )
    ):
        upcoming = _next_fire(item.refresh_cron, "UTC", now)
        why = (
            "仓库已不存在"
            if item.space_id is None
            else "环境从没上线过"
            if item.deployed_commit is None
            else "cron 解析不了"
            if upcoming is None
            else None
        )
        if why is not None:
            log.warning(
                "定时刷新迁移：环境 %s 的定时（%s）没有搬，%s", item.id, item.refresh_cron, why
            )
            continue
        owner = dict(item.refresh_owner or {})
        rows.append(
            _schedule_row(
                tenant_id=item.tenant_id,
                space_id=item.space_id,
                kind="environment",
                target_id=item.id,
                tables=[],
                cron=item.refresh_cron,
                next_fire_at=upcoming,
                owner=owner or None,
                created_by=str(owner.get("actor_id") or ""),
                updated_by=str(owner.get("actor_id") or ""),
                updated_at=now,
            )
        )
    if rows:
        op.bulk_insert(target, rows)

    for row in rows:
        log.info(
            "定时刷新迁移：%s %s（%s，UTC）下一次 %s",
            row["kind"],
            row["target_id"],
            row["cron"],
            row["next_fire_at"].isoformat(),
        )
    log.info("定时刷新迁移：搬了 %d 条计划", len(rows))


def downgrade() -> None:
    op.create_table(
        "dataset_schedule",
        sa.Column("collection_id", sa.String(128), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("cron", sa.String(100), nullable=False),
        sa.Column("tables", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column("set_by", sa.String(64), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.add_column("code_environment", sa.Column("refresh_cron", sa.String(100)))
    op.add_column("code_environment", sa.Column("refresh_owner", postgresql.JSONB()))
    if not op.get_context().as_sql:
        bind = op.get_bind()
        for item in bind.execute(
            sa.text(
                "SELECT kind, target_id, timezone, enabled FROM task_schedule "
                "WHERE timezone <> 'UTC' OR NOT enabled"
            )
        ):
            if not item.enabled:
                log.warning(
                    "定时刷新降级：%s %s 的定时是暂停的，旧表存不了暂停，没有搬回去",
                    item.kind,
                    item.target_id,
                )
            else:
                log.warning(
                    "定时刷新降级：%s 的定时按 %s 写的，旧表没有时区，搬回去后按 UTC 触发",
                    item.target_id,
                    item.timezone,
                )

    op.execute(
        "INSERT INTO dataset_schedule "
        "(collection_id, tenant_id, cron, tables, set_by, updated_at) "
        "SELECT target_id, tenant_id, cron, tables, updated_by, updated_at FROM task_schedule "
        "WHERE kind = 'dataset' AND enabled"
    )
    op.execute(
        "UPDATE code_environment e SET refresh_cron = s.cron, refresh_owner = s.owner "
        "FROM task_schedule s WHERE s.kind = 'environment' AND s.target_id = e.id AND s.enabled"
    )
    op.drop_column("system_log_retention", "task_run_days")
    op.drop_index("ix_collection_job_task_run", "collection_job")
    op.drop_column("collection_job", "task_run_id")
    op.drop_table("task_run_event")
    op.drop_table("task_run_node")
    op.drop_table("task_run")
    op.drop_table("task_schedule")
