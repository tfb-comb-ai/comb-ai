import json
from collections.abc import Callable
from typing import Any

import sqlalchemy as sa
from alembic import op

revision = "0181_rowpolicy_bind_presets"
down_revision = "0180_identity_keys"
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
    "connections.view", "connections.use", "code.edit",
]  # fmt: skip
NEW = ["rowpolicy.manage", "rowpolicy.bind"]


_SAME_SET = "actions @> CAST(:base AS jsonb) AND CAST(:base AS jsonb) @> actions"
UPGRADE = sa.text(
    "UPDATE workspace_role SET actions = actions || CAST(:new AS jsonb), revision = revision + 1 "
    f"WHERE system IN ('data_analyst', 'data_engineer') AND {_SAME_SET}"
)
DOWNGRADE = sa.text(
    "UPDATE workspace_role SET actions = actions - 'rowpolicy.manage' - 'rowpolicy.bind', "
    "revision = revision + 1 "
    f"WHERE system IN ('data_analyst', 'data_engineer') AND {_SAME_SET}"
)


def update(execute: Callable[..., Any], *, forward: bool = True) -> None:

    if forward:
        base = json.dumps(OLD_BUILDER, ensure_ascii=False)
        execute(UPGRADE.bindparams(base=base, new=json.dumps(NEW, ensure_ascii=False)))
    else:
        base = json.dumps([*OLD_BUILDER, *NEW], ensure_ascii=False)
        execute(DOWNGRADE.bindparams(base=base))


def upgrade() -> None:
    update(op.execute)


def downgrade() -> None:
    update(op.execute, forward=False)
