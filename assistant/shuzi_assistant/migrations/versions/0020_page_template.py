from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020_page_template"
down_revision: str | None = "0019_page_component"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"


def upgrade() -> None:
    op.create_table(
        "page_template",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("owner_id", sa.String(64), nullable=False),
        sa.Column("name", sa.String(40), nullable=False),
        sa.Column("description", sa.String(200), nullable=False, server_default=""),
        sa.Column("html", sa.Text(), nullable=False),
        sa.Column("artifact_id", sa.Uuid(), nullable=False),
        sa.Column("artifact_version", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "owner_id",
            "artifact_id",
            "artifact_version",
            name="uq_page_template_source",
        ),
        schema=S,
    )
    op.create_index("ix_page_template_owner", "page_template", ["tenant_id", "owner_id"], schema=S)


def downgrade() -> None:
    op.drop_table("page_template", schema=S)
