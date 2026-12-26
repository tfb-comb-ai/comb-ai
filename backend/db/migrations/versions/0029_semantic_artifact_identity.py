import sqlalchemy as sa
from alembic import op

revision = "0029_semantic_artifact_identity"
down_revision = "0028_python_scripts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("export_job", "query_log"):
        op.alter_column(table, "version_id", existing_type=sa.String(32), type_=sa.String(64))


def downgrade() -> None:

    for table in ("export_job", "query_log"):
        op.alter_column(table, "version_id", existing_type=sa.String(64), type_=sa.String(32))
