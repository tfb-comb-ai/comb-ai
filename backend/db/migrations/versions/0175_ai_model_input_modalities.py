import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0175_ai_model_input_modalities"
down_revision = "0174_job_wake_notify"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "ai_model",
        sa.Column(
            "input_modalities",
            JSONB(),
            nullable=False,
            server_default=sa.text("'[\"text\"]'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column("ai_model", "input_modalities")
