import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0020_cube_core"
down_revision = "0019_semantic_view"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("metric", sa.Column("native_measure", postgresql.JSONB(), nullable=True))
    op.create_table(
        "cube_model_artifact",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("semantic_revision", sa.String(64), nullable=False),
        sa.Column("source_id", sa.String(128), nullable=False),
        sa.Column("version_id", sa.String(32), nullable=False),
        sa.Column("definition", postgresql.JSONB(), nullable=False),
        sa.Column("model", postgresql.JSONB(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index(
        "ix_cube_model_artifact_semantic_revision", "cube_model_artifact", ["semantic_revision"]
    )


def downgrade() -> None:

    if (
        op.get_bind()
        .execute(sa.text("SELECT 1 FROM metric WHERE native_measure IS NOT NULL LIMIT 1"))
        .first()
    ):
        raise RuntimeError("仍有 Cube 原生指标，禁止降级丢弃计算口径")
    op.drop_index("ix_cube_model_artifact_semantic_revision", table_name="cube_model_artifact")
    op.drop_table("cube_model_artifact")
    op.drop_column("metric", "native_measure")
