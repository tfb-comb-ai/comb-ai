import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0042_error_handlers"
down_revision = "0041_run_inputs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "workflow",
        sa.Column(
            "error_handlers",
            postgresql.JSONB,
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column("workflow", "error_handlers")
