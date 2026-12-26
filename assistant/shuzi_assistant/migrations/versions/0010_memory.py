import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0010_memory"
down_revision: str | None = "0009_modes_to_skills"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"
_NOW = sa.text("now()")


def upgrade() -> None:
    op.create_table(
        "memory",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("owner_id", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("title", sa.String(60), nullable=False, server_default=""),
        sa.Column("description", sa.String(300), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("current_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("bindings", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("use_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_used_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_NOW),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=_NOW),
        sa.CheckConstraint("kind IN ('general', 'work')", name="ck_memory_kind"),
        sa.UniqueConstraint("tenant_id", "owner_id", "kind", "title", name="uq_memory_title"),
        schema=S,
    )
    op.create_table(
        "memory_version",
        sa.Column(
            "memory_id",
            sa.Uuid(),
            sa.ForeignKey(f"{S}.memory.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("version", sa.Integer(), primary_key=True),
        sa.Column("title", sa.String(60), nullable=False, server_default=""),
        sa.Column("description", sa.String(300), nullable=False, server_default=""),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("note", sa.String(200), nullable=False, server_default=""),
        sa.Column("source", JSONB(), nullable=False),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_NOW),
        schema=S,
    )
    op.create_table(
        "memory_application",
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey(f"{S}.session.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("message_id", sa.Uuid(), primary_key=True),
        sa.Column("call_id", sa.String(200), primary_key=True),
        sa.Column("memory_id", sa.Uuid()),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_NOW),
        schema=S,
    )
    op.create_table(
        "memory_notice",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("owner_id", sa.String(64), primary_key=True),
        sa.Column("admin_id", sa.String(64), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False, server_default=_NOW),
        schema=S,
    )
    op.add_column("message", sa.Column("memories", JSONB()), schema=S)
    op.alter_column("admin_access_log", "session_id", nullable=True, schema=S)
    op.drop_constraint("ck_admin_access_action", "admin_access_log", schema=S)
    op.create_check_constraint(
        "ck_admin_access_action",
        "admin_access_log",
        "action IN ('view', 'export', 'memory_view')",
        schema=S,
    )

    bind = op.get_bind()
    layers = bind.execute(
        sa.text(
            f"SELECT tenant_id, owner_id, version, body, note, created_by, created_at "
            f"FROM {S}.prompt_layer WHERE scope = 'user' ORDER BY tenant_id, owner_id, version"
        )
    ).all()
    owners: dict[tuple[str, str], uuid.UUID] = {}
    for row in layers:
        key = (row.tenant_id, row.owner_id)
        if key not in owners:
            owners[key] = uuid.uuid4()
            top = max(r.version for r in layers if (r.tenant_id, r.owner_id) == key)
            bind.execute(
                sa.text(
                    f"INSERT INTO {S}.memory (id, tenant_id, owner_id, kind, title, "
                    "current_version) "
                    "VALUES (:id, :t, :o, 'general', '', :v)"
                ),
                {"id": owners[key], "t": row.tenant_id, "o": row.owner_id, "v": top},
            )
        bind.execute(
            sa.text(
                f"INSERT INTO {S}.memory_version (memory_id, version, body, note, source, "
                "created_by, created_at) VALUES (:id, :v, :b, :n, CAST(:source AS jsonb), :by, :at)"
            ),
            {
                "id": owners[key],
                "v": row.version,
                "b": row.body,
                "n": row.note,
                "source": '{"via": "migration"}',
                "by": row.created_by,
                "at": row.created_at,
            },
        )
    bind.execute(sa.text(f"DELETE FROM {S}.prompt_layer WHERE scope = 'user'"))


def downgrade() -> None:
    bind = op.get_bind()
    bind.execute(
        sa.text(
            f"INSERT INTO {S}.prompt_layer (id, tenant_id, scope, owner_id, version, body, note, "
            "created_by, created_at) "
            "SELECT gen_random_uuid(), m.tenant_id, 'user', m.owner_id, v.version, v.body, v.note, "
            f"v.created_by, v.created_at FROM {S}.memory m "
            f"JOIN {S}.memory_version v ON v.memory_id = m.id WHERE m.kind = 'general'"
        )
    )
    bind.execute(sa.text(f"DELETE FROM {S}.admin_access_log WHERE action = 'memory_view'"))
    op.drop_constraint("ck_admin_access_action", "admin_access_log", schema=S)
    op.create_check_constraint(
        "ck_admin_access_action", "admin_access_log", "action IN ('view', 'export')", schema=S
    )
    op.alter_column("admin_access_log", "session_id", nullable=False, schema=S)
    op.drop_column("message", "memories", schema=S)
    op.drop_table("memory_notice", schema=S)
    op.drop_table("memory_application", schema=S)
    op.drop_table("memory_version", schema=S)
    op.drop_table("memory", schema=S)
