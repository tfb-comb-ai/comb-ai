import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0166_code_apply_review"
down_revision = "0165_builder_preset_roles"
branch_labels = None
depends_on = None

OLD = "state IN ('checked','queued','building','applied','failed','stale')"
NEW = (
    "state IN ('checked','queued','building','applied','failed','stale',"
    "'pending_review','approved','returned','withdrawn')"
)


def upgrade() -> None:
    op.add_column("code_apply", sa.Column("request", postgresql.JSONB(), nullable=True))
    op.add_column("code_apply", sa.Column("approved_by", sa.String(64), nullable=True))
    op.add_column("code_apply", sa.Column("result_id", sa.String(36), nullable=True))
    op.drop_constraint("ck_code_apply_state", "code_apply", type_="check")
    op.create_check_constraint("ck_code_apply_state", "code_apply", NEW)


def downgrade() -> None:
    op.execute(
        "DELETE FROM code_apply WHERE state IN ('pending_review','approved','returned','withdrawn')"
    )
    op.drop_constraint("ck_code_apply_state", "code_apply", type_="check")
    op.create_check_constraint("ck_code_apply_state", "code_apply", OLD)
    op.drop_column("code_apply", "result_id")
    op.drop_column("code_apply", "approved_by")
    op.drop_column("code_apply", "request")
