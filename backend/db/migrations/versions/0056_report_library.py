from alembic import op

revision = "0056_report_library"
down_revision = "0055_user_identities_and_tokens"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
      CREATE TABLE workspace_file (
        id varchar(36) PRIMARY KEY,
        space_id varchar(36) NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
        parent_id varchar(36) REFERENCES workspace_file(id),
        name varchar(200) NOT NULL,
        kind varchar(24) NOT NULL CHECK (kind IN ('folder','graphic','perspective')),
        revision integer NOT NULL DEFAULT 1,
        latest_version integer NOT NULL DEFAULT 0,
        published_version integer,
        document jsonb,
        created_by varchar(64) NOT NULL,
        updated_by varchar(64) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        trash_root_id varchar(36)
      );
      CREATE INDEX ix_workspace_file_parent ON workspace_file(space_id,parent_id);
      CREATE INDEX ix_workspace_file_deleted ON workspace_file(deleted_at);
      CREATE UNIQUE INDEX uq_workspace_file_live_name
        ON workspace_file(space_id,coalesce(parent_id,''),name) WHERE deleted_at IS NULL;
      CREATE TABLE workspace_report_version (
        file_id varchar(36) NOT NULL REFERENCES workspace_file(id) ON DELETE CASCADE,
        version integer NOT NULL,
        document jsonb NOT NULL,
        note varchar(1000) NOT NULL,
        actor_id varchar(64) NOT NULL,
        reason varchar(16) NOT NULL CHECK (reason IN ('save','publish','restore')),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(file_id,version)
      )
    """)


def downgrade() -> None:
    op.drop_table("workspace_report_version")
    op.drop_table("workspace_file")
