import sqlalchemy as sa
from alembic import op

revision = "0080_semantic_model_notes"
down_revision = "0079_workflow_run_user_agent"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "semantic_model_note",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "model_id",
            sa.String(128),
            sa.ForeignKey("semantic_model.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("author_id", sa.String(128), nullable=False),
        sa.Column("author_name", sa.String(200), nullable=False),
        sa.Column("content", sa.Text, nullable=False),
        sa.Column("x", sa.Float, nullable=False),
        sa.Column("y", sa.Float, nullable=False),
        sa.Column("revision", sa.Integer, nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_semantic_model_note_model_id", "semantic_model_note", ["model_id"])


def downgrade() -> None:
    op.drop_index("ix_semantic_model_note_model_id", table_name="semantic_model_note")
    op.drop_table("semantic_model_note")
