import sqlalchemy as sa
from alembic import op

revision = "0176_system_license"
down_revision = "0175_ai_model_input_modalities"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "system_license",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("token", sa.Text(), nullable=True),
        sa.Column("max_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("id = 1", name="ck_system_license_singleton"),
    )
    op.execute("INSERT INTO system_license (id) VALUES (1)")


def downgrade() -> None:
    op.drop_table("system_license")
