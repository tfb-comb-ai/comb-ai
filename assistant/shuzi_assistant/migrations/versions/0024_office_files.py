from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0024_office_files"
down_revision: str | None = "0023_office_exec"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"


def upgrade() -> None:
    op.add_column("artifact", sa.Column("tenant_id", sa.String(64)), schema=SCHEMA)
    op.add_column("artifact", sa.Column("owner_id", sa.String(64)), schema=SCHEMA)
    op.add_column("artifact", sa.Column("space_id", sa.String(64)), schema=SCHEMA)
    op.add_column("artifact", sa.Column("hidden_at", sa.DateTime(timezone=True)), schema=SCHEMA)
    op.add_column("artifact_version", sa.Column("actor_id", sa.String(64)), schema=SCHEMA)
    op.create_table(
        "session_file",
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.session.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "artifact_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.artifact.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        schema=SCHEMA,
    )
    op.create_index("ix_session_file_artifact", "session_file", ["artifact_id"], schema=SCHEMA)
    op.execute(
        f"""
        UPDATE {SCHEMA}.artifact a
           SET tenant_id = s.tenant_id, owner_id = s.user_id, space_id = s.space_id,
               hidden_at = s.hidden_at
          FROM {SCHEMA}.session s
         WHERE a.session_id = s.id AND a.kind = 'office'
        """
    )
    op.execute(
        f"""
        INSERT INTO {SCHEMA}.session_file (session_id, artifact_id, created_at)
        SELECT session_id, id, created_at FROM {SCHEMA}.artifact WHERE kind = 'office'
        """
    )
    op.alter_column("artifact", "session_id", nullable=True, schema=SCHEMA)
    op.execute(f"UPDATE {SCHEMA}.artifact SET session_id = NULL WHERE kind = 'office'")
    op.create_check_constraint(
        "ck_artifact_office_owner",
        "artifact",
        "(kind = 'office') = (session_id IS NULL) "
        "AND (kind <> 'office' OR (tenant_id IS NOT NULL AND owner_id IS NOT NULL))",
        schema=SCHEMA,
    )
    op.create_index(
        "ix_artifact_owner_space",
        "artifact",
        ["tenant_id", "owner_id", "space_id", "updated_at"],
        schema=SCHEMA,
        postgresql_where=sa.text("kind = 'office'"),
    )
    op.drop_index("ix_office_blob_session", table_name="office_blob", schema=SCHEMA)
    op.drop_column("office_blob", "session_id", schema=SCHEMA)
    op.drop_column("office_blob", "owner_id", schema=SCHEMA)


def downgrade() -> None:
    op.add_column("office_blob", sa.Column("owner_id", sa.String(64)), schema=SCHEMA)
    op.add_column(
        "office_blob",
        sa.Column(
            "session_id", sa.Uuid(), sa.ForeignKey(f"{SCHEMA}.session.id", ondelete="CASCADE")
        ),
        schema=SCHEMA,
    )
    op.drop_index("ix_artifact_owner_space", table_name="artifact", schema=SCHEMA)
    op.drop_constraint("ck_artifact_office_owner", "artifact", schema=SCHEMA)
    op.execute(
        f"""
        UPDATE {SCHEMA}.artifact a
           SET session_id = (
               SELECT f.session_id FROM {SCHEMA}.session_file f
                WHERE f.artifact_id = a.id ORDER BY f.created_at, f.session_id LIMIT 1)
         WHERE a.kind = 'office'
        """
    )

    op.execute(f"DELETE FROM {SCHEMA}.artifact WHERE kind = 'office' AND session_id IS NULL")
    op.execute(
        f"""
        UPDATE {SCHEMA}.office_blob b
           SET owner_id = a.owner_id, session_id = a.session_id
          FROM {SCHEMA}.artifact a
         WHERE b.artifact_id = a.id
        """
    )
    op.alter_column("office_blob", "owner_id", nullable=False, schema=SCHEMA)
    op.alter_column("office_blob", "session_id", nullable=False, schema=SCHEMA)
    op.create_index("ix_office_blob_session", "office_blob", ["session_id"], schema=SCHEMA)
    op.alter_column("artifact", "session_id", nullable=False, schema=SCHEMA)
    op.drop_index("ix_session_file_artifact", table_name="session_file", schema=SCHEMA)
    op.drop_table("session_file", schema=SCHEMA)
    op.drop_column("artifact_version", "actor_id", schema=SCHEMA)
    op.drop_column("artifact", "hidden_at", schema=SCHEMA)
    op.drop_column("artifact", "space_id", schema=SCHEMA)
    op.drop_column("artifact", "owner_id", schema=SCHEMA)
    op.drop_column("artifact", "tenant_id", schema=SCHEMA)
