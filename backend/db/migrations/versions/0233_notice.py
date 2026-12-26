import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0233_notice"
down_revision = "0232_workspace_code_len"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "notice",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("event_key", sa.String(200), nullable=False),
        sa.Column("space_id", sa.String(36)),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("ref_id", sa.String(64), nullable=False),
        sa.Column("title", sa.String(200), nullable=False, server_default=""),
        sa.Column("resources", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("actor", sa.String(64), nullable=False, server_default=""),
        sa.Column("detail", sa.Text(), nullable=False, server_default=""),
        sa.Column("read_at", sa.DateTime(timezone=True)),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("uq_notice_event", "notice", ["tenant_id", "user_id", "event_key"], unique=True)
    op.create_index("ix_notice_user", "notice", ["tenant_id", "user_id", "created_at"])
    op.create_index("ix_notice_created", "notice", ["created_at"])


def downgrade() -> None:
    op.drop_table("notice")
