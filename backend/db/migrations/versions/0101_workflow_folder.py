import sqlalchemy as sa
from alembic import op

revision = "0101_workflow_folder"
down_revision = "0100_folder_authorization"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("workflow", sa.Column("folder_id", sa.String(36), nullable=True))
    op.create_foreign_key("fk_workflow_folder", "workflow", "workspace_file", ["folder_id"], ["id"])
    op.create_index("ix_workflow_space_folder", "workflow", ["space_id", "folder_id"])
    op.create_check_constraint(
        "ck_workflow_folder_space", "workflow", "folder_id IS NULL OR space_id IS NOT NULL"
    )


def downgrade() -> None:

    op.execute("""DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM workflow WHERE folder_id IS NOT NULL) THEN
            RAISE EXCEPTION '存在目录工作流，不能无损降级';
        END IF;
    END $$""")
    op.drop_constraint("ck_workflow_folder_space", "workflow", type_="check")
    op.drop_index("ix_workflow_space_folder", table_name="workflow")
    op.drop_constraint("fk_workflow_folder", "workflow", type_="foreignkey")
    op.drop_column("workflow", "folder_id")
