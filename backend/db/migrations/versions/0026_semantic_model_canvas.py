import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0026_semantic_model_canvas"
down_revision = "0025_job_management"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "semantic_model",
        sa.Column("id", sa.String(128), primary_key=True),
        sa.Column("draft", postgresql.JSONB(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("published_revision", sa.String(64)),
        sa.Column("published_artifact_id", sa.String(64)),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_table(
        "semantic_model_release",
        sa.Column("model_id", sa.String(128), sa.ForeignKey("semantic_model.id"), primary_key=True),
        sa.Column(
            "artifact_id", sa.String(64), sa.ForeignKey("cube_model_artifact.id"), primary_key=True
        ),
        sa.Column("semantic_revision", sa.String(64), nullable=False),
        sa.Column("cube_metadata", postgresql.JSONB(), nullable=False),
        sa.Column(
            "published_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index(
        "ix_semantic_model_release_semantic_revision",
        "semantic_model_release",
        ["semantic_revision"],
    )


def downgrade() -> None:
    op.drop_table("semantic_model_release")
    op.drop_table("semantic_model")
