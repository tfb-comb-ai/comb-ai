import sqlalchemy as sa
from alembic import op

revision = "0033_version_references"
down_revision = "0032_asset_catalog"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "version_reference",
        sa.Column("source_id", sa.String(64), primary_key=True),
        sa.Column("version_id", sa.String(32), primary_key=True),
        sa.Column("kind", sa.String(32), primary_key=True),
        sa.Column("owner_id", sa.String(200), primary_key=True),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.ForeignKeyConstraint(
            ["source_id", "version_id"],
            ["data_version.source_id", "data_version.version_id"],
            ondelete="CASCADE",
        ),
    )

    op.execute("""
        INSERT INTO version_reference(source_id, version_id, kind, owner_id)
        SELECT DISTINCT s.value->>'dataset_id', s.value->>'version', 'publication', m.id
        FROM semantic_model m JOIN cube_model_artifact a ON a.id = m.published_artifact_id
        CROSS JOIN LATERAL jsonb_each(a.definition->'snapshots') s
        JOIN data_version v ON v.source_id = s.value->>'dataset_id'
                           AND v.version_id = s.value->>'version'
        WHERE v.status = 'ready'
        ON CONFLICT DO NOTHING
    """)


def downgrade() -> None:
    op.drop_table("version_reference")
