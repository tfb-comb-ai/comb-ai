from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0113_jdbc_driver"
down_revision: str | None = "0112_cube_release"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "jdbc_driver",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("driver", sa.String(32), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=True, unique=True),
        sa.Column("filename", sa.String(255), nullable=False, server_default=""),
        sa.Column("version", sa.String(64), nullable=False, server_default=""),
        sa.Column("driver_class", sa.String(255), nullable=False, server_default=""),
        sa.Column("size", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("error", sa.Text(), nullable=False, server_default=""),
        sa.Column("content", sa.LargeBinary(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("created_by", sa.String(255), nullable=False, server_default=""),
        sa.CheckConstraint("source IN ('download','upload')", name="ck_jdbc_driver_source"),
        sa.CheckConstraint(
            "status IN ('downloading','ready','failed')", name="ck_jdbc_driver_status"
        ),
    )
    op.create_index(
        "uq_jdbc_driver_active",
        "jdbc_driver",
        ["driver"],
        unique=True,
        postgresql_where=sa.text("active"),
    )
    op.create_index(
        "uq_jdbc_driver_downloading",
        "jdbc_driver",
        ["driver"],
        unique=True,
        postgresql_where=sa.text("status = 'downloading'"),
    )
    op.add_column("cube_node", sa.Column("jars", postgresql.JSONB(), nullable=True))
    op.add_column(
        "cube_node", sa.Column("jars_error", sa.Text(), nullable=False, server_default="")
    )
    op.add_column("cube_instance", sa.Column("jars", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("cube_instance", "jars")
    op.drop_column("cube_node", "jars_error")
    op.drop_column("cube_node", "jars")
    op.drop_index("uq_jdbc_driver_downloading", table_name="jdbc_driver")
    op.drop_index("uq_jdbc_driver_active", table_name="jdbc_driver")
    op.drop_table("jdbc_driver")
