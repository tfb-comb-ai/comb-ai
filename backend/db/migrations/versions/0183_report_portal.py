import json
from collections.abc import Callable
from typing import Any

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0183_report_portal"
down_revision = "0181_rowpolicy_bind_presets"
branch_labels = None
depends_on = None

_VIEWER = ["reports.view", "reports.use", "models.use", "code.view"]
_EDITOR = [
    *_VIEWER,
    "reports.create",
    "reports.edit",
    "reports.copy",
    "folders.create",
    "code.edit",
]
OLD = {
    "report_admin": [
        *_EDITOR,
        "reports.delete", "reports.publish", "reports.share", "reports.manage", "reports.audit",
        "folders.edit", "folders.delete", "folders.manage", "code.review",
    ],
    "data_analyst": [
        "reports.view", "reports.use", "reports.create", "reports.edit", "reports.delete",
        "reports.publish", "reports.share", "reports.copy", "reports.export", "reports.manage",
        "folders.view", "folders.create", "folders.edit", "folders.delete", "folders.manage",
        "models.view", "models.use", "models.preview", "models.create", "models.edit",
        "models.delete", "models.publish", "models.copy", "models.export", "models.manage",
        "datasets.view", "datasets.use", "datasets.preview", "datasets.create", "datasets.edit",
        "datasets.delete", "datasets.run", "datasets.publish", "datasets.schedule",
        "datasets.export", "datasets.manage",
        "tables.view", "tables.use", "tables.preview", "tables.create", "tables.edit",
        "tables.delete", "tables.export", "tables.manage",
        "connections.view", "connections.use", "code.edit", "rowpolicy.manage", "rowpolicy.bind",
    ],
}  # fmt: skip
OLD["data_engineer"] = OLD["data_analyst"]
NEW = "portal.edit"

_SAME_SET = "actions @> CAST(:base AS jsonb) AND CAST(:base AS jsonb) @> actions"


def update(execute: Callable[..., Any], *, forward: bool = True) -> None:

    for key, actions in OLD.items():
        if forward:
            stmt = sa.text(
                "UPDATE workspace_role SET actions = actions || CAST(:new AS jsonb), "
                f"revision = revision + 1 WHERE system = :key AND {_SAME_SET}"
            ).bindparams(
                base=json.dumps(actions, ensure_ascii=False),
                new=json.dumps([NEW]),
                key=key,
            )
        else:
            stmt = sa.text(
                "UPDATE workspace_role SET actions = actions - :new, revision = revision + 1 "
                f"WHERE system = :key AND {_SAME_SET}"
            ).bindparams(base=json.dumps([*actions, NEW], ensure_ascii=False), new=NEW, key=key)
        execute(stmt)


def upgrade() -> None:
    op.create_table(
        "portal_node",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("parent_id", sa.String(36), sa.ForeignKey("portal_node.id", ondelete="CASCADE")),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("position", sa.Integer, nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("note", sa.String(500), nullable=False),
        sa.Column("ref", JSONB()),
        sa.Column("audience", JSONB()),
        sa.Column("unreachable", sa.Integer, nullable=False),
        sa.Column("revision", sa.Integer, nullable=False),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint("kind IN ('section','item')", name="ck_portal_node_kind"),
    )
    op.create_index(
        "ix_portal_node_space_parent", "portal_node", ["space_id", "parent_id", "position"]
    )
    op.create_index(
        "ix_portal_node_file",
        "portal_node",
        [sa.text("(ref ->> 'file_id')")],
        postgresql_where=sa.text("kind = 'item'"),
    )
    op.create_table(
        "user_report_mark",
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column(
            "node_id",
            sa.String(36),
            sa.ForeignKey("portal_node.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("position", sa.Integer, nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.PrimaryKeyConstraint("user_id", "node_id", "kind"),
        sa.CheckConstraint("kind IN ('favorite','pinned')", name="ck_user_report_mark_kind"),
    )
    op.create_index(
        "ix_user_report_mark_user", "user_report_mark", ["tenant_id", "user_id", "kind"]
    )
    update(op.execute)


def downgrade() -> None:
    update(op.execute, forward=False)
    op.drop_table("user_report_mark")
    op.drop_table("portal_node")
