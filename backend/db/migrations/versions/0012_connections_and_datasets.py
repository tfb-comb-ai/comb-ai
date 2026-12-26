from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0012_connections_and_datasets"
down_revision: str | None = "0011_debug_cache_label"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:

    op.create_table(
        "data_connection",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("dsn", sa.Text(), nullable=False),
        sa.Column("default_schema", sa.String(length=128), nullable=False),
        sa.Column("read_only", sa.Boolean(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_check_ok", sa.Boolean(), nullable=True),
        sa.Column("last_check_error", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "kind IN ('postgresql','clickhouse','mysql','duckdb')", name="ck_data_connection_kind"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "dataset",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("table_name", sa.String(length=128), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("primary_key", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("columns", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("hierarchy", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("relations", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("retention", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("kind IN ('fact','dimension')", name="ck_dataset_kind"),
        sa.PrimaryKeyConstraint("id"),
    )

    op.execute(
        """
        INSERT INTO dataset (
            id, name, description, table_name, kind, primary_key, columns,
            hierarchy, relations, retention, enabled, created_at, updated_at
        )
        SELECT
            id,
            name,
            '',
            target->>'table',
            target->>'kind',
            COALESCE(target->'primary_key', '[]'::jsonb),
            COALESCE(
                (SELECT jsonb_agg(m - 'source_path') FROM jsonb_array_elements(field_mapping) AS m),
                '[]'::jsonb
            ),
            hierarchy,
            relations,
            retention,
            enabled,
            created_at,
            updated_at
        FROM data_source
        """
    )

    op.drop_table("sync_watermark")
    op.drop_index(op.f("ix_data_source_enabled"), table_name="data_source")
    op.drop_index(op.f("ix_data_source_updated_at"), table_name="data_source")
    op.drop_constraint(op.f("data_version_source_id_fkey"), "data_version", type_="foreignkey")
    op.create_foreign_key(
        "data_version_source_id_fkey",
        "data_version",
        "dataset",
        ["source_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.drop_constraint(op.f("sync_run_source_id_fkey"), "sync_run", type_="foreignkey")
    op.create_foreign_key(
        "sync_run_source_id_fkey",
        "sync_run",
        "dataset",
        ["source_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.drop_table("data_source")


def downgrade() -> None:

    op.drop_constraint("sync_run_source_id_fkey", "sync_run", type_="foreignkey")
    op.create_foreign_key(
        op.f("sync_run_source_id_fkey"),
        "sync_run",
        "data_source",
        ["source_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.drop_constraint("data_version_source_id_fkey", "data_version", type_="foreignkey")
    op.create_foreign_key(
        op.f("data_version_source_id_fkey"),
        "data_version",
        "data_source",
        ["source_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_table(
        "data_source",
        sa.Column("id", sa.VARCHAR(length=64), autoincrement=False, nullable=False),
        sa.Column("name", sa.VARCHAR(length=200), autoincrement=False, nullable=False),
        sa.Column("url", sa.TEXT(), autoincrement=False, nullable=False),
        sa.Column("method", sa.VARCHAR(length=8), autoincrement=False, nullable=False),
        sa.Column(
            "auth", postgresql.JSONB(astext_type=sa.Text()), autoincrement=False, nullable=False
        ),
        sa.Column("auth_secret_enc", sa.TEXT(), autoincrement=False, nullable=True),
        sa.Column(
            "params", postgresql.JSONB(astext_type=sa.Text()), autoincrement=False, nullable=False
        ),
        sa.Column(
            "headers", postgresql.JSONB(astext_type=sa.Text()), autoincrement=False, nullable=False
        ),
        sa.Column(
            "pagination",
            postgresql.JSONB(astext_type=sa.Text()),
            autoincrement=False,
            nullable=False,
        ),
        sa.Column(
            "incremental",
            postgresql.JSONB(astext_type=sa.Text()),
            autoincrement=False,
            nullable=False,
        ),
        sa.Column(
            "target", postgresql.JSONB(astext_type=sa.Text()), autoincrement=False, nullable=False
        ),
        sa.Column(
            "field_mapping",
            postgresql.JSONB(astext_type=sa.Text()),
            autoincrement=False,
            nullable=False,
        ),
        sa.Column(
            "hierarchy", postgresql.JSONB(astext_type=sa.Text()), autoincrement=False, nullable=True
        ),
        sa.Column(
            "retention",
            postgresql.JSONB(astext_type=sa.Text()),
            autoincrement=False,
            nullable=False,
        ),
        sa.Column("schedule", sa.VARCHAR(length=120), autoincrement=False, nullable=True),
        sa.Column("enabled", sa.BOOLEAN(), autoincrement=False, nullable=False),
        sa.Column("timeout_seconds", sa.INTEGER(), autoincrement=False, nullable=False),
        sa.Column(
            "created_at",
            postgresql.TIMESTAMP(timezone=True),
            server_default=sa.text("now()"),
            autoincrement=False,
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            postgresql.TIMESTAMP(timezone=True),
            server_default=sa.text("now()"),
            autoincrement=False,
            nullable=False,
        ),
        sa.Column(
            "relations",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            autoincrement=False,
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("data_source_pkey")),
    )
    op.create_index(op.f("ix_data_source_updated_at"), "data_source", ["updated_at"], unique=False)
    op.create_index(op.f("ix_data_source_enabled"), "data_source", ["enabled"], unique=False)
    op.create_table(
        "sync_watermark",
        sa.Column("source_id", sa.VARCHAR(length=64), autoincrement=False, nullable=False),
        sa.Column(
            "last_success_at",
            postgresql.TIMESTAMP(timezone=True),
            autoincrement=False,
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            postgresql.TIMESTAMP(timezone=True),
            server_default=sa.text("now()"),
            autoincrement=False,
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["source_id"],
            ["data_source.id"],
            name=op.f("sync_watermark_source_id_fkey"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("source_id", name=op.f("sync_watermark_pkey")),
    )
    op.drop_table("dataset")
    op.drop_table("data_connection")
