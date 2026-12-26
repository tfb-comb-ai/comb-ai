from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.errors import ErrorCode, InvalidRequestError
from db.models import FlowDebugCache
from modules.flow.frames import SPOOL_DIR, Frame
from modules.flow.variables import FRAME, LABEL, ROWS, VALUE, LazyRows, VariablePool

MAX_ROWS_BYTES = 32 * 1024 * 1024


MAX_PREVIEW_ROWS = 100_000


TTL_SECONDS = 10 * 60


OVERSIZED = "oversized"
EXPIRED = "expired"


def _root(data_root: Path | None) -> Path:

    if data_root is not None:
        return Path(data_root)
    from core.settings import get_settings

    return get_settings().data_root


def _frame(record: FlowDebugCache, data_root: Path | None) -> Frame | None:

    if not record.frame:
        return None
    return Frame.load(record.frame, _root(data_root))


def _cutoff() -> datetime:
    return datetime.now(timezone.utc) - timedelta(seconds=TTL_SECONDS)


def purge_expired(session: Session) -> int:

    result = session.execute(delete(FlowDebugCache).where(FlowDebugCache.updated_at < _cutoff()))

    return int(getattr(result, "rowcount", 0) or 0)


def _touch(record: FlowDebugCache) -> None:

    now = datetime.now(timezone.utc)
    if (now - record.updated_at).total_seconds() > 1:
        record.updated_at = now


@dataclass(frozen=True)
class Cached:
    rows: list[dict[str, Any]]
    label: str
    reason: str

    value: Any = None

    shape: list[dict[str, Any]] = field(default_factory=list)


def rows_of(
    session: Session,
    workflow_id: str,
    actor_id: str,
    node_id: str,
    *,
    limit: int | None = None,
    data_root: Path | None = None,
) -> Cached:

    record = session.get(FlowDebugCache, (workflow_id, actor_id, node_id))
    if record is None:
        return Cached([], "", "")
    label = record.label or node_id
    shape = list(record.shape or [])
    if record.updated_at < _cutoff():
        record.rows = None
        record.value = None
        return Cached([], label, EXPIRED, shape=shape)
    if record.frame:
        frame = _frame(record, data_root)
        if frame is None:
            return Cached([], label, EXPIRED, shape=shape)
        _touch(record)
        value = None if record.value_is_rows else record.value
        if limit is not None:
            return Cached(frame.head(limit), label, "", value=value, shape=shape)
        if frame.rows > MAX_PREVIEW_ROWS:
            return Cached([], label, OVERSIZED, value=value, shape=shape)
        rows = frame.materialize(limit=MAX_PREVIEW_ROWS, label=label)
        return Cached(rows, label, "", value=value, shape=shape)
    if record.oversized:
        return Cached([], label, OVERSIZED, shape=shape)
    _touch(record)
    cached_rows = list(record.rows or [])
    return Cached(
        rows=cached_rows[:limit] if limit is not None else cached_rows,
        label=label,
        reason="",
        value=None if record.value_is_rows else record.value,
        shape=shape,
    )


def load(
    session: Session, workflow_id: str, actor_id: str, *, data_root: Path | None = None
) -> tuple[VariablePool, dict[str, str]]:

    rows = session.scalars(
        select(FlowDebugCache).where(
            FlowDebugCache.workflow_id == workflow_id,
            FlowDebugCache.actor_id == actor_id,
        )
    ).all()
    pool = VariablePool()
    unavailable: dict[str, str] = {}
    cutoff = _cutoff()
    for row in rows:
        if row.updated_at < cutoff:
            unavailable[row.node_label] = EXPIRED
            row.rows = None
            row.value = None
            continue
        if row.frame:
            frame = _frame(row, data_root)
            if frame is None:
                unavailable[row.node_label] = EXPIRED
                continue
            _touch(row)
            pool.publish(
                row.node_label,
                label=row.label or row.node_label,
                value=None if row.value_is_rows else row.value,
                frame=frame,
            )
            continue
        if row.oversized:
            unavailable[row.node_label] = OVERSIZED
            continue
        _touch(row)
        cached = list(row.rows or [])
        pool.publish(
            row.node_label,
            label=row.label or row.node_label,
            value=cached if row.value_is_rows else row.value,
            rows=cached,
        )
    return pool, unavailable


def save(
    session: Session,
    workflow_id: str,
    actor_id: str,
    pool: VariablePool,
    *,
    skip: set[str] | None = None,
    data_root: Path | None = None,
) -> None:

    purge_expired(session)
    done = skip or set()
    for node_id in pool.snapshot():
        if node_id not in done:
            save_one(session, workflow_id, actor_id, pool, node_id, data_root=data_root)


def save_one(
    session: Session,
    workflow_id: str,
    actor_id: str,
    pool: VariablePool,
    node_id: str,
    *,
    data_root: Path | None = None,
) -> None:

    bucket = pool.snapshot().get(node_id)
    if bucket is None:
        return
    frame: Frame | None = bucket.get(FRAME)
    if frame is not None:
        _save_frame(session, workflow_id, actor_id, pool, node_id, bucket, frame, data_root)
        return

    rows = [_jsonable_dict(row) for row in (bucket.get(ROWS) or [])]
    value, value_is_rows = _value_to_store(bucket, rows)
    payload = json.dumps(rows, ensure_ascii=False)

    if not value_is_rows:
        payload += json.dumps(value, ensure_ascii=False)

    too_big = len(rows) > MAX_PREVIEW_ROWS or len(payload.encode()) > MAX_ROWS_BYTES
    values: dict[str, Any] = {
        "workflow_id": workflow_id,
        "actor_id": actor_id,
        "node_label": node_id,
        "label": bucket.get(LABEL) or node_id,
        "value": None if (too_big or value_is_rows) else value,
        "value_is_rows": value_is_rows,
        "rows": None if too_big else rows,
        "row_count": len(rows),
        "oversized": too_big,
        "shape": pool.shape_of(node_id) or None,
        "updated_at": datetime.now(timezone.utc),
    }
    statement = insert(FlowDebugCache).values(**values)
    session.execute(
        statement.on_conflict_do_update(
            index_elements=["workflow_id", "actor_id", "node_label"],
            set_={
                k: v
                for k, v in values.items()
                if k not in ("workflow_id", "actor_id", "node_label")
            },
        )
    )


def _save_frame(
    session: Session,
    workflow_id: str,
    actor_id: str,
    pool: VariablePool,
    node_id: str,
    bucket: dict[str, Any],
    frame: Frame,
    data_root: Path | None,
) -> None:

    raw = bucket.get(VALUE)
    value_is_rows = raw is None or isinstance(raw, LazyRows)
    values: dict[str, Any] = {
        "workflow_id": workflow_id,
        "actor_id": actor_id,
        "node_label": node_id,
        "label": bucket.get(LABEL) or node_id,
        "value": None if value_is_rows else _jsonable(raw),
        "value_is_rows": value_is_rows,
        "rows": None,
        "row_count": frame.rows,
        "oversized": False,
        "shape": pool.shape_of(node_id) or None,
        "frame": frame.dump(_root(data_root)),
        "updated_at": datetime.now(timezone.utc),
    }
    statement = insert(FlowDebugCache).values(**values)
    session.execute(
        statement.on_conflict_do_update(
            index_elements=["workflow_id", "actor_id", "node_label"],
            set_={
                k: v
                for k, v in values.items()
                if k not in ("workflow_id", "actor_id", "node_label")
            },
        )
    )


def referenced_runs(session: Session) -> set[str]:

    keep: set[str] = set()
    for frame in session.scalars(
        select(FlowDebugCache.frame).where(
            FlowDebugCache.frame.is_not(None), FlowDebugCache.updated_at >= _cutoff()
        )
    ):
        for part in (frame or {}).get("parts") or []:
            pieces = Path(str(part)).parts
            if len(pieces) > 1 and pieces[0] == SPOOL_DIR:
                keep.add(pieces[1])
    return keep


def clear(session: Session, workflow_id: str, actor_id: str | None = None) -> None:
    statement = delete(FlowDebugCache).where(FlowDebugCache.workflow_id == workflow_id)
    if actor_id is not None:
        statement = statement.where(FlowDebugCache.actor_id == actor_id)
    session.execute(statement)


def require_inputs(
    pool: VariablePool,
    unavailable: dict[str, str],
    *,
    node_label: str,
    inputs: list[str],
    labels: dict[str, str],
) -> None:

    missing = [nid for nid in inputs if not pool.has(nid)]
    if not missing:
        return

    def name(nid: str) -> str:
        return labels.get(nid) or nid

    def names(nids: list[str]) -> str:
        return "、".join(f"「{name(n)}」" for n in nids)

    expired = [nid for nid in missing if unavailable.get(nid) == EXPIRED]
    dropped = [nid for nid in missing if unavailable.get(nid) == OVERSIZED]

    if expired:
        raise InvalidRequestError(
            f"单独跑「{node_label}」拿不到输入：{names(expired)}上次的产出已经超过 "
            f"{TTL_SECONDS // 60} 分钟，缓存清掉了。"
            f"这时候只能从头跑一次整条，不能单独跑这个节点——"
            f"拿一份不知道多久以前的输入算出来的结果，比报错更难查。",
            code=ErrorCode.INVALID_CONFIG,
        )

    hint = f"{names(dropped)}上次的产出太大没有缓存" if dropped else f"{names(missing)}还没跑过"
    raise InvalidRequestError(
        f"单独跑「{node_label}」拿不到输入：{hint}。"
        f"先在「{name(missing[0])}」上点「运行到此」，之后就能反复单独调试下游节点了。",
        code=ErrorCode.INVALID_CONFIG,
    )


def _value_to_store(bucket: dict[str, Any], rows: list[Any]) -> tuple[Any, bool]:

    raw = bucket.get(VALUE)
    if raw is not None and raw is bucket.get(ROWS):
        return None, True
    return _jsonable(raw), False


def jsonable(value: Any) -> Any:

    return _jsonable(value)


def _jsonable(value: Any) -> Any:

    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, dict):
        return _jsonable_dict(value)
    if isinstance(value, list):
        return [_jsonable(item) for item in value]
    return str(value)


def _jsonable_dict(row: Any) -> Any:

    if not isinstance(row, dict):
        return _jsonable(row)
    return {str(key): _jsonable(value) for key, value in row.items()}


__all__ = [
    "EXPIRED",
    "Cached",
    "MAX_PREVIEW_ROWS",
    "MAX_ROWS_BYTES",
    "OVERSIZED",
    "TTL_SECONDS",
    "clear",
    "load",
    "purge_expired",
    "referenced_runs",
    "require_inputs",
    "rows_of",
    "save",
]
