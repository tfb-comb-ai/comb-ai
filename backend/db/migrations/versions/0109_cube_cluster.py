from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0109_cube_cluster"
down_revision: str | None = "0108_semantic_server"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _now(name: str) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())


def _flag(name: str) -> sa.Column:
    return sa.Column(name, sa.Boolean(), nullable=False, server_default=sa.text("false"))


def upgrade() -> None:
    op.create_table(
        "cube_cluster",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("name", sa.String(64), nullable=False, server_default=""),
        _flag("is_default"),
        sa.Column("target_version", sa.String(16), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="0"),
        _now("updated_at"),
    )
    op.create_table(
        "cube_join_token",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "cluster_id",
            sa.String(32),
            sa.ForeignKey("cube_cluster.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("prefix", sa.String(16), nullable=False, server_default=""),
        sa.Column("created_by", sa.String(64), nullable=False),
        _now("created_at"),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "cube_node",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "cluster_id",
            sa.String(32),
            sa.ForeignKey("cube_cluster.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("hostname", sa.String(255), nullable=False, server_default=""),
        sa.Column("address", sa.String(255), nullable=False, server_default=""),
        sa.Column(
            "token_id",
            sa.String(36),
            sa.ForeignKey("cube_join_token.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("agent_version", sa.String(64), nullable=False, server_default=""),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        _flag("removed"),
        _now("created_at"),
    )
    op.create_table(
        "cube_instance",
        sa.Column("id", sa.String(96), primary_key=True),
        sa.Column(
            "node_id",
            sa.String(64),
            sa.ForeignKey("cube_node.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("service", sa.String(32), nullable=False),
        sa.Column("url", sa.String(255), nullable=False, server_default=""),
        sa.Column("version", sa.String(16), nullable=True),
        sa.Column("target_version", sa.String(16), nullable=True),
        _flag("ready"),
        _flag("ever_ready"),
        _flag("drained"),
        sa.Column("generation", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("running_generation", sa.Integer(), nullable=True),
        sa.Column("env_hash", sa.String(64), nullable=False, server_default=""),
        _flag("fallback"),
        sa.Column("error", sa.Text(), nullable=False, server_default=""),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reported_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "cube_rolling_job",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "cluster_id",
            sa.String(32),
            sa.ForeignKey("cube_cluster.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("target_version", sa.String(16), nullable=True),
        sa.Column(
            "instances", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("step", sa.String(32), nullable=False),
        sa.Column("step_started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("error", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_by", sa.String(64), nullable=False),
        _now("created_at"),
        _now("updated_at"),
    )
    op.create_index(
        "uq_cube_rolling_job_running",
        "cube_rolling_job",
        ["cluster_id"],
        unique=True,
        postgresql_where=sa.text("status = 'running'"),
    )

    from modules.cube_gateway.versions import DEFAULT_VERSION

    op.execute(
        "INSERT INTO cube_cluster (id, name, is_default, target_version)"
        f" VALUES ('default', '默认集群', true, '{DEFAULT_VERSION}')"
    )

    op.execute(
        "INSERT INTO cube_node (id, cluster_id, role, last_seen_at)"
        " SELECT 'local', 'default', 'primary', max(reported_at) FROM semantic_server_status"
        " HAVING count(*) > 0"
    )
    op.execute(
        "INSERT INTO cube_instance (id, node_id, service, running_generation, env_hash,"
        " fallback, started_at, reported_at)"
        " SELECT 'local:' || service, 'local', service, generation, env_hash, fallback,"
        " started_at, reported_at FROM semantic_server_status"
        " WHERE service IN ('cube', 'cube-refresh-worker', 'cubestore')"
    )

    op.execute(
        "UPDATE cube_instance i SET generation = COALESCE((s.restart ->> i.service)::int, 0)"
        " FROM system_semantic_server s WHERE s.id = 1"
    )
    op.drop_table("semantic_server_status")
    op.drop_column("system_semantic_server", "restart")


def downgrade() -> None:
    op.add_column(
        "system_semantic_server",
        sa.Column(
            "restart", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
    )
    op.create_table(
        "semantic_server_status",
        sa.Column("service", sa.String(32), primary_key=True),
        sa.Column("generation", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("env_hash", sa.String(64), nullable=False, server_default=""),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        _flag("fallback"),
        _now("reported_at"),
    )
    op.drop_table("cube_rolling_job")
    op.drop_table("cube_instance")
    op.drop_table("cube_node")
    op.drop_table("cube_join_token")
    op.drop_table("cube_cluster")
