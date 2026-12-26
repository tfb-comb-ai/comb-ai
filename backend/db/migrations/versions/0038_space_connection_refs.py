import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0038_space_connection_refs"
down_revision = "0037_workspaces"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "space_connection",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "connection_id",
            sa.String(64),
            sa.ForeignKey("data_connection.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("tables", postgresql.JSONB(), nullable=False),
        sa.Column("config_fingerprint", sa.String(64), nullable=False),
        sa.UniqueConstraint("space_id", "connection_id", name="uq_space_connection"),
    )
    op.create_index("ix_space_connection_source", "space_connection", ["connection_id"])
    op.create_table(
        "space_connection_grant",
        sa.Column(
            "registration_id",
            sa.String(36),
            sa.ForeignKey("space_connection.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "target_space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("tables", postgresql.JSONB(), nullable=False),
    )
    op.create_index(
        "ix_space_connection_grant_target", "space_connection_grant", ["target_space_id"]
    )


def downgrade() -> None:
    op.drop_table("space_connection_grant")
    op.drop_table("space_connection")
