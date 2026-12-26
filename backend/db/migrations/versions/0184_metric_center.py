import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0184_metric_center"
down_revision = "0183_report_portal"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "metric_domain",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, index=True),
        sa.Column(
            "parent_id", sa.String(36), sa.ForeignKey("metric_domain.id", ondelete="CASCADE")
        ),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("position", sa.Integer, nullable=False, server_default="0"),
    )
    op.create_table(
        "metric_certifier",
        sa.Column(
            "domain_id",
            sa.String(36),
            sa.ForeignKey("metric_domain.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, index=True),
    )
    op.add_column("metric", sa.Column("member_lineage", sa.String(300)))
    op.execute("UPDATE metric SET member_lineage = member")
    op.alter_column("metric", "member_lineage", nullable=False)
    op.drop_index("ix_metric_release_id", table_name="metric")
    op.drop_column("metric", "release_id")
    op.drop_column("metric", "member")
    op.drop_column("metric", "view_name")
    op.alter_column("metric", "owner", new_column_name="owner_id")
    for _name, column in (
        ("name_key", sa.Column("name_key", sa.String(200), nullable=False, server_default="")),
        ("definition", sa.Column("definition", sa.Text, nullable=False, server_default="")),
        ("usage_notes", sa.Column("usage_notes", sa.Text, nullable=False, server_default="")),
        (
            "domain_id",
            sa.Column(
                "domain_id",
                sa.String(36),
                sa.ForeignKey("metric_domain.id", ondelete="SET NULL"),
            ),
        ),
        ("tags", sa.Column("tags", JSONB, nullable=False, server_default="[]")),
        ("tech_owner_id", sa.Column("tech_owner_id", sa.String(64))),
        ("additivity", sa.Column("additivity", sa.String(16))),
        ("status", sa.Column("status", sa.String(16), nullable=False, server_default="draft")),
        ("certified_by", sa.Column("certified_by", sa.String(64))),
        ("certified_at", sa.Column("certified_at", sa.DateTime(timezone=True))),
        ("certified_fingerprint", sa.Column("certified_fingerprint", sa.String(64))),
        ("replaced_by", sa.Column("replaced_by", sa.String(64))),
        ("checked_release_id", sa.Column("checked_release_id", sa.String(64))),
        ("created_by", sa.Column("created_by", sa.String(64))),
    ):
        op.add_column("metric", column)
    op.execute("UPDATE metric SET name_key = lower(regexp_replace(name, '\\s+', '', 'g'))")
    op.create_index("ix_metric_domain_id", "metric", ["domain_id"])
    op.create_unique_constraint(
        "uq_metric_member", "metric", ["tenant_id", "model_id", "member_lineage"]
    )
    op.create_index(
        "uq_metric_standard_name",
        "metric",
        ["tenant_id", "name_key"],
        unique=True,
        postgresql_where=sa.text("status IN ('certified', 'review')"),
    )
    op.create_check_constraint(
        "ck_metric_status", "metric", "status IN ('draft','certified','review','deprecated')"
    )
    op.create_check_constraint(
        "ck_metric_additivity",
        "metric",
        "additivity IS NULL OR additivity IN ('additive','semi','non')",
    )
    op.drop_constraint("ck_metric_rev_action", "metric_revision", type_="check")
    op.create_check_constraint(
        "ck_metric_rev_action",
        "metric_revision",
        "action IN ('create','update','delete','status')",
    )


def downgrade() -> None:
    op.execute("DELETE FROM metric_revision WHERE action = 'status'")
    op.drop_constraint("ck_metric_rev_action", "metric_revision", type_="check")
    op.create_check_constraint(
        "ck_metric_rev_action", "metric_revision", "action IN ('create','update','delete')"
    )
    op.drop_constraint("ck_metric_additivity", "metric", type_="check")
    op.drop_constraint("ck_metric_status", "metric", type_="check")
    op.drop_index("uq_metric_standard_name", table_name="metric")
    op.drop_constraint("uq_metric_member", "metric", type_="unique")
    op.drop_index("ix_metric_domain_id", table_name="metric")
    for name in (
        "created_by",
        "checked_release_id",
        "replaced_by",
        "certified_fingerprint",
        "certified_at",
        "certified_by",
        "status",
        "additivity",
        "tech_owner_id",
        "tags",
        "domain_id",
        "usage_notes",
        "definition",
        "name_key",
    ):
        op.drop_column("metric", name)
    op.alter_column("metric", "owner_id", new_column_name="owner")
    op.add_column("metric", sa.Column("view_name", sa.String(128)))
    op.add_column("metric", sa.Column("member", sa.String(256)))
    op.add_column("metric", sa.Column("release_id", sa.String(64)))
    op.execute("UPDATE metric SET member = member_lineage, view_name = '', release_id = ''")
    op.alter_column("metric", "view_name", nullable=False)
    op.alter_column("metric", "member", nullable=False)
    op.alter_column("metric", "release_id", nullable=False)
    op.create_index("ix_metric_release_id", "metric", ["release_id"])
    op.drop_column("metric", "member_lineage")
    op.drop_table("metric_certifier")
    op.drop_table("metric_domain")
