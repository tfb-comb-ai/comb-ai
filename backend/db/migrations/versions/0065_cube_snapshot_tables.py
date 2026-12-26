import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0065_cube_snapshot_tables"
down_revision = "0064_explore_kind"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "cube_snapshot_publication",
        sa.Column("tables", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
    )


def downgrade() -> None:

    connection = op.get_bind()
    if connection.execute(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM cube_snapshot_publication WHERE tables <> '{}'::jsonb)"
        )
    ).scalar():
        raise RuntimeError("仍有 V2 查询副本，不能删除物理绑定清单")
    op.drop_column("cube_snapshot_publication", "tables")
