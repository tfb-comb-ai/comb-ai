import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0067_cube_snapshot_set"
down_revision = "0066_cube_model_key"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "cube_snapshot_set",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("bindings", JSONB(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_cube_snapshot_set_tenant_id", "cube_snapshot_set", ["tenant_id"])

    op.add_column("cube_model_artifact", sa.Column("snapshot_set_id", sa.String(64)))
    op.create_foreign_key(
        "fk_cube_model_artifact_snapshot_set",
        "cube_model_artifact",
        "cube_snapshot_set",
        ["snapshot_set_id"],
        ["id"],
    )
    op.create_index(
        "ix_cube_model_artifact_snapshot_set_id", "cube_model_artifact", ["snapshot_set_id"]
    )

    op.add_column("semantic_model", sa.Column("published_model_key", sa.String(64)))
    op.add_column("semantic_model", sa.Column("current_snapshot_set_id", sa.String(64)))
    op.create_foreign_key(
        "fk_semantic_model_snapshot_set",
        "semantic_model",
        "cube_snapshot_set",
        ["current_snapshot_set_id"],
        ["id"],
    )

    op.add_column("semantic_model_release", sa.Column("model_key", sa.String(64)))
    op.add_column("semantic_model_release", sa.Column("snapshot_set_id", sa.String(64)))
    op.create_index("ix_semantic_model_release_model_key", "semantic_model_release", ["model_key"])
    op.create_index(
        "ix_semantic_model_release_snapshot_set_id",
        "semantic_model_release",
        ["snapshot_set_id"],
    )
    op.create_foreign_key(
        "fk_semantic_model_release_snapshot_set",
        "semantic_model_release",
        "cube_snapshot_set",
        ["snapshot_set_id"],
        ["id"],
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_semantic_model_release_snapshot_set", "semantic_model_release", type_="foreignkey"
    )
    op.drop_index("ix_semantic_model_release_snapshot_set_id", table_name="semantic_model_release")
    op.drop_index("ix_semantic_model_release_model_key", table_name="semantic_model_release")
    op.drop_column("semantic_model_release", "snapshot_set_id")
    op.drop_column("semantic_model_release", "model_key")

    op.drop_constraint("fk_semantic_model_snapshot_set", "semantic_model", type_="foreignkey")
    op.drop_column("semantic_model", "current_snapshot_set_id")
    op.drop_column("semantic_model", "published_model_key")

    op.drop_index("ix_cube_model_artifact_snapshot_set_id", table_name="cube_model_artifact")
    op.drop_constraint(
        "fk_cube_model_artifact_snapshot_set", "cube_model_artifact", type_="foreignkey"
    )
    op.drop_column("cube_model_artifact", "snapshot_set_id")

    op.drop_index("ix_cube_snapshot_set_tenant_id", table_name="cube_snapshot_set")
    op.drop_table("cube_snapshot_set")
