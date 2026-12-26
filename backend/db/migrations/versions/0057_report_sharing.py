from alembic import op

revision = "0057_report_sharing"
down_revision = "0056_report_library"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE workspace_file ADD COLUMN source_file_id varchar(36)")
    op.execute("CREATE INDEX ix_workspace_file_source_file_id ON workspace_file(source_file_id)")
    op.execute("""CREATE TABLE workspace_report_share (
      file_id varchar(36) NOT NULL REFERENCES workspace_file(id) ON DELETE CASCADE,
      target_space_id varchar(36) NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
      allow_copy boolean NOT NULL DEFAULT false,
      created_by varchar(64) NOT NULL,
      PRIMARY KEY(file_id, target_space_id))""")
    op.execute(
        "CREATE INDEX ix_workspace_report_share_target ON workspace_report_share(target_space_id)"
    )


def downgrade() -> None:
    op.drop_table("workspace_report_share")
    op.drop_index("ix_workspace_file_source_file_id", table_name="workspace_file")
    op.drop_column("workspace_file", "source_file_id")
