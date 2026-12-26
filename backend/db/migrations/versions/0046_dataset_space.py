import sqlalchemy as sa
from alembic import op

revision = "0046_dataset_space"
down_revision = "0045_workflow_identity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("dataset", sa.Column("space_id", sa.String(36), nullable=True))
    op.create_foreign_key(
        "fk_dataset_space", "dataset", "workspace", ["space_id"], ["id"], ondelete="SET NULL"
    )


def downgrade() -> None:
    op.drop_constraint("fk_dataset_space", "dataset", type_="foreignkey")
    op.drop_column("dataset", "space_id")
