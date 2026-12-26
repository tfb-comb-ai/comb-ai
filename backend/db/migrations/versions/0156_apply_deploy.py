import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0156_apply_deploy"
down_revision = "0155_code_apply"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("code_apply", sa.Column("requester", JSONB()))
    op.create_index(
        "uq_code_apply_deployment",
        "code_apply",
        ["deployment_id"],
        unique=True,
        postgresql_where=sa.text("deployment_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_code_apply_deployment", table_name="code_apply")
    op.drop_column("code_apply", "requester")
