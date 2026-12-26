import sqlalchemy as sa
from alembic import op

revision = "0039_credential_versions"
down_revision = "0038_space_connection_refs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "credential_version",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "name",
            sa.String(64),
            sa.ForeignKey("flow_credential.name", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("version", sa.Integer, nullable=False),
        sa.Column("secret_enc", sa.Text, nullable=True),
        sa.Column("fingerprint", sa.String(32), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("reason", sa.Text, nullable=False, server_default=""),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("superseded_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("name", "version", name="uq_credential_version"),
    )
    op.create_index("ix_credential_version_name_at", "credential_version", ["name", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_credential_version_name_at", table_name="credential_version")
    op.drop_table("credential_version")
