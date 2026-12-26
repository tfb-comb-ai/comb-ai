from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0004_config"
down_revision: str | None = "0003_compaction"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"


def _at(name: str = "created_at") -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=False)


def upgrade() -> None:
    op.add_column("session", sa.Column("hidden_at", sa.DateTime(timezone=True)), schema=S)

    op.create_table(
        "prompt_layer",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("scope", sa.String(8), nullable=False),
        sa.Column("owner_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("note", sa.String(200), nullable=False, server_default=""),
        sa.Column("created_by", sa.String(64), nullable=False),
        _at(),
        sa.CheckConstraint("scope IN ('tenant', 'user')", name="ck_prompt_layer_scope"),
        sa.UniqueConstraint("tenant_id", "scope", "owner_id", "version", name="uq_prompt_layer"),
        schema=S,
    )

    op.create_table(
        "skill",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("scope", sa.String(8), nullable=False),
        sa.Column("owner_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("name", sa.String(64), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("current_version", sa.Integer(), nullable=False, server_default="1"),
        _at(),
        _at("updated_at"),
        sa.CheckConstraint("scope IN ('tenant', 'user')", name="ck_skill_scope"),
        sa.UniqueConstraint("tenant_id", "scope", "owner_id", "name", name="uq_skill_name"),
        schema=S,
    )
    op.create_table(
        "skill_version",
        sa.Column(
            "skill_id",
            sa.Uuid(),
            sa.ForeignKey(f"{S}.skill.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("version", sa.Integer(), primary_key=True),
        sa.Column("description", sa.String(1024), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("note", sa.String(200), nullable=False, server_default=""),
        sa.Column("created_by", sa.String(64), nullable=False),
        _at(),
        schema=S,
    )

    op.create_table(
        "capability",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("kind", sa.String(16), primary_key=True),
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        _at("updated_at"),
        sa.CheckConstraint("kind IN ('tool')", name="ck_capability_kind"),
        schema=S,
    )
    op.create_table(
        "setting",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("value", JSONB(), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        _at("updated_at"),
        schema=S,
    )

    op.create_table(
        "config_audit",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("action", sa.String(64), nullable=False),
        sa.Column("target", sa.String(200), nullable=False, server_default=""),
        sa.Column("detail", JSONB(), nullable=False, server_default="{}"),
        _at("at"),
        schema=S,
    )
    op.create_index("ix_config_audit_tenant_at", "config_audit", ["tenant_id", "at"], schema=S)

    op.create_table(
        "admin_access_log",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("admin_id", sa.String(64), nullable=False),
        sa.Column("owner_id", sa.String(64), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=False),
        sa.Column("action", sa.String(16), nullable=False),
        _at("at"),
        sa.CheckConstraint("action IN ('view', 'export')", name="ck_admin_access_action"),
        schema=S,
    )
    op.create_index("ix_admin_access_tenant_at", "admin_access_log", ["tenant_id", "at"], schema=S)


def downgrade() -> None:
    op.drop_table("admin_access_log", schema=S)
    op.drop_table("config_audit", schema=S)
    op.drop_table("setting", schema=S)
    op.drop_table("capability", schema=S)
    op.drop_table("skill_version", schema=S)
    op.drop_table("skill", schema=S)
    op.drop_table("prompt_layer", schema=S)
    op.drop_column("session", "hidden_at", schema=S)
