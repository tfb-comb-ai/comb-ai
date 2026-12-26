from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0107_download_center"
down_revision: str | None = "0106_data_connection_warehouse"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "export_job",
        sa.Column("kind", sa.String(32), nullable=False, server_default="query"),
    )
    op.add_column(
        "export_job", sa.Column("title", sa.String(300), nullable=False, server_default="")
    )
    op.add_column(
        "export_job",
        sa.Column(
            "request",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column("export_job", sa.Column("size_bytes", sa.BigInteger(), nullable=True))
    op.add_column("export_job", sa.Column("content", sa.LargeBinary(), nullable=True))
    op.add_column("export_job", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))
    op.alter_column("export_job", "query", nullable=True)
    op.create_index(
        "ix_export_job_owner_created",
        "export_job",
        ["tenant_id", "actor_type", "requested_by", "created_at"],
    )


def downgrade() -> None:
    op.execute("DELETE FROM export_job WHERE kind <> 'query'")
    op.drop_index("ix_export_job_owner_created", table_name="export_job")
    op.alter_column("export_job", "query", nullable=False)
    for column in ("deleted_at", "content", "size_bytes", "request", "title", "kind"):
        op.drop_column("export_job", column)
