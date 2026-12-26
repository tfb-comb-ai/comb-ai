from alembic import op

revision = "0174_job_wake_notify"
down_revision = "0173_report_audit_action"
branch_labels = None
depends_on = None

TABLES = ("code_deployment", "export_job", "landing_job", "collection_job", "workflow_run")


def upgrade() -> None:
    op.execute(
        "CREATE OR REPLACE FUNCTION shuzi_wake_scheduler() RETURNS trigger AS $$ "
        "BEGIN PERFORM pg_notify('shuzi_wake', TG_TABLE_NAME); RETURN NULL; END; "
        "$$ LANGUAGE plpgsql"
    )
    for table in TABLES:
        op.execute(
            f"CREATE TRIGGER {table}_wake AFTER INSERT ON {table} "
            "FOR EACH STATEMENT EXECUTE FUNCTION shuzi_wake_scheduler()"
        )


def downgrade() -> None:
    for table in TABLES:
        op.execute(f"DROP TRIGGER IF EXISTS {table}_wake ON {table}")
    op.execute("DROP FUNCTION IF EXISTS shuzi_wake_scheduler()")
