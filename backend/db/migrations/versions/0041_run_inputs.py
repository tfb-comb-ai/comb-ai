import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0041_run_inputs"
down_revision = "0040_variables"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "workflow_run",
        sa.Column(
            "inputs",
            postgresql.JSONB,
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column("workflow_run", "inputs")
