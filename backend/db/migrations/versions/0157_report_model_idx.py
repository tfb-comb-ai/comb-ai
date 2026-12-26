from alembic import op

revision = "0157_report_model_idx"
down_revision = "0156_apply_deploy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "CREATE INDEX ix_workspace_file_model ON workspace_file "
        "((document -> 'binding' -> 'model' ->> 'id')) WHERE deleted_at IS NULL"
    )
    op.execute(
        "CREATE INDEX ix_workspace_file_dashboard_models ON workspace_file USING gin "
        "(jsonb_path_query_array(document, '$.config.charts.*.binding.model.id')) "
        "WHERE deleted_at IS NULL AND kind = 'dashboard'"
    )


def downgrade() -> None:
    op.execute("DROP INDEX ix_workspace_file_dashboard_models")
    op.execute("DROP INDEX ix_workspace_file_model")
