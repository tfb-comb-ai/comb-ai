import re
import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0009_modes_to_skills"
down_revision: str | None = "0008_shares"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"
_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")


def _skill_name(bind: sa.Connection, tenant_id: str, key: str) -> str:
    base = key if _NAME.match(key) else "mode"
    taken = set(
        bind.execute(
            sa.text(
                f"SELECT name FROM {S}.skill WHERE tenant_id = :t AND scope = 'tenant' "
                "AND owner_id = ''"
            ),
            {"t": tenant_id},
        ).scalars()
    )
    name, n = base, 1
    while name in taken:
        suffix = "-mode" if n == 1 else f"-mode{n}"
        name = base[: 64 - len(suffix)] + suffix
        n += 1
    return name


def upgrade() -> None:
    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            f"SELECT tenant_id, key, name, description, prompt, enabled, updated_by FROM {S}.mode "
            "WHERE NOT builtin AND btrim(prompt) <> '' ORDER BY tenant_id, key"
        )
    ).all()
    for row in rows:
        skill_id = uuid.uuid4()
        label = f"原「{row.name}」模式" + (f"：{row.description}" if row.description else "")
        bind.execute(
            sa.text(
                f"INSERT INTO {S}.skill (id, tenant_id, scope, owner_id, name, enabled, "
                "current_version, created_at, updated_at) "
                "VALUES (:id, :t, 'tenant', '', :name, :enabled, 1, now(), now())"
            ),
            {
                "id": skill_id,
                "t": row.tenant_id,
                "name": _skill_name(bind, row.tenant_id, row.key),
                "enabled": row.enabled,
            },
        )
        bind.execute(
            sa.text(
                f"INSERT INTO {S}.skill_version (skill_id, version, description, body, note, "
                "created_by, created_at) VALUES (:id, 1, :d, :b, :note, :by, now())"
            ),
            {
                "id": skill_id,
                "d": label[:1024],
                "b": f"# {row.name}\n\n{row.prompt.strip()}",
                "note": f"由模式「{row.name}」转换"[:200],
                "by": row.updated_by,
            },
        )
    op.drop_table("mode", schema=S)
    bind.execute(sa.text(f"DELETE FROM {S}.setting WHERE key = 'max_tool_rounds'"))


def downgrade() -> None:
    op.create_table(
        "mode",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("key", sa.String(40), primary_key=True),
        sa.Column("name", sa.String(40), nullable=False),
        sa.Column("description", sa.String(200), nullable=False, server_default=""),
        sa.Column("prompt", sa.Text(), nullable=False, server_default=""),
        sa.Column("tools", JSONB()),
        sa.Column("default_model", sa.String(32)),
        sa.Column("examples", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("builtin", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        schema=S,
    )
