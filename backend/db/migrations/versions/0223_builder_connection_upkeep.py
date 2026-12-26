import json
from collections.abc import Callable
from typing import Any

import sqlalchemy as sa
from alembic import op

revision = "0223_builder_connection_upkeep"
down_revision = "0222_metric_code"
branch_labels = None
depends_on = None


OLD_BUILDER = [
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
    "portal.edit", "alerts.edit", "workflows.view",
]  # fmt: skip
ADD = [
    "connections.preview",
    "connections.create",
    "connections.edit",
    "connections.delete",
    "credentials.view",
    "credentials.use",
    "credentials.create",
    "credentials.edit",
    "credentials.delete",
]


def _same(param: str) -> str:

    return f"actions @> CAST(:{param} AS jsonb) AND CAST(:{param} AS jsonb) @> actions"


def update(execute: Callable[..., Any], *, forward: bool = True) -> None:

    old, new = json.dumps(OLD_BUILDER), json.dumps(OLD_BUILDER + ADD)
    execute(
        sa.text(
            "UPDATE workspace_role SET actions = CAST(:to AS jsonb), revision = revision + 1 "
            f"WHERE system IN ('data_analyst', 'data_engineer') AND {_same('frm')}"
        ).bindparams(frm=old if forward else new, to=new if forward else old)
    )


def upgrade() -> None:
    update(op.execute)


def downgrade() -> None:
    update(op.execute, forward=False)
