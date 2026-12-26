import sqlalchemy as sa
from alembic import op

revision = "0068_semantic_release_identity"
down_revision = "0067_cube_snapshot_set"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("semantic_model_release", sa.Column("id", sa.String(64)))
    op.execute(
        "UPDATE semantic_model_release "
        "SET id = md5(model_id || ':' || artifact_id) "
        "WHERE id IS NULL"
    )
    op.alter_column("semantic_model_release", "id", nullable=False)
    op.create_unique_constraint("uq_semantic_model_release_id", "semantic_model_release", ["id"])

    op.add_column("semantic_model", sa.Column("published_release_id", sa.String(64)))
    op.execute(
        "UPDATE semantic_model AS model SET published_release_id = release.id "
        "FROM semantic_model_release AS release "
        "WHERE release.model_id = model.id "
        "AND release.artifact_id = model.published_artifact_id"
    )
    op.create_foreign_key(
        "fk_semantic_model_published_release",
        "semantic_model",
        "semantic_model_release",
        ["published_release_id"],
        ["id"],
    )


def downgrade() -> None:
    op.drop_constraint("fk_semantic_model_published_release", "semantic_model", type_="foreignkey")
    op.drop_column("semantic_model", "published_release_id")
    op.drop_constraint("uq_semantic_model_release_id", "semantic_model_release", type_="unique")
    op.drop_column("semantic_model_release", "id")
