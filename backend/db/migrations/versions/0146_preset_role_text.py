from collections.abc import Callable
from typing import Any

import sqlalchemy as sa
from alembic import op

revision = "0146_preset_role_text"
down_revision = "0145_code_presence"
branch_labels = None
depends_on = None


TEXTS = [
    (
        "report_editor",
        "在变更里改报表并提交审核；评审要有“评审”级，自己批不了自己的变更",
        "改报表并保存到自己的草稿；发布时按空间的规则直接发布或申请发布，由有批准权的人批准",
    ),
    (
        "report_admin",
        "评审、合并、部署报表，决定共享给谁、允不允许另存副本",
        "批准并发布别人的申请，决定共享给谁、允不允许另存副本；空间设置允许时可以直接发布自己的修改",
    ),
]

UPDATE = sa.text(
    "UPDATE workspace_role SET description = :new WHERE system = :key AND description = :old"
)


def update(execute: Callable[..., Any], *, forward: bool = True) -> None:

    for key, old, new in TEXTS:
        before, after = (old, new) if forward else (new, old)
        execute(UPDATE.bindparams(key=key, old=before, new=after))


def upgrade() -> None:
    update(op.execute)


def downgrade() -> None:
    update(op.execute, forward=False)
