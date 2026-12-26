import fnmatch
import json
from urllib.parse import urlsplit

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0202_oauth_tenant_policy"
down_revision = "0201_oauth_grant_device"
branch_labels = None
depends_on = None

DEFAULT_TENANT = "default"


def _host(client_id: str) -> str:
    try:
        return (urlsplit(client_id).hostname or "").lower()
    except ValueError:
        return ""


def upgrade() -> None:

    offline = op.get_context().as_sql
    bind = None if offline else op.get_bind()
    if bind is None or not sa.inspect(bind).has_table("oauth_tenant_policy"):
        op.create_table(
            "oauth_tenant_policy",
            sa.Column("tenant_id", sa.String(64), primary_key=True),
            sa.Column(
                "member_consent", sa.Boolean(), nullable=False, server_default=sa.text("true")
            ),
            sa.Column("member_scopes", postgresql.JSONB()),
            sa.Column(
                "trusted_hosts",
                postgresql.JSONB(),
                nullable=False,
                server_default=sa.text("'[]'::jsonb"),
            ),
            sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
        )
    if bind is None:
        return
    trusted = bind.execute(
        sa.text("SELECT id FROM oauth_client WHERE trusted AND source = 'cimd'")
    ).scalars()
    hosts = {h for h in (_host(cid) for cid in trusted) if h}
    if not hosts:
        return
    current = bind.execute(
        sa.text("SELECT trusted_hosts FROM oauth_tenant_policy WHERE tenant_id = :t"),
        {"t": DEFAULT_TENANT},
    ).scalar()
    merged = sorted(set(current or []) | hosts)
    params = {"t": DEFAULT_TENANT, "hosts": json.dumps(merged)}
    if current is None:
        bind.execute(
            sa.text(
                "INSERT INTO oauth_tenant_policy (tenant_id, trusted_hosts, updated_by)"
                " VALUES (:t, CAST(:hosts AS jsonb), 'migration:0202')"
            ),
            params,
        )
    else:
        bind.execute(
            sa.text(
                "UPDATE oauth_tenant_policy SET trusted_hosts = CAST(:hosts AS jsonb)"
                " WHERE tenant_id = :t"
            ),
            params,
        )


def downgrade() -> None:
    if op.get_context().as_sql:
        op.drop_table("oauth_tenant_policy")
        return
    bind = op.get_bind()
    hosts = (
        bind.execute(
            sa.text("SELECT trusted_hosts FROM oauth_tenant_policy WHERE tenant_id = :t"),
            {"t": DEFAULT_TENANT},
        ).scalar()
        or []
    )
    if hosts:
        rows = bind.execute(
            sa.text("SELECT id FROM oauth_client WHERE source = 'cimd' AND NOT blocked")
        ).scalars()

        def hit(host: str) -> bool:
            for pattern in hosts:
                if pattern == host:
                    return True
                if (
                    pattern.startswith("*.")
                    and fnmatch.fnmatchcase(host, pattern)
                    and host.count(".") == pattern.count(".")
                ):
                    return True
            return False

        ids = [cid for cid in rows if hit(_host(cid))]
        for cid in ids:
            bind.execute(
                sa.text("UPDATE oauth_client SET trusted = true WHERE id = :i"), {"i": cid}
            )
    op.drop_table("oauth_tenant_policy")
