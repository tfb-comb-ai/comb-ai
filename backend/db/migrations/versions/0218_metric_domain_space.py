import sqlalchemy as sa
from alembic import op

revision = "0218_metric_domain_space"
down_revision = "0217_metric_attrs"
branch_labels = None
depends_on = None

COPY = "md5({space} || '/' || {id})::uuid::text"


def upgrade() -> None:
    op.add_column(
        "metric_domain",
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE", name="fk_metric_domain_space"),
        ),
    )
    op.create_index("ix_metric_domain_space_id", "metric_domain", ["space_id"])

    op.execute(
        """
        UPDATE metric SET space_id = m.space_id
        FROM semantic_model m
        WHERE metric.space_id IS NULL AND m.id = metric.model_id AND m.space_id IS NOT NULL
          AND m.environment_id IS NULL AND m.deleted_at IS NULL
          AND m.published_release_id IS NOT NULL
        """
    )
    spaces = "SELECT DISTINCT tenant_id, space_id FROM metric WHERE space_id IS NOT NULL"
    op.execute(
        f"""
        INSERT INTO metric_domain (id, tenant_id, parent_id, name, position, space_id)
        SELECT {COPY.format(space="s.space_id", id="d.id")}, d.tenant_id,
               CASE WHEN d.parent_id IS NULL THEN NULL
                    ELSE {COPY.format(space="s.space_id", id="d.parent_id")} END,
               d.name, d.position, s.space_id
        FROM metric_domain d JOIN ({spaces}) s ON s.tenant_id = d.tenant_id
        WHERE d.space_id IS NULL
        """
    )
    op.execute(
        f"""
        INSERT INTO metric_certifier (domain_id, user_id, tenant_id)
        SELECT {COPY.format(space="s.space_id", id="c.domain_id")}, c.user_id, c.tenant_id
        FROM metric_certifier c
        JOIN metric_domain d ON d.id = c.domain_id AND d.space_id IS NULL
        JOIN ({spaces}) s ON s.tenant_id = c.tenant_id
        """
    )
    op.execute(
        f"""
        UPDATE metric SET domain_id = {COPY.format(space="space_id", id="domain_id")}
        WHERE space_id IS NOT NULL AND domain_id IS NOT NULL
        """
    )


def downgrade() -> None:

    bind = op.get_bind()
    orphan = bind.execute(
        sa.text(
            f"""
            SELECT s.id, s.name FROM metric_domain s
            WHERE s.space_id IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM metric_domain p
                WHERE p.space_id IS NULL AND p.tenant_id = s.tenant_id
                  AND {COPY.format(space="s.space_id", id="p.id")} = s.id)
            LIMIT 1
            """
        )
    ).first()
    if orphan:
        raise RuntimeError(
            f"不能降级：空间里的主题「{orphan.name}」（{orphan.id}）是迁移之后新建的，"
            "没有对应的平台级主题。先把空间里新建的主题删掉（挂在上面的指标会变成未归主题）"
        )
    op.execute(
        f"""
        UPDATE metric m SET domain_id = p.id
        FROM metric_domain s, metric_domain p
        WHERE m.domain_id = s.id AND s.space_id IS NOT NULL
          AND p.space_id IS NULL AND p.tenant_id = s.tenant_id
          AND {COPY.format(space="s.space_id", id="p.id")} = s.id
        """
    )
    op.execute("DELETE FROM metric_domain WHERE space_id IS NOT NULL")
    op.drop_index("ix_metric_domain_space_id", table_name="metric_domain")
    op.drop_column("metric_domain", "space_id")
