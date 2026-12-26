from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001_initial"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

JSONB = postgresql.JSONB(astext_type=sa.Text())
TS = sa.DateTime(timezone=True)
NOW = sa.text("now()")


def upgrade() -> None:

    op.create_table(
        "data_source",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("url", sa.Text(), nullable=False),
        sa.Column("method", sa.String(8), nullable=False),
        sa.Column("auth", JSONB, nullable=False),
        sa.Column("auth_secret_enc", sa.Text(), nullable=True),
        sa.Column("params", JSONB, nullable=False),
        sa.Column("headers", JSONB, nullable=False),
        sa.Column("pagination", JSONB, nullable=False),
        sa.Column("incremental", JSONB, nullable=False),
        sa.Column("target", JSONB, nullable=False),
        sa.Column("field_mapping", JSONB, nullable=False),
        sa.Column("hierarchy", JSONB, nullable=True),
        sa.Column("retention", JSONB, nullable=False),
        sa.Column("schedule", sa.String(120), nullable=True),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("timeout_seconds", sa.Integer(), nullable=False),
        sa.Column("created_at", TS, server_default=NOW, nullable=False),
        sa.Column("updated_at", TS, server_default=NOW, nullable=False),
    )
    op.create_index("ix_data_source_enabled", "data_source", ["enabled"])
    op.create_index("ix_data_source_updated_at", "data_source", ["updated_at"])

    op.create_table(
        "sync_watermark",
        sa.Column(
            "source_id",
            sa.String(64),
            sa.ForeignKey("data_source.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("last_success_at", TS, nullable=True),
        sa.Column("updated_at", TS, server_default=NOW, nullable=False),
    )

    op.create_table(
        "sync_run",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "source_id",
            sa.String(64),
            sa.ForeignKey("data_source.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("started_at", TS, server_default=NOW, nullable=False),
        sa.Column("finished_at", TS, nullable=True),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("rows_fetched", sa.BigInteger(), nullable=False),
        sa.Column("rows_written", sa.BigInteger(), nullable=False),
        sa.Column("version_id", sa.String(32), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("trigger_type", sa.String(16), nullable=False),
        sa.CheckConstraint(
            "status IN ('running','success','failed','skipped')", name="ck_sync_run_status"
        ),
        sa.CheckConstraint(
            "trigger_type IN ('schedule','manual','resync')", name="ck_sync_run_trigger"
        ),
    )
    op.create_index("ix_sync_run_source_started", "sync_run", ["source_id", "started_at"])

    op.create_table(
        "data_version",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "source_id",
            sa.String(64),
            sa.ForeignKey("data_source.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("version_id", sa.String(32), nullable=False),
        sa.Column("path", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("row_counts", JSONB, nullable=False),
        sa.Column("is_current", sa.Boolean(), nullable=False),
        sa.Column("created_at", TS, server_default=NOW, nullable=False),
        sa.Column("expired_at", TS, nullable=True),
        sa.UniqueConstraint("source_id", "version_id", name="uq_data_version_source_version"),
        sa.CheckConstraint(
            "status IN ('building','ready','failed','expired')", name="ck_data_version_status"
        ),
    )

    op.create_index(
        "uq_data_version_current",
        "data_version",
        ["source_id"],
        unique=True,
        postgresql_where=sa.text("is_current"),
    )
    op.create_index("ix_data_version_source_created", "data_version", ["source_id", "created_at"])

    op.create_table(
        "dashboard",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("schema_version", sa.Integer(), nullable=False),
        sa.Column("config", JSONB, nullable=False),
        sa.Column("updated_by", sa.String(200), nullable=True),
        sa.Column("created_at", TS, server_default=NOW, nullable=False),
        sa.Column("updated_at", TS, server_default=NOW, nullable=False),
    )

    op.create_table(
        "oidc_provider",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("display_name", sa.String(120), nullable=False),
        sa.Column("issuer", sa.Text(), nullable=False),
        sa.Column("client_id", sa.Text(), nullable=False),
        sa.Column("client_secret_enc", sa.Text(), nullable=False),
        sa.Column("scopes", sa.String(400), nullable=False),
        sa.Column("claim_map", JSONB, nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("created_at", TS, server_default=NOW, nullable=False),
    )

    op.create_table(
        "app_user",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("issuer", sa.Text(), nullable=False),
        sa.Column("subject", sa.String(255), nullable=False),
        sa.Column("email", sa.String(320), nullable=True),
        sa.Column("email_verified", sa.Boolean(), nullable=False),
        sa.Column("display_name", sa.String(200), nullable=True),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("created_at", TS, server_default=NOW, nullable=False),
        sa.Column("last_login_at", TS, nullable=True),
        sa.UniqueConstraint("issuer", "subject", name="uq_app_user_issuer_subject"),
        sa.CheckConstraint("role IN ('admin','viewer')", name="ck_app_user_role"),
    )
    op.create_index("ix_app_user_email", "app_user", ["email"])

    op.create_table(
        "api_client",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("client_id", sa.String(64), nullable=False, unique=True),
        sa.Column("client_secret_hash", sa.Text(), nullable=False),
        sa.Column("scopes", sa.String(400), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("created_at", TS, server_default=NOW, nullable=False),
        sa.Column("last_used_at", TS, nullable=True),
    )

    op.create_table(
        "audit_log",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("actor_type", sa.String(16), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=True),
        sa.Column("action", sa.String(64), nullable=False),
        sa.Column("resource", sa.String(200), nullable=False),
        sa.Column("detail", JSONB, nullable=False),
        sa.Column("occurred_at", TS, server_default=NOW, nullable=False),
        sa.CheckConstraint("actor_type IN ('user','client','system')", name="ck_audit_actor_type"),
    )
    op.create_index("ix_audit_log_at", "audit_log", ["occurred_at"])

    op.create_table(
        "query_log",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("request_id", sa.String(36), nullable=False),
        sa.Column("actor_type", sa.String(16), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=True),
        sa.Column("metrics", JSONB, nullable=False),
        sa.Column("dimensions", JSONB, nullable=False),
        sa.Column("version_id", sa.String(32), nullable=True),
        sa.Column("row_count", sa.Integer(), nullable=False),
        sa.Column("duration_ms", sa.Integer(), nullable=False),
        sa.Column("occurred_at", TS, server_default=NOW, nullable=False),
    )
    op.create_index("ix_query_log_at", "query_log", ["occurred_at"])


def downgrade() -> None:
    op.drop_table("query_log")
    op.drop_table("audit_log")
    op.drop_table("api_client")
    op.drop_table("app_user")
    op.drop_table("oidc_provider")
    op.drop_table("dashboard")
    op.drop_table("data_version")
    op.drop_table("sync_run")
    op.drop_table("sync_watermark")
    op.drop_table("data_source")
