from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0134_ai_providers_models"
down_revision: str | None = "0133_ai_llm_gateway"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_EMPTY_VISIBILITY = '{"roles": [], "user_ids": []}'


def upgrade() -> None:
    op.create_table(
        "ai_provider",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("name", sa.String(100), nullable=False, unique=True),
        sa.Column("base_url", sa.String(500), nullable=False),
        sa.Column("api_key_enc", sa.String(2000), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_table(
        "ai_model",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "provider_id",
            sa.Integer(),
            sa.ForeignKey("ai_provider.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("model", sa.String(200), nullable=False),
        sa.Column("label", sa.String(200), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("context_window", sa.Integer(), nullable=False, server_default="128000"),
        sa.Column("max_output_tokens", sa.Integer(), nullable=False, server_default="8192"),
        sa.Column("temperature", sa.Float(), nullable=True),
        sa.Column(
            "visibility",
            JSONB(),
            nullable=False,
            server_default=sa.text(f"'{_EMPTY_VISIBILITY}'::jsonb"),
        ),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("provider_id", "model", name="uq_ai_model_provider_model"),
    )
    op.add_column("system_ai_provider", sa.Column("default_model_id", sa.Integer(), nullable=True))

    bind = op.get_bind()

    old = (
        None
        if op.get_context().as_sql
        else bind.execute(
            sa.text(
                "SELECT base_url, model, api_key_enc, context_window, updated_by "
                "FROM system_ai_provider WHERE id = 1"
            )
        ).first()
    )
    if old is not None and old.base_url:
        provider_id = bind.execute(
            sa.text(
                "INSERT INTO ai_provider (name, base_url, api_key_enc, updated_by) "
                "VALUES ('默认服务商', :url, :key, :by) RETURNING id"
            ),
            {"url": old.base_url, "key": old.api_key_enc, "by": old.updated_by},
        ).scalar_one()
        model_id = bind.execute(
            sa.text(
                "INSERT INTO ai_model (provider_id, model, label, context_window, updated_by) "
                "VALUES (:pid, :model, :model, :window, :by) RETURNING id"
            ),
            {
                "pid": provider_id,
                "model": old.model,
                "window": old.context_window,
                "by": old.updated_by,
            },
        ).scalar_one()
        bind.execute(
            sa.text("UPDATE system_ai_provider SET default_model_id = :id WHERE id = 1"),
            {"id": model_id},
        )

    for column in ("base_url", "model", "api_key_enc", "max_steps", "context_window"):
        op.drop_column("system_ai_provider", column)


def downgrade() -> None:
    op.add_column(
        "system_ai_provider",
        sa.Column("context_window", sa.Integer(), nullable=False, server_default="128000"),
    )
    op.add_column(
        "system_ai_provider",
        sa.Column("max_steps", sa.Integer(), nullable=False, server_default="6"),
    )
    for column, size in (("base_url", 500), ("model", 200), ("api_key_enc", 2000)):
        op.add_column(
            "system_ai_provider",
            sa.Column(column, sa.String(size), nullable=False, server_default=""),
        )

    bind = op.get_bind()
    pick = (
        None
        if op.get_context().as_sql
        else bind.execute(
            sa.text(
                "SELECT p.base_url, p.api_key_enc, m.model, m.context_window "
                "FROM ai_model m JOIN ai_provider p ON p.id = m.provider_id "
                "LEFT JOIN system_ai_provider s ON s.default_model_id = m.id "
                "ORDER BY (s.id IS NULL), m.sort_order, m.id LIMIT 1"
            )
        ).first()
    )
    if pick is not None:
        bind.execute(
            sa.text(
                "INSERT INTO system_ai_provider (id, updated_by) VALUES (1, '') "
                "ON CONFLICT (id) DO NOTHING"
            )
        )
        bind.execute(
            sa.text(
                "UPDATE system_ai_provider SET base_url = :url, api_key_enc = :key, "
                "model = :model, context_window = :window WHERE id = 1"
            ),
            {
                "url": pick.base_url,
                "key": pick.api_key_enc,
                "model": pick.model,
                "window": pick.context_window,
            },
        )

    op.alter_column("system_ai_provider", "base_url", server_default=None)
    op.alter_column("system_ai_provider", "model", server_default=None)
    op.alter_column("system_ai_provider", "api_key_enc", server_default=None)

    op.drop_column("system_ai_provider", "default_model_id")
    op.drop_table("ai_model")
    op.drop_table("ai_provider")
