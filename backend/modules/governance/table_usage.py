from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import set_committed_value

from core.logging import get_logger
from db.models import TableAsset
from db.session import side_transaction

logger = get_logger(__name__)


EVERY = timedelta(hours=1)


def touch(session: Session, asset: TableAsset) -> None:
    now = datetime.now(timezone.utc)
    if asset.last_used_at is not None and now - asset.last_used_at < EVERY:
        return
    stale = or_(TableAsset.last_used_at.is_(None), TableAsset.last_used_at < now - EVERY)
    target = (
        select(TableAsset.id)
        .where(TableAsset.id == asset.id, stale)
        .with_for_update(skip_locked=True)
        .scalar_subquery()
    )
    try:
        with side_transaction(session) as own:
            own.execute(update(TableAsset).where(TableAsset.id == target).values(last_used_at=now))
    except Exception as exc:  # noqa: BLE001
        logger.warning("table_touch_failed", table=asset.id, error=str(exc))
        return

    set_committed_value(asset, "last_used_at", now)


__all__ = ["EVERY", "touch"]
