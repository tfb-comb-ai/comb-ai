import sqlalchemy as sa
from alembic import op

revision = "0090_semantic_model_space"
down_revision = "0089_dataapp_kind"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("semantic_model", sa.Column("space_id", sa.String(36), nullable=True))
    op.create_foreign_key(
        "fk_semantic_model_space",
        "semantic_model",
        "workspace",
        ["space_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_semantic_model_space", "semantic_model", ["space_id"])


def downgrade() -> None:
    op.drop_index("ix_semantic_model_space", table_name="semantic_model")
    op.drop_constraint("fk_semantic_model_space", "semantic_model", type_="foreignkey")
    op.drop_column("semantic_model", "space_id")
