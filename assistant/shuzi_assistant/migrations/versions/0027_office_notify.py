from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0027_office_notify"
down_revision: str | None = "0026_office_presence"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"


def upgrade() -> None:
    op.drop_table("office_presence", schema=SCHEMA)
    op.execute(
        f"""
        CREATE OR REPLACE FUNCTION {SCHEMA}.office_notify() RETURNS trigger AS $$
        BEGIN
          IF TG_OP = 'DELETE' THEN
            IF OLD.kind = 'office' THEN
              PERFORM pg_notify('shuzi_office', json_build_object('t', 'v', 'f', OLD.id)::text);
            END IF;
          ELSIF NEW.kind = 'office' AND (NEW.latest_version IS DISTINCT FROM OLD.latest_version
              OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
              OR NEW.hidden_at IS DISTINCT FROM OLD.hidden_at) THEN
            PERFORM pg_notify('shuzi_office', json_build_object('t', 'v', 'f', NEW.id)::text);
          END IF;
          RETURN NULL;
        END $$ LANGUAGE plpgsql
        """
    )
    op.execute(
        f"CREATE TRIGGER artifact_office_notify AFTER UPDATE OR DELETE ON {SCHEMA}.artifact "
        f"FOR EACH ROW EXECUTE FUNCTION {SCHEMA}.office_notify()"
    )


def downgrade() -> None:
    op.execute(f"DROP TRIGGER IF EXISTS artifact_office_notify ON {SCHEMA}.artifact")
    op.execute(f"DROP FUNCTION IF EXISTS {SCHEMA}.office_notify()")
    op.create_table(
        "office_presence",
        sa.Column(
            "artifact_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.artifact.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("client_id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("display_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("kind", sa.String(16), nullable=False, server_default="user"),
        sa.Column("position", postgresql.JSONB(), nullable=True),
        sa.Column("seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('user', 'assistant')", name="ck_office_presence_kind"),
        schema=SCHEMA,
    )
