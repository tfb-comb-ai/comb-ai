from __future__ import annotations

import json
import uuid
from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import context, op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0086_collection_snapshots"
down_revision: str | None = "0085_run_waiting"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_KIND_OLD = "kind IN ('preview','publish','materialize')"
_KIND_NEW = "kind IN ('preview','publish','materialize','refresh')"
_STATUS_OLD = "status IN ('queued','running','success','failed')"
_STATUS_NEW = "status IN ('queued','running','success','failed','cancelled')"


_CALCULATION_KEYS = ("id", "source", "prep_steps", "columns", "grain", "storage_mode")


def _calculation(entry: dict[str, Any]) -> dict[str, Any]:
    return {key: entry.get(key) for key in _CALCULATION_KEYS}


def backfill(bind: sa.engine.Connection) -> int:

    collections = bind.execute(
        sa.text(
            "SELECT c.id, c.tenant_id, c.published_revision, r.definition "
            "FROM dataset_collection c JOIN collection_revision r "
            "ON r.collection_id = c.id AND r.revision = c.published_revision "
            "WHERE c.published_revision IS NOT NULL "
            "AND NOT EXISTS (SELECT 1 FROM collection_snapshot s WHERE s.collection_id = c.id)"
        )
    ).all()
    done = 0
    for collection_id, tenant_id, published, definition in collections:
        tables: dict[str, dict[str, Any]] = {}
        complete = True
        for entry in definition.get("tables", []):
            if entry.get("storage_mode") != "materialized":
                continue
            outputs = bind.execute(
                sa.text(
                    "SELECT revision, asset_id, version_id, definition FROM collection_output "
                    "WHERE collection_id = :c AND table_id = :t AND revision <= :r "
                    "ORDER BY created_at DESC, job_id DESC"
                ),
                {"c": collection_id, "t": entry["id"], "r": published},
            ).all()
            chosen = next(
                (
                    o
                    for o in outputs
                    if o.revision == published
                    or (
                        entry.get("source", {}).get("kind") != "sql"
                        and _calculation(entry) == _calculation(o.definition)
                    )
                ),
                None,
            )
            if chosen is None:
                complete = False
                break
            rows = bind.execute(
                sa.text(
                    "SELECT row_counts FROM data_version WHERE source_id = :s AND version_id = :v"
                ),
                {"s": chosen.asset_id, "v": chosen.version_id},
            ).scalar()
            tables[entry["id"]] = {
                "asset_id": chosen.asset_id,
                "version_id": chosen.version_id,
                "rows": int(sum((rows or {}).values())),
                "origin": "built",
                "from_number": None,
            }
        if not complete:
            continue
        bind.execute(
            sa.text(
                "INSERT INTO collection_snapshot (id, tenant_id, collection_id, number, "
                "definition_revision, trigger_type, status, tables, failed_tables, created_by, "
                "created_at, finished_at) VALUES (:id, :tenant, :c, 1, :r, 'publish', 'ready', "
                "CAST(:tables AS JSONB), '{}'::jsonb, 'system', now(), now())"
            ),
            {
                "id": str(uuid.uuid4()),
                "tenant": tenant_id or "default",
                "c": collection_id,
                "r": published,
                "tables": json.dumps(tables),
            },
        )
        done += 1
    return done


def upgrade() -> None:
    op.create_table(
        "collection_snapshot",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
        sa.Column("collection_id", sa.String(128), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("definition_revision", sa.Integer(), nullable=False),
        sa.Column("trigger_type", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="building"),
        sa.Column("tables", JSONB(), nullable=False, server_default="{}"),
        sa.Column("failed_tables", JSONB(), nullable=False, server_default="{}"),
        sa.Column("retry_of", sa.String(36)),
        sa.Column("job_id", sa.String(36)),
        sa.Column("created_by", sa.String(64), nullable=False, server_default="system"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "trigger_type IN ('publish','manual','schedule')",
            name="ck_collection_snapshot_trigger",
        ),
        sa.CheckConstraint(
            "status IN ('building','ready','failed','cancelled')",
            name="ck_collection_snapshot_status",
        ),
        sa.UniqueConstraint("collection_id", "number", name="uq_collection_snapshot_number"),
    )
    op.create_index(
        "ix_collection_snapshot_collection", "collection_snapshot", ["collection_id", "status"]
    )
    for column in (
        sa.Column("snapshot_id", sa.String(36)),
        sa.Column("requested_tables", JSONB()),
        sa.Column("trigger_type", sa.String(16)),
        sa.Column("retry_of", sa.String(36)),
        sa.Column("progress", JSONB()),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True)),
        sa.Column("cancel_requested", sa.Boolean(), nullable=False, server_default=sa.false()),
    ):
        op.add_column("collection_job", column)
    op.drop_constraint("ck_collection_job_kind", "collection_job", type_="check")
    op.create_check_constraint("ck_collection_job_kind", "collection_job", _KIND_NEW)
    op.drop_constraint("ck_collection_job_status", "collection_job", type_="check")
    op.create_check_constraint("ck_collection_job_status", "collection_job", _STATUS_NEW)
    op.add_column("dataset_collection", sa.Column("refresh_plan", JSONB()))
    op.drop_constraint("collection_output_pkey", "collection_output", type_="primary")
    op.create_primary_key("collection_output_pkey", "collection_output", ["job_id", "table_id"])

    if not context.is_offline_mode():
        backfill(op.get_bind())


def downgrade() -> None:
    op.drop_constraint("collection_output_pkey", "collection_output", type_="primary")
    op.create_primary_key("collection_output_pkey", "collection_output", ["job_id"])
    op.drop_column("dataset_collection", "refresh_plan")
    op.execute("UPDATE collection_job SET status = 'failed' WHERE status = 'cancelled'")
    op.execute("UPDATE collection_job SET kind = 'materialize' WHERE kind = 'refresh'")
    op.drop_constraint("ck_collection_job_status", "collection_job", type_="check")
    op.create_check_constraint("ck_collection_job_status", "collection_job", _STATUS_OLD)
    op.drop_constraint("ck_collection_job_kind", "collection_job", type_="check")
    op.create_check_constraint("ck_collection_job_kind", "collection_job", _KIND_OLD)
    for name in (
        "cancel_requested",
        "heartbeat_at",
        "started_at",
        "progress",
        "retry_of",
        "trigger_type",
        "requested_tables",
        "snapshot_id",
    ):
        op.drop_column("collection_job", name)
    op.drop_index("ix_collection_snapshot_collection", table_name="collection_snapshot")
    op.drop_table("collection_snapshot")
