from __future__ import annotations

import copy
import hashlib
from collections.abc import Callable, Collection, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import replace
from datetime import datetime, timezone
from functools import lru_cache
from typing import Any, cast

import pyarrow.parquet as pq
from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.dataset import DatasetSpec
from contracts.dataset_collection import (
    CollectionFollow,
    DatasetTableEntry,
    ModelFollow,
    SqlSource,
)
from contracts.errors import (
    AppError,
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidQueryError,
    InvalidRequestError,
    UpstreamError,
    not_found,
)
from contracts.semantic_model import (
    CubeBinding,
    SemanticModelCheck,
    SemanticModelCheckRequest,
    SemanticModelDraft,
    SemanticModelIssue,
    SemanticModelLineageSource,
    SemanticModelNoteCreate,
    SemanticModelNoteRecord,
    SemanticModelNoteUpdate,
    SemanticModelPublication,
    SemanticModelRecord,
    SemanticModelSave,
    SemanticModelValidation,
)
from core.logging import get_logger
from core.settings import Settings
from core.sql_gate import qualify_select
from db.models import (
    CollectionJob,
    CollectionReference,
    CollectionRevision,
    CollectionSnapshot,
    CubeModelArtifact,
    CubeSnapshotPublication,
    DataConnection,
    DatasetCollection,
    SemanticModel,
    SemanticModelNote,
    SemanticModelRelease,
    TableAsset,
)
from db.row_policy_models import RowPolicy
from db.space_connection_models import SpaceConnection, SpaceConnectionGrant
from db.task_models import TaskRun, TaskRunNode
from modules.cube_gateway import cluster, execution, registry, runtime_config, view_access
from modules.cube_gateway.client import CubeClient
from modules.cube_gateway.metadata import without_synonyms
from modules.data_platform import (
    collection_snapshots,
    member_sql,
    snapshot_readers,
    version_references,
    warehouse,
)
from modules.data_platform.collection_revisions import resolve_entry, revision_entry
from modules.data_platform.cube_snapshot import (
    runtime_snapshot_sql,
    snapshot_sql,
    uses_filter_binding,
)
from modules.data_platform.repository import get_dataset
from modules.data_platform.storage import VersionLayout
from modules.data_platform.versioning import resolve_version
from modules.semantic_models import row_coverage
from modules.semantic_models.checks import check_native, legacy_error, listing

logger = get_logger(__name__)


def _invalid(message: str, params: dict[str, Any] | None = None) -> InvalidQueryError:
    return InvalidQueryError(message, code=ErrorCode.INVALID_CONFIG, params=params)


def validate_native(draft: SemanticModelDraft, datasets: dict[str, DatasetSpec]) -> None:

    message = legacy_error(draft.native, set(draft.bindings), datasets)
    if message is not None:
        raise _invalid(message)


def _record(row: SemanticModel) -> SemanticModelRecord:
    return SemanticModelRecord(
        draft=SemanticModelDraft.model_validate({**row.draft, "space_id": row.space_id}),
        revision=row.revision,
        published_revision=row.published_revision,
        published_artifact_id=row.published_artifact_id,
        published_release_id=row.published_release_id,
        published_model_key=row.published_model_key,
        current_snapshot_set_id=row.current_snapshot_set_id,
        updated_at=row.updated_at,
    )


def get_model(session: Session, model_id: str) -> SemanticModelRecord:
    row = session.get(SemanticModel, model_id, populate_existing=True)
    if row is None:
        raise not_found(ErrorCode.INVALID_CONFIG, f"语义模型不存在: {model_id}")
    return _record(row)


def list_models(session: Session) -> list[SemanticModelRecord]:
    return [
        _record(row) for row in session.scalars(select(SemanticModel).order_by(SemanticModel.id))
    ]


def check_binding_spaces(
    session: Session, space_id: str | None, bindings: dict[str, CubeBinding]
) -> None:

    if not space_id:
        return
    for name, binding in bindings.items():
        if binding.collection_id:
            owner = session.scalar(
                select(DatasetCollection.space_id).where(
                    DatasetCollection.id == binding.collection_id
                )
            )
            label = f"集合 {binding.collection_id}"
        elif binding.dataset_id:
            owner = session.scalar(
                select(TableAsset.space_id).where(TableAsset.id == binding.dataset_id)
            )
            label = f"数据集 {binding.dataset_id}"
        else:
            continue
        if owner and owner != space_id:
            raise InvalidRequestError(
                f"cube {name} 绑定的{label}属于另一个空间，不能在本空间的模型里使用"
            )


def save_model(session: Session, request: SemanticModelSave) -> SemanticModelRecord:
    actor = session.info.get("actor_id", "system")
    now = datetime.now(timezone.utc)
    draft = request.draft
    check_binding_spaces(session, draft.space_id, draft.bindings)
    values = dict(draft=draft.model_dump(mode="json"), updated_at=now, updated_by=actor)
    if request.expected_revision == 0:
        saved = session.execute(
            insert(SemanticModel)
            .values(
                id=draft.id,
                revision=1,
                tenant_id=session.info.get("tenant_id", "default"),
                created_by=actor,
                created_at=now,
                space_id=draft.space_id or None,
                **values,
            )
            .on_conflict_do_nothing(index_elements=["id"])
            .returning(SemanticModel.id)
        ).scalar_one_or_none()
    else:
        existing = session.get(SemanticModel, draft.id, populate_existing=True)
        if existing is not None and (existing.space_id or None) != (draft.space_id or None):
            raise InvalidRequestError("语义模型保存后不能更换所属空间")
        saved = session.execute(
            update(SemanticModel)
            .where(
                SemanticModel.id == draft.id,
                SemanticModel.revision == request.expected_revision,
            )
            .values(revision=request.expected_revision + 1, **values)
            .returning(SemanticModel.id)
        ).scalar_one_or_none()
    if saved is None:
        raise ConflictError("模型草稿已被其他编辑更新，请重新加载后合并修改")
    return get_model(session, draft.id)


def list_notes(session: Session, model_id: str) -> list[SemanticModelNoteRecord]:
    get_model(session, model_id)
    rows = session.scalars(
        select(SemanticModelNote)
        .where(SemanticModelNote.model_id == model_id)
        .order_by(SemanticModelNote.updated_at, SemanticModelNote.id)
    )
    return [SemanticModelNoteRecord.model_validate(row, from_attributes=True) for row in rows]


def create_note(
    session: Session, model_id: str, author_id: str, author_name: str, body: SemanticModelNoteCreate
) -> SemanticModelNoteRecord:
    get_model(session, model_id)
    row = SemanticModelNote(
        model_id=model_id, author_id=author_id, author_name=author_name, **body.model_dump()
    )
    session.add(row)
    session.flush()
    session.refresh(row)
    return SemanticModelNoteRecord.model_validate(row, from_attributes=True)


def update_note(
    session: Session, model_id: str, note_id: str, author_id: str, body: SemanticModelNoteUpdate
) -> SemanticModelNoteRecord:
    row = session.get(SemanticModelNote, note_id)
    if row is None or row.model_id != model_id:
        raise not_found(ErrorCode.INVALID_CONFIG, "便签不存在")
    if row.author_id != author_id:
        raise ForbiddenError("只能修改自己创建的便签")
    saved = session.execute(
        update(SemanticModelNote)
        .where(
            SemanticModelNote.id == note_id, SemanticModelNote.revision == body.expected_revision
        )
        .values(
            content=body.content,
            x=body.x,
            y=body.y,
            revision=body.expected_revision + 1,
            updated_at=datetime.now(timezone.utc),
        )
        .returning(SemanticModelNote.id)
    ).scalar_one_or_none()
    if saved is None:
        raise ConflictError("便签已被其他编辑更新，请刷新后重试")
    session.expire(row)
    return SemanticModelNoteRecord.model_validate(row, from_attributes=True)


def delete_note(session: Session, model_id: str, note_id: str, author_id: str) -> None:
    row = session.get(SemanticModelNote, note_id)
    if row is None or row.model_id != model_id:
        raise not_found(ErrorCode.INVALID_CONFIG, "便签不存在")
    if row.author_id != author_id:
        raise ForbiddenError("只能删除自己创建的便签")
    session.delete(row)


def _warehouse_dataset(binding: CubeBinding) -> DatasetSpec:

    assert binding.registration_id is not None
    if binding.sql is not None:
        key = f"{binding.registration_id}/sql/{binding.sql}"
        label = "SQL"
    else:
        assert binding.table is not None
        key = f"{binding.registration_id}/{binding.schema_name}/{binding.table}"
        label = f"{binding.schema_name}.{binding.table}" if binding.schema_name else binding.table
    keys = set(binding.primary_key)
    try:
        return DatasetSpec(
            id="warehouse_" + hashlib.sha256(key.encode()).hexdigest()[:16],
            name=label[:200],
            columns=[
                c.model_copy(update={"nullable": c.nullable and c.column not in keys})
                for c in binding.columns
            ],
            primary_key=binding.primary_key,
        )
    except ValidationError as exc:
        reason = "；".join(str(error["msg"]) for error in exc.errors())
        raise _invalid(f"直连表 {label} 的列清单不合法：{reason}") from None


def _bind_warehouse_cube(
    session: Session,
    cube: dict[str, Any],
    binding: CubeBinding,
    dataset: DatasetSpec,
    *,
    live_check: str = "verify",
) -> dict[str, str]:

    name = cube["name"]
    registration = session.get(SpaceConnection, binding.registration_id)
    record = session.get(DataConnection, registration.connection_id) if registration else None
    if record is None or not record.enabled or not record.direct_query:
        raise _invalid(f"{name} 的直连连接不存在、已停用或已关掉直连")
    warehouse.require_direct_kind(record.kind)
    try:
        if live_check == "skip":
            found = list(dataset.columns)
        else:
            found = _read_warehouse_columns(session, record.id, binding)
    except (ForbiddenError, InvalidQueryError):
        raise
    except Exception as exc:
        if live_check == "tolerate":
            logger.warning("warehouse_columns_unverified", cube=name, error=type(exc).__name__)
            session.info.setdefault("warehouse_unverified", []).append(name)
            found = list(dataset.columns)
        else:
            logger.warning("warehouse_columns_unavailable", cube=name, error=type(exc).__name__)
            raise UpstreamError(
                f"{name} 读取数仓表结构失败，请联系连接维护者并提供请求编号"
            ) from None
    missing = _missing_in_warehouse(name, dataset, found)
    if missing:
        raise _invalid(missing)

    leftovers = warehouse.rewrite_identifiers(cube) if warehouse.uses_backticks(record.kind) else []
    if leftovers:
        raise _invalid(_quote_message(name, leftovers))
    if binding.sql is not None:
        cube["sql"] = warehouse.clean_sql(binding.sql, record.kind) + "\n"
    else:
        assert binding.table is not None
        cube["sql"] = warehouse.table_sql(
            [c.column for c in dataset.columns], binding.schema_name, binding.table, record.kind
        )
    cube["data_source"] = warehouse.datasource_name(record.id, record.kind)
    return warehouse.live_snapshot(record.id)


def _read_warehouse_columns(
    session: Session, connection_id: str, binding: CubeBinding
) -> list[Any]:

    if binding.sql is not None:
        found, _ = warehouse.sql_columns(session, connection_id, binding.sql)
    else:
        assert binding.table is not None
        found, _ = warehouse.table_columns(
            session, connection_id, binding.schema_name, binding.table
        )
    return list(found)


def _missing_in_warehouse(name: str, dataset: DatasetSpec, found: list[Any]) -> str | None:

    from modules.semantic_models.checks import closest_hint

    live = {c.column for c in found}
    missing = sorted({c.column for c in dataset.columns} - live)
    if not missing:
        return None
    return f"{name} 的数仓表里找不到字段：{listing(missing)}" + closest_hint(missing, live)


def direct_precheck(
    session: Session,
    space_id: str | None,
    name: str,
    binding: CubeBinding,
    entry: DatasetTableEntry | None,
    memo: dict[Any, Any],
) -> tuple[DatasetSpec | None, list[str], str | None]:

    try:
        resolved = _direct_binding(session, entry, space_id) if entry is not None else binding
        declared = _warehouse_dataset(resolved)
    except AppError:
        return None, [], None
    rid = resolved.registration_id
    row = session.get(SpaceConnection, rid)
    if (
        row is None
        or not space_id
        or (row.space_id != space_id and session.get(SpaceConnectionGrant, (rid, space_id)) is None)
    ):
        return None, [], None
    key = (rid, resolved.sql, resolved.schema_name, resolved.table)
    if key not in memo:
        try:
            memo[key] = _read_warehouse_columns(session, row.connection_id, resolved)
        except InvalidQueryError as exc:
            memo[key] = exc.message
        except Exception as exc:
            logger.warning("warehouse_precheck_unavailable", cube=name, error=type(exc).__name__)
            memo[key] = None
    found = memo[key]
    if found is None:
        return (
            declared,
            [],
            f"{name}：这次没能读到数仓表结构（连不上或超时），只按定义里声明的列核对；"
            "部署时会再核一次数仓",
        )
    if isinstance(found, str):
        return declared, [f"{name} 的 SQL 在数仓上跑不通：{found}"], None
    keys = set(resolved.primary_key)
    spec = declared.model_copy(
        update={
            "columns": [
                c.model_copy(update={"nullable": c.nullable and c.column not in keys})
                for c in found
            ]
        }
    )
    missing = _missing_in_warehouse(name, declared, found)
    return spec, [missing] if missing else [], None


_LOOKUPS: ContextVar[tuple[Session, dict[Any, Any]] | None] = ContextVar(
    "direct_lookups", default=None
)


@contextmanager
def direct_lookups(session: Session) -> Iterator[None]:
    if _LOOKUPS.get() is not None:
        yield
        return
    token = _LOOKUPS.set((session, {}))
    try:
        yield
    finally:
        _LOOKUPS.reset(token)


def _lookup(session: Session, key: tuple[Any, ...], compute: Callable[[], Any]) -> Any:
    scope = _LOOKUPS.get()
    if scope is None or scope[0] is not session:
        return compute()
    memo = scope[1]
    if key not in memo:
        memo[key] = compute()
    return memo[key]


def _connection(session: Session, connection_id: str) -> DataConnection | None:
    found = _lookup(
        session, ("connection", connection_id), lambda: session.get(DataConnection, connection_id)
    )
    return cast(DataConnection | None, found)


def _space_connection(session: Session, registration_id: str | None) -> SpaceConnection | None:
    found = _lookup(
        session,
        ("registration", registration_id),
        lambda: session.get(SpaceConnection, registration_id),
    )
    return cast(SpaceConnection | None, found)


def _registration(session: Session, space_id: str | None, connection_id: str) -> str | None:

    if not space_id:
        return None
    found = _lookup(
        session,
        ("granted", space_id, connection_id),
        lambda: _find_registration(session, space_id, connection_id),
    )
    return cast(str | None, found)


def _find_registration(session: Session, space_id: str, connection_id: str) -> str | None:
    own = session.scalar(
        select(SpaceConnection.id).where(
            SpaceConnection.space_id == space_id, SpaceConnection.connection_id == connection_id
        )
    )
    if own is not None:
        return own
    return session.scalar(
        select(SpaceConnection.id)
        .join(SpaceConnectionGrant, SpaceConnectionGrant.registration_id == SpaceConnection.id)
        .where(
            SpaceConnectionGrant.target_space_id == space_id,
            SpaceConnection.connection_id == connection_id,
        )
        .order_by(SpaceConnection.id)
        .limit(1)
    )


def _direct_binding(
    session: Session, entry: DatasetTableEntry, space_id: str | None
) -> CubeBinding:

    assert isinstance(entry.source, SqlSource) and entry.source.query_context is not None
    context = entry.source.query_context
    label = f"数仓直连的表「{entry.name}」"
    record = _connection(session, context.connection_id)
    if record is None:
        raise _invalid(
            f"{label}用的连接「{context.connection_id}」在这个环境里没有：请仓库管理员在"
            "「代码仓库 → 部署 → 环境设置 → 连接与上传」里换成这里的连接，或把这张表改成本地物化"
        )
    if not record.enabled or not record.direct_query:
        raise _invalid(
            f"{label}用的连接「{record.name}」已停用或没开「允许语义模型直连」：请平台管理员在连接设置里"
            "打开，或把这张表改成本地物化"
        )
    warehouse.require_direct_kind(record.kind)
    registration = _registration(session, space_id, record.id)
    if registration is None:
        raise _invalid(
            f"{label}用的连接「{record.name}」没有登记到模型所在的空间：连接是本空间的，在连接设置里打开「允许语义模型直连」"
            "再保存一次就会登记（不用找平台管理员）；别的空间的连接要平台管理员登记，或把这张表改成本地物化"
        )
    if not entry.grain:
        raise _invalid(f"{label}没有选结果唯一键：模型要拿它当主键，请在数据集里给这张表选上")
    sql, problem = _qualified(
        entry.source.sql, record.kind, context.schema_name or record.default_schema or ""
    )
    if problem is not None:
        raise _invalid(f"{label}的 SQL：{problem}")
    try:
        return CubeBinding(
            registration_id=registration, sql=sql, primary_key=entry.grain, columns=entry.columns
        )
    except ValidationError as exc:
        reason = "；".join(str(error["msg"]) for error in exc.errors())
        raise _invalid(f"{label}：{reason}") from None


def _qualified(sql: str, kind: str, schema: str) -> tuple[str, str | None]:

    if len(sql) > member_sql.CACHED_TEXT:
        return _qualify(sql, kind, schema)
    return _qualified_cached(sql, kind, schema)


def _qualify(sql: str, kind: str, schema: str) -> tuple[str, str | None]:
    try:
        return qualify_select(warehouse.clean_sql(sql, kind), kind, schema), None
    except AppError as exc:
        return "", exc.message


_qualified_cached = lru_cache(maxsize=4096)(_qualify)


def _one_source(session: Session, bindings: dict[str, CubeBinding]) -> None:

    direct = sorted(name for name, b in bindings.items() if b.registration_id)
    if not direct:
        return

    def connection(name: str) -> str:
        registration = session.get(SpaceConnection, bindings[name].registration_id)
        record = session.get(DataConnection, registration.connection_id) if registration else None
        return record.name if record is not None else str(bindings[name].registration_id)

    def described() -> str:
        return "、".join(f"{name}（连接「{connection(name)}」）" for name in direct)

    local = sorted(name for name, b in bindings.items() if not b.registration_id)
    if local:
        raise _invalid(
            "一个模型只能有一个数据源：数仓直连和本地物化的表不能混用。"
            "把数仓直连的表改成本地物化，或者整个模型都用同一条连接上的数仓直连表。"
            f"数仓直连：{described()}；本地物化：{listing(local)}"
        )
    if len({bindings[name].registration_id for name in direct}) > 1:
        raise _invalid(
            "一个模型只能有一个数据源：查询引擎不能跨连接关联，模型里的数仓直连表要来自同一条连接。"
            f"现在是：{described()}"
        )


def direct_problems(
    session: Session,
    space_id: str | None,
    bindings: dict[str, CubeBinding],
    entries: dict[str, DatasetTableEntry],
    *,
    native: dict[str, Any] | None = None,
) -> list[tuple[str | None, str]]:

    problems: list[tuple[str | None, str]] = []
    resolved: dict[str, CubeBinding] = {}
    known = True
    for cube, binding in bindings.items():
        if binding.registration_id:
            resolved[cube] = binding
            quoted = _quote_problem(session, native, cube, binding)
            if quoted:
                problems.append((cube, quoted))
            continue
        entry = entries.get(cube)
        if entry is None:
            known = known and binding.collection_id is None
            resolved[cube] = binding
            continue
        if not entry.direct:
            resolved[cube] = binding
            continue
        try:
            resolved[cube] = _direct_binding(session, entry, space_id)
        except AppError as exc:
            problems.append((cube, exc.message))
            known = False
            continue
        quoted = _quote_problem(session, native, cube, resolved[cube])
        if quoted:
            problems.append((cube, quoted))
    broken = None if problems else _member_problem(session, native, resolved)
    if broken:
        problems.append((None, broken))
    if known:
        try:
            _one_source(session, resolved)
        except AppError as exc:
            problems.append((None, exc.message))
    return problems


def _quote_problem(
    session: Session, native: dict[str, Any] | None, cube: str, binding: CubeBinding
) -> str | None:

    definition = next(
        (
            c
            for c in (native or {}).get("cubes") or []
            if isinstance(c, dict) and c.get("name") == cube
        ),
        None,
    )
    registration = _space_connection(session, binding.registration_id)
    record = _connection(session, registration.connection_id) if registration else None
    if definition is None or record is None or not warehouse.uses_backticks(record.kind):
        return None
    leftovers = warehouse.rewrite_identifiers(copy.deepcopy(definition))
    return _quote_message(cube, leftovers) if leftovers else None


def _member_problem(
    session: Session, native: dict[str, Any] | None, bindings: dict[str, CubeBinding]
) -> str | None:

    used = [binding.registration_id for binding in bindings.values() if binding.registration_id]
    registration = _space_connection(session, used[0]) if used else None
    record = _connection(session, registration.connection_id) if registration else None
    if record is None or not native:
        return None
    model = copy.deepcopy(native)
    if warehouse.uses_backticks(record.kind):
        warehouse.rewrite_identifiers(model)
    found = member_sql.problems(model, record.kind)
    return member_sql.message(found) if found else None


def _quote_message(cube: str, leftovers: list[str]) -> str:

    shown = listing(leftovers, unit="处")
    return (
        f"{cube} 的字段写了双引号：Hive、Spark、Impala、Doris、MySQL 把双引号当成字符串，"
        "维度会变成常量。"
        '请写成 {CUBE}."列名"（平台会改写成反引号），字符串用单引号。位置：' + shown
    )


def direct_dataset(session: Session, entry: DatasetTableEntry, space_id: str | None) -> DatasetSpec:

    spec = _warehouse_dataset(_direct_binding(session, entry, space_id))
    return spec.model_copy(update={"name": entry.name})


def warehouse_bindings(session: Session, draft: SemanticModelDraft) -> list[CubeBinding]:

    found = []
    for binding in draft.bindings.values():
        if binding.registration_id:
            found.append(binding)
        elif is_direct(session, binding):
            found.append(_resolve_binding(session, binding, draft.space_id)[1])
    return found


def is_direct(session: Session, binding: CubeBinding) -> bool:

    if binding.collection_id is None:
        return False
    assert binding.definition_revision is not None and binding.table_id is not None
    try:
        entry = revision_entry(
            session,
            binding.collection_id,
            binding.definition_revision,
            binding.table_id,
            reachable=session.info.get("reachable_space_ids"),
        )
    except AppError:
        return False
    return entry.direct


def _resolve_binding(
    session: Session, binding: CubeBinding, space_id: str | None = None
) -> tuple[DatasetSpec, CubeBinding]:

    if binding.registration_id:
        return _warehouse_dataset(binding), binding
    if binding.collection_id is None:
        assert binding.dataset_id is not None
        return get_dataset(session, binding.dataset_id), binding
    assert binding.definition_revision is not None and binding.table_id is not None
    entry = revision_entry(
        session,
        binding.collection_id,
        binding.definition_revision,
        binding.table_id,
        reachable=session.info.get("reachable_space_ids"),
    )
    if entry.direct:
        resolved = _direct_binding(session, entry, space_id)
        return _warehouse_dataset(resolved), resolved
    entry, source, version = resolve_entry(
        session,
        binding.collection_id,
        binding.definition_revision,
        binding.table_id,
        reachable=session.info.get("reachable_space_ids"),
        version=binding.version,
    )
    asset = session.get(TableAsset, source)
    if asset is None or (
        asset.space_id and asset.space_id not in session.info.get("reachable_space_ids", set())
    ):
        raise _invalid("绑定表资产不存在或不可访问")
    dataset = get_dataset(session, source)
    return (
        dataset.model_copy(
            update={
                "columns": entry.columns or dataset.columns,
                "primary_key": entry.grain or dataset.primary_key,
            }
        ),
        CubeBinding(dataset_id=source, version=version),
    )


def _resolve_datasets(
    session: Session, bindings: dict[str, CubeBinding], space_id: str | None = None
) -> tuple[dict[str, DatasetSpec | None], list[SemanticModelIssue]]:

    datasets: dict[str, DatasetSpec | None] = {}
    issues = []
    resolved_bindings: dict[str, CubeBinding] = {}
    for name, binding in bindings.items():
        datasets[name] = None
        try:
            if binding.registration_id:
                datasets[name] = _warehouse_dataset(binding)
                resolved_bindings[name] = binding
                continue
            dataset, resolved = _resolve_binding(session, binding, space_id)
            datasets[name] = dataset
            resolved_bindings[name] = resolved
            if resolved.registration_id:
                continue
            if not dataset.enabled:
                raise _invalid(f"绑定的数据集已停用: {dataset.name}")
            assert resolved.dataset_id is not None
            version = resolve_version(session, resolved.dataset_id, resolved.version)
            if (
                session.get(CubeSnapshotPublication, (resolved.dataset_id, version.version_id))
                is None
            ):
                raise _invalid("快照尚未由后台任务发布至查询引擎，发布时会被挡住")
        except AppError as exc:
            issues.append(
                SemanticModelIssue(
                    severity="error",
                    code="binding_unavailable",
                    path=["cubes", name, "binding"],
                    message=f"数据表不可用：{exc.message}",
                )
            )
    try:
        _one_source(session, resolved_bindings)
    except AppError as exc:
        issues.append(
            SemanticModelIssue(
                severity="error", code="mixed_sources", path=["cubes"], message=exc.message
            )
        )
    return datasets, issues


def check_model(session: Session, request: SemanticModelCheckRequest) -> SemanticModelCheck:

    datasets, issues = _resolve_datasets(session, request.bindings, request.space_id)
    issues += check_native(request.native, set(request.bindings), datasets)
    return SemanticModelCheck(issues=issues)


def binding_dataset(session: Session, binding: CubeBinding) -> DatasetSpec:

    return _resolve_binding(session, binding)[0]


def semantic_extras(draft: SemanticModelDraft) -> dict[str, Any]:

    choice = draft.row_policy
    rules = choice.rules_of() if choice is not None else []
    if choice is None or not rules:
        return {}
    if len(rules) == 1:
        extras: dict[str, Any] = {"policy_id": rules[0][0], "member": rules[0][1]}
    else:
        extras = {
            "rules": [{"policy_id": p, "member": m} for p, m in sorted(rules, key=lambda r: r[1])]
        }
    if choice.public_cubes:
        extras["public_cubes"] = sorted(set(choice.public_cubes))
    return {"row_policy": extras}


def check_row_policy(session: Session, draft: SemanticModelDraft, bound_datasets: set[str]) -> None:

    tables = set(session.scalars(select(RowPolicy.dataset_id)))
    if bound_datasets & tables:
        raise _invalid(
            "权限表请在行权限规则里使用。关联进模型不会按当前用户过滤（语义模型里没有当前用户），"
            "只会让人以为已经受控"
        )
    choice = draft.row_policy
    if choice is None:
        raise _invalid("请为模型选择行权限规则，或把模型标记为不受行权限限制")
    if choice.unrestricted:
        return
    for policy_id, member in choice.rules_of():
        _check_rule(session, draft, policy_id, member)
    cubes = {c.get("name"): c for c in draft.native.get("cubes", [])}
    for name in choice.public_cubes:
        if name not in cubes:
            raise _invalid(f"不按行权限过滤的表「{name}」不在模型里")
        if cubes[name].get("measures"):
            raise _invalid(f"不按行权限过滤的表「{name}」有度量，只能选日历、字典这类维度表")


def _check_rule(session: Session, draft: SemanticModelDraft, policy_id: str, member: str) -> None:
    policy = session.get(RowPolicy, policy_id)
    if policy is None or policy.space_id != draft.space_id:
        raise _invalid("行权限规则不存在，或不在模型所在的空间")
    try:
        resolve_version(session, policy.dataset_id, None)
    except AppError:
        raise _invalid("行权限规则的权限表还没有可用的数据版本") from None
    cube_name, member_name = member.split(".", 1)
    cube = next((c for c in draft.native.get("cubes", []) if c.get("name") == cube_name), None)
    dimension = next(
        (d for d in (cube or {}).get("dimensions", []) if d.get("name") == member_name), None
    )
    if dimension is None:
        raise _invalid(f"模型里找不到行权限要筛的维度「{member}」")
    if dimension.get("type") not in ("string", "number"):
        raise _invalid(f"行权限要筛的维度「{member}」必须是文本或数字类型")


def probe_row_policy(
    client: Any,
    context: dict[str, Any],
    member: str,
    metadata: dict[str, Any],
    model: dict[str, Any],
    views: list[str],
    *,
    public: frozenset[str] = frozenset(),
) -> None:

    results = row_coverage.probe_views(
        client, context, member, metadata, model, views, public=public
    )
    for result in results:
        if result.error is not None:
            raise _invalid(f"行权限检查没有通过：{result.error}")
    gaps = [result for result in results if result.unreachable]
    if gaps:
        detail = "；".join(
            f"视图「{result.view}」里有数据连不到行权限筛选的「{member}」"
            + (
                f"（表：{'、'.join(result.unreachable_tables)}）"
                if result.unreachable_tables
                else ""
            )
            for result in gaps
        )
        raise _invalid(
            f"{detail}：补上到它的关联，或把模型标记为不受行权限限制（{gaps[0].first_unreachable_message}）"
        )


def _double_rollup(cube: dict[str, Any], dataset: DatasetSpec, double_type: str) -> None:
    numeric = {c.column for c in dataset.columns if c.type in ("integer", "decimal")}
    unknown = warehouse.double_rollup_measures(cube, double_type, numeric)
    if unknown:
        raise _invalid(
            f"{cube['name']} 的预聚合里有 min/max 表达式：没法判断类型，转浮点可能算错。"
            f"请直接引用一列，或把它移出预聚合。位置：{listing(unknown)}"
        )


def _check_policy_dimensions(
    cube: dict[str, Any], dataset: DatasetSpec, rules: list[tuple[str, str]]
) -> None:
    columns = [{"column": c.column, "type": c.type} for c in dataset.columns]
    for _, member in rules:
        name, _, dimension = member.partition(".")
        if name == cube["name"] and warehouse.policy_dimension_undecidable(
            cube, columns, dimension
        ):
            raise _invalid(
                f"行权限要筛的维度「{member}」是表达式，判断不了是文本还是数值："
                "MySQL 拿数值和文字比时会把文字当成 0，可能放出不该看的行。"
                "请改成直接引用一列，结果是数值的写 type: number"
            )


_CONTEXT_METHODS = {"filter", "requiredFilter", "unsafeValue", "toString"}
_CONTEXT_BINDING = {"snapshot_binding": "context"}


def bind_model(
    session: Session,
    draft: SemanticModelDraft,
    settings: Settings,
    *,
    legacy_timezone: bool = False,
    strict: bool = False,
    legacy_cubes: Collection[str] = (),
    live_check: str = "verify",
) -> registry.Artifact:

    datasets: dict[str, DatasetSpec] = {}
    resolved_bindings: dict[str, CubeBinding] = {}
    for name, binding in draft.bindings.items():
        datasets[name], resolved_bindings[name] = _resolve_binding(session, binding, draft.space_id)
    _one_source(session, resolved_bindings)

    direct_sources = {
        name: binding.model_dump(include={"collection_id", "definition_revision", "table_id"})
        for name, binding in draft.bindings.items()
        if binding.collection_id and resolved_bindings[name].registration_id
    }
    validate_native(draft, datasets)
    if strict:
        errors = [
            issue
            for issue in check_native(
                draft.native,
                set(draft.bindings),
                datasets,
                row_member=[m for _, m in draft.row_policy.rules_of()]
                if draft.row_policy
                else None,
            )
            if issue.severity == "error"
        ]
        if errors:
            raise _invalid(
                "；".join(issue.message for issue in errors),
                {"issues": [issue.model_dump(mode="json") for issue in errors]},
            )
        check_row_policy(session, draft, {spec.id for spec in datasets.values()})

    native = without_synonyms(draft.native)
    model = copy.deepcopy(native)
    if draft.view_groups is not None:
        if view_access.has_policies(draft.native):
            raise _invalid(
                "模型里有视图自己写了 access_policy，又打开了「按访问组控制视图」：二选一"
            )
        model = view_access.policies(model, draft.view_groups)
    snapshots: dict[str, dict[str, Any]] = {}

    resolved: dict[tuple[str, str | None], Any] = {}
    for cube in model["cubes"]:
        name = cube["name"]
        binding = resolved_bindings[name]
        if binding.registration_id:
            snapshots[name] = _bind_warehouse_cube(
                session, cube, binding, datasets[name], live_check=live_check
            )

            match = warehouse.DATASOURCE.fullmatch(cube["data_source"])
            assert match is not None
            if match.group(1) == "sqlserver":
                warehouse.promote_integer_measures(
                    cube, {c.column: c.type for c in datasets[name].columns}
                )
            if strict and draft.row_policy:
                _check_policy_dimensions(cube, datasets[name], draft.row_policy.rules_of())
            _double_rollup(cube, datasets[name], warehouse.double_type(match.group(1)))
            continue
        assert binding.dataset_id is not None
        dataset = datasets[name]
        if not dataset.enabled:
            raise _invalid(f"绑定的数据集已停用: {dataset.name}")
        key = (binding.dataset_id, binding.version)
        if key not in resolved:
            resolved[key] = resolve_version(session, binding.dataset_id, binding.version)
        version = resolved[key]
        publication = session.get(CubeSnapshotPublication, (binding.dataset_id, version.version_id))
        if publication is None:
            raise _invalid(f"{name} 的快照尚未由后台任务发布至查询引擎，请稍后重试")
        path = VersionLayout(settings.data_root, binding.dataset_id, version.version_id).table_path(
            dataset.table
        )
        registry.validate_parquet(settings.data_root, path)
        existing = set(pq.read_schema(path).names)
        missing = {column.column for column in dataset.columns} - existing
        if missing:
            raise _invalid(f"{name} 的快照缺少字段: {sorted(missing)}")
        if publication.tables:
            location = publication.tables.get(dataset.table)
            if not isinstance(location, dict):
                raise _invalid(f"{name} 的查询副本清单缺少表: {dataset.table}")
            legacy = name in legacy_cubes or name in _CONTEXT_METHODS
            cube["sql"] = runtime_snapshot_sql(location, name, legacy=legacy)
            dimensions = cube.get("dimensions", [])
            if any(item.get("name") == "__shuzi_snapshot_id" for item in dimensions):
                raise _invalid(f"{name} 使用了平台保留成员 __shuzi_snapshot_id")
            cube.setdefault("dimensions", []).append(
                {
                    "name": "__shuzi_snapshot_id",
                    "type": "string",
                    "sql": '{CUBE}."__shuzi_snapshot_id"',
                }
            )
            for rollup in cube.get("pre_aggregations", []):
                dimensions = rollup.setdefault("dimensions", [])
                if "__shuzi_snapshot_id" not in dimensions:
                    dimensions.append("__shuzi_snapshot_id")
            for policy in cube.get("access_policy", []):
                includes = policy.get("member_level", {}).get("includes")
                if isinstance(includes, list) and "__shuzi_snapshot_id" not in includes:
                    includes.append("__shuzi_snapshot_id")
            snapshot_id = location.get("snapshot_id")
        else:
            cube["sql"] = snapshot_sql(
                binding.dataset_id, version.version_id, dataset.table, publication.tables
            )
            snapshot_id = None
        snapshots[name] = {
            "dataset_id": binding.dataset_id,
            "version": version.version_id,
            **({"snapshot_id": snapshot_id} if snapshot_id else {}),
        }

        _double_rollup(cube, dataset, "DOUBLE PRECISION")
        tenant = session.info.get("tenant_id", "default")
        if tenant != "default":
            cube["data_source"] = snapshot_readers.data_source(tenant)
    broken = registry.broken_sql(model)
    if broken:
        raise _invalid(broken)
    semantic: dict[str, Any] = {
        "native": native,
        "bindings": {
            name: (resolved_bindings[name] if name in direct_sources else binding).definition_dump(
                exclude={"version"}
            )
            for name, binding in draft.bindings.items()
        },
        "engine_version": registry.COMPILE_FORMAT,
        "format": "canvas-v1",
    }

    if not legacy_timezone:
        semantic["timezone"] = draft.timezone

    translations = draft.model_dump(
        mode="json",
        exclude_none=True,
        include={
            "localizations",
            "view_localizations",
            "member_localizations",
        },
    )
    for translation_key, translation_value in translations.items():
        if translation_value:
            semantic[translation_key] = translation_value
    semantic.update(semantic_extras(draft))
    if draft.view_groups is not None:
        semantic["view_access"] = {
            view: sorted(
                (view_access.grant_of(grant) for grant in grants), key=lambda g: g["group"]
            )
            for view, grants in sorted(draft.view_groups.items())
        }
    if direct_sources:
        semantic["direct_sources"] = direct_sources
    if any(binding.registration_id for binding in resolved_bindings.values()):
        semantic["space_id"] = draft.space_id
    revision = registry.digest(semantic)
    first = next(iter(snapshots.values()))
    definition = {
        **semantic,
        "native": draft.native,
        "semantic_model": draft.id,
        "name": draft.name,
        "description": draft.description,
        "bindings": {
            name: (resolved_bindings[name] if name in direct_sources else binding).definition_dump()
            for name, binding in draft.bindings.items()
        },
        "snapshots": snapshots,
        **({} if legacy_cubes and set(snapshots) <= set(legacy_cubes) else _CONTEXT_BINDING),
    }
    model_key = registry.digest(
        {"model": model, "revision": revision, "engine_version": registry.COMPILE_FORMAT}
    )
    identity: dict[str, Any] = {
        "model_key": model_key,
        "model_id": draft.id,
        "snapshots": snapshots,
    }
    if native is not draft.native:
        identity["synonyms"] = registry.digest(draft.native)
    snapshot_set_id = registry.digest(
        {
            "tenant": session.info.get("tenant_id", "default"),
            "bindings": snapshots,
        }
    )
    return registry.Artifact(
        registry.digest(identity),
        revision,
        first["dataset_id"],
        first["version"],
        definition,
        model,
        model_key,
        snapshot_set_id,
    )


def validate_snapshots(session: Session, artifact: registry.Artifact) -> None:
    snapshots = artifact.definition.get("snapshots")
    if snapshots is None:
        resolve_version(session, artifact.source_id, artifact.version_id)
        return
    for binding in snapshots.values():
        if warehouse.is_live(binding):
            continue
        resolve_version(session, binding["dataset_id"], binding["version"])
        if (
            session.get(CubeSnapshotPublication, (binding["dataset_id"], binding["version"]))
            is None
        ):
            raise _invalid("模型绑定的快照副本已不可用，请重新发布模型")


def refresh_current_snapshots(session: Session, settings: Settings) -> int:

    frozen = _Frozen(session)
    refreshed = 0

    for row in session.scalars(
        select(SemanticModel)
        .where(SemanticModel.published_release_id.is_not(None))
        .order_by(SemanticModel.id)
        .with_for_update(skip_locked=True)
    ):
        outcome = _advance(session, settings, row, only=None, frozen=frozen)
        if outcome is not None and outcome.status == "advanced":
            refreshed += 1
    return refreshed


def refresh_published_models(
    session_factory: Any, settings: Settings, *, seen: dict[str, str] | None = None
) -> tuple[int, int]:

    table = SemanticModel.__table__
    with session_factory() as session:
        targets = session.execute(
            select(table.c.id, table.c.tenant_id)
            .where(table.c.published_release_id.is_not(None))
            .order_by(table.c.id)
        ).all()
    advanced = locked = 0
    for model_id, tenant in targets:
        try:
            with session_factory() as session:
                session.info["tenant_id"] = tenant
                row = session.scalar(
                    select(SemanticModel)
                    .where(SemanticModel.id == model_id)
                    .with_for_update(skip_locked=True)
                    .execution_options(populate_existing=True)
                )
                if row is None:
                    locked += 1
                    continue
                outcome = _advance(
                    session, settings, row, only=None, frozen=_Frozen(session), seen=seen
                )
                session.commit()
        except Exception:  # noqa: BLE001
            logger.exception("semantic_model_refresh_crashed", model=model_id)
            continue
        if outcome is not None and outcome.status == "advanced":
            advanced += 1
    return advanced, locked


def follow_dataset(
    session: Session, settings: Settings, collection_id: str, *, at_least: int | None = None
) -> list[ModelFollow]:

    results: list[ModelFollow] = []
    bound = _bound_models(session, collection_id)
    if not bound:
        return results

    rows = session.scalars(
        select(SemanticModel)
        .where(SemanticModel.id.in_(bound))
        .order_by(SemanticModel.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()
    for row in rows:
        outcome = _advance_guarded(
            session, settings, row, only=collection_id, at_least=at_least, frozen=set()
        )
        if outcome is not None:
            results.append(outcome)
    return results


def follow_datasets(
    session: Session,
    settings: Settings,
    snapshots: list[CollectionSnapshot],
    failed: dict[str, str] | None = None,
) -> list[tuple[str, ModelFollow]]:

    failed = failed or {}
    by_collection = {s.collection_id: s for s in snapshots}
    models: dict[str, list[str]] = {}
    for collection_id in sorted(by_collection):
        for model_id in _bound_models(session, collection_id):
            models.setdefault(model_id, []).append(collection_id)
    results: list[tuple[str, ModelFollow]] = []
    stopped: set[str] = set()
    for collection_id in sorted(failed):
        for model_id in _bound_models(session, collection_id):
            if model_id in stopped:
                continue
            stopped.add(model_id)
            reason = (
                f"这次执行里数据集 {collection_id} 没有成功（{failed[collection_id]}），"
                "模型没有切换，继续用上一版"
            )
            outcome = ModelFollow(model_id=model_id, status="blocked", reason=reason)
            for other in models.pop(model_id, []):
                results.append((other, outcome))
            results.append((collection_id, outcome))
    if not models:
        return results
    rows = session.scalars(
        select(SemanticModel)
        .where(SemanticModel.id.in_(sorted(models)))
        .order_by(SemanticModel.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()
    for row in rows:
        outcomes: list[tuple[str, ModelFollow]] = []
        row_blocked: ModelFollow | None = None
        try:
            with session.begin_nested() as savepoint:
                for collection_id in models[row.id]:
                    snapshot = by_collection[collection_id]
                    advanced = _advance(
                        session,
                        settings,
                        row,
                        only=collection_id,
                        at_least=snapshot.number,
                        frozen=set(),
                    )
                    if advanced is None:
                        continue
                    outcome = _verified(session, advanced, snapshot)
                    if outcome.status == "blocked":
                        row_blocked = outcome.model_copy(
                            update={"reason": f"数据集 {collection_id}：{outcome.reason}"}
                        )
                        savepoint.rollback()
                        break
                    outcomes.append((collection_id, outcome))
        except Exception as exc:  # noqa: BLE001
            reason = f"跟随时出错（{type(exc).__name__}: {str(exc)[:300]}）"
            logger.error("semantic_model_follow_crashed", model=row.id, error=reason, exc_info=True)
            row_blocked = ModelFollow(model_id=row.id, status="blocked", reason=reason)
        if row_blocked is not None:
            session.refresh(row)
            results.extend((c, row_blocked) for c in models[row.id])
        else:
            results.extend(outcomes)
    return results


def _advance_guarded(
    session: Session, settings: Settings, row: SemanticModel, **kwargs: Any
) -> ModelFollow | None:

    try:
        with session.begin_nested():
            return _advance(session, settings, row, **kwargs)
    except Exception as exc:  # noqa: BLE001
        reason = f"跟随时出错（{type(exc).__name__}: {str(exc)[:300]}）"
        logger.error("semantic_model_follow_crashed", model=row.id, error=reason, exc_info=True)
        return ModelFollow(model_id=row.id, status="blocked", reason=reason)


def advance_follow(session: Session, settings: Settings, job: CollectionJob, now: datetime) -> bool:

    from modules.data_platform.collection_jobs import notify_failed

    follow = CollectionFollow.model_validate(job.follow)
    if job.status != "running" or follow.stage not in ("replicas", "models"):
        return True
    started = follow.started_at
    if started.tzinfo is None:
        started = started.replace(tzinfo=timezone.utc)
    late = (now - started).total_seconds() > settings.collection_follow_timeout_seconds
    minutes = settings.collection_follow_timeout_seconds // 60
    prefix = f"第 {follow.snapshot_number} 版数据已生成可用，"

    def finish(status: str, error: str = "") -> bool:
        follow.stage = "done" if status == "success" else "failed"
        follow.finished_at, follow.waiting, follow.error = now, "", error
        job.follow = follow.model_dump(mode="json")
        job.status, job.finished_at = status, now
        job.error = error or None
        notify_failed(session, job)
        if status != "success":
            logger.error(
                "collection_follow_failed",
                job=job.id,
                collection_id=job.collection_id,
                stage=follow.stage,
                error=error,
            )
        return True

    def wait(reason: str) -> bool:
        follow.waiting = reason
        job.follow = follow.model_dump(mode="json")
        return False

    if late:
        return finish(
            "failed",
            f"{prefix}但{follow.waiting or '副本发布 / 模型切换这两步一直没有走完'}，"
            f"等了 {minutes} 分钟仍未完成；之后这一步走通了，兜底扫会自动把模型切到这一版",
        )
    snapshot = session.get(CollectionSnapshot, job.snapshot_id) if job.snapshot_id else None
    if snapshot is not None:
        prefix = f"第 {snapshot.number} 版数据已生成可用，"
    if job.cancel_requested:
        return finish(
            "cancelled", f"{prefix}已取消：模型没有切换到这一版，下一次刷新成功后才会跟上新数据"
        )
    if snapshot is None or snapshot.status != "ready":
        return finish("failed", f"{prefix}但这一版已不可用（被回收或作废），模型没有切换")
    if follow.stage == "replicas":
        missing = collection_snapshots.unpublished_tables(session, snapshot)
        if missing:
            return wait("发布到查询库这一步没有完成：表 " + "、".join(missing) + " 的副本还没发布")
        follow.stage = "models"
    if job.collection_id in _deploying_collections(session):
        return wait("模型切换这一步在等环境里进行中的部署结束")
    results = follow_dataset(session, settings, job.collection_id, at_least=snapshot.number)
    follow.models = [_verified(session, item, snapshot) for item in results]
    blocked = [item for item in follow.models if item.status == "blocked"]
    if blocked:
        detail = "；".join(f"模型 {item.model_id}：{item.reason}" for item in blocked)
        return finish("failed", f"{prefix}但模型切换这一步失败：{detail}")
    return finish("success")


def verify_follows(
    session: Session, results: list[ModelFollow], snapshot: CollectionSnapshot
) -> list[ModelFollow]:

    return [_verified(session, item, snapshot) for item in results]


def note_follow_crash(job: CollectionJob, error: str) -> None:

    follow = CollectionFollow.model_validate(job.follow)
    if job.status != "running" or follow.stage not in ("replicas", "models"):
        return
    follow.waiting = f"推进时出错（{error[:300]}），调度器每轮重试"
    job.follow = follow.model_dump(mode="json")


def _verified(session: Session, item: ModelFollow, snapshot: CollectionSnapshot) -> ModelFollow:

    if item.status == "blocked":
        return item
    row = session.get(SemanticModel, item.model_id)
    found = _published_bindings(session, row, snapshot.collection_id) if row else None
    if row is None or found is None:
        return item

    for path, served in execution.served_artifacts(session, row).items():
        if served is None:
            return item.model_copy(
                update={"status": "blocked", "reason": f"{path}的取数解析不出可查询的数据"}
            )
        current = served.definition.get("snapshots") or {}
        for name, binding in (found[1].definition.get("bindings") or {}).items():
            if (
                not isinstance(binding, dict)
                or binding.get("collection_id") != snapshot.collection_id
                or int(binding.get("definition_revision") or 0) != snapshot.definition_revision
            ):
                continue
            held = collection_snapshots.holding(
                session,
                snapshot.collection_id,
                snapshot.definition_revision,
                str(binding["table_id"]),
                (current.get(name) or {}).get("version"),
            )
            if held is None or held.number < snapshot.number:
                where = f"第 {held.number} 版" if held is not None else "一份认不出的数据"
                return item.model_copy(
                    update={
                        "status": "blocked",
                        "reason": (
                            f"{path}取数时，模型里的 {name} 还在读{where}，"
                            f"没有切到第 {snapshot.number} 版"
                        ),
                    }
                )
    return item


def _bound_models(session: Session, collection_id: str) -> list[str]:
    from modules.data_platform.collection_jobs import published_models_bound

    return published_models_bound(session, collection_id)


def _published_bindings(
    session: Session, row: SemanticModel, collection_id: str | None
) -> tuple[SemanticModelRelease, registry.Artifact] | None:

    release = session.scalar(
        select(SemanticModelRelease).where(
            SemanticModelRelease.id == row.published_release_id,
            SemanticModelRelease.model_id == row.id,
        )
    )
    if release is None:
        return None
    published = registry.fetch(session, release.artifact_id)
    raw = published.definition.get("bindings", {})
    if any(isinstance(b, dict) and b.get("registration_id") for b in raw.values()):
        return None
    if collection_id is not None and not any(
        isinstance(b, dict) and b.get("collection_id") == collection_id for b in raw.values()
    ):
        return None
    return release, published


def _current_artifact(
    session: Session, row: SemanticModel, published: registry.Artifact
) -> registry.Artifact:

    if row.current_snapshot_set_id and row.current_snapshot_set_id != published.snapshot_set_id:
        record_id = session.scalar(
            select(CubeModelArtifact.id)
            .where(
                CubeModelArtifact.model_key == published.compilation_key,
                CubeModelArtifact.snapshot_set_id == row.current_snapshot_set_id,
                CubeModelArtifact.definition["semantic_model"].astext == row.id,
            )
            .limit(1)
        )
        if record_id is not None:
            return registry.fetch(session, record_id)
    return published


class _Frozen:
    def __init__(self, session: Session) -> None:
        self._session = session
        self._ids: set[str] | None = None

    def __contains__(self, collection_id: object) -> bool:
        if self._ids is None:
            self._ids = (
                _following_collections(self._session)
                | _deploying_collections(self._session)
                | _cancelled_collections(self._session)
                | _executing_collections(self._session)
            )
        return collection_id in self._ids


def _following_collections(session: Session) -> set[str]:

    jobs = CollectionJob.__table__
    return set(
        session.scalars(
            select(jobs.c.collection_id).where(
                jobs.c.status == "running", jobs.c.follow.is_not(None)
            )
        )
    )


def _cancelled_collections(session: Session) -> set[str]:

    jobs = CollectionJob.__table__
    runs = TaskRun.__table__
    latest = (
        select(
            jobs.c.collection_id,
            jobs.c.status,
            runs.c.status.label("run_status"),
        )
        .outerjoin(runs, runs.c.id == jobs.c.task_run_id)
        .where(
            (jobs.c.follow.is_not(None)) | (jobs.c.task_run_id.is_not(None)),
            jobs.c.status.in_(("cancelled", "failed", "success")),
        )
        .distinct(jobs.c.collection_id)
        .order_by(jobs.c.collection_id, jobs.c.finished_at.desc().nulls_last())
        .subquery()
    )
    return set(
        session.scalars(
            select(latest.c.collection_id).where(
                (latest.c.status == "cancelled")
                | (latest.c.run_status.in_(("cancelled", "failed")))
            )
        )
    )


def _executing_collections(session: Session) -> set[str]:

    nodes, runs = TaskRunNode.__table__, TaskRun.__table__
    return {
        str(target)
        for (target,) in session.execute(
            select(nodes.c.target_id)
            .join(runs, runs.c.id == nodes.c.run_id)
            .where(
                nodes.c.kind == "dataset",
                nodes.c.target_id.is_not(None),
                runs.c.status.in_(("queued", "running")),
            )
            .distinct()
        )
    }


def _deploying_collections(session: Session) -> set[str]:

    from modules.data_platform.collection_jobs import deploying_collections

    return deploying_collections(session)


def _parquet_columns(path: Any) -> dict[str, tuple[str, bool, bool]] | None:

    try:
        parquet = pq.ParquetFile(path)
    except (OSError, ValueError):
        return None
    meta = parquet.metadata
    empty: dict[str, bool] = {}
    for index, field in enumerate(parquet.schema_arrow):
        if meta.num_rows == 0:
            empty[field.name] = True
            continue
        nulls = 0
        for group in range(meta.num_row_groups):
            stats = meta.row_group(group).column(index).statistics
            if stats is None or stats.null_count is None:
                nulls = -1
                break
            nulls += stats.null_count
        empty[field.name] = nulls == meta.num_rows
    return {
        field.name: (str(field.type), field.nullable, empty.get(field.name, False))
        for field in parquet.schema_arrow
    }


def _structure_diff(
    before_path: Any, after_path: Any, numeric: Collection[str] = ()
) -> list[str] | None:

    def number(kind: str) -> bool:
        return kind.startswith(("decimal", "int", "uint"))

    before = _parquet_columns(before_path)
    after = _parquet_columns(after_path)
    if before is None:
        return None
    if after is None:
        return ["新版本的数据文件读不到"]
    changes = []
    for column in sorted(set(before) | set(after)):
        if column not in after:
            changes.append(f"少了列 {column}")
        elif column not in before:
            changes.append(f"多了列 {column}")
        elif (
            before[column][0] != after[column][0]
            and not before[column][2]
            and not (column in numeric and number(before[column][0]) and number(after[column][0]))
        ):
            changes.append(f"列 {column} 的类型 {before[column][0]} → {after[column][0]}")
        elif before[column][1] != after[column][1]:
            nullable = "可空" if after[column][1] else "不可空"
            changes.append(f"列 {column} 变成{nullable}")
    return changes


def _structure_change(
    settings: Settings, session: Session, asset_id: str, old: str, new: str, label: str
) -> str | None:

    table = get_dataset(session, asset_id).table
    publication = session.get(CubeSnapshotPublication, (asset_id, new))
    location = (publication.tables if publication else {}).get(table) or {}
    changes = _structure_diff(
        VersionLayout(settings.data_root, asset_id, old).table_path(table),
        VersionLayout(settings.data_root, asset_id, new).table_path(table),
        location.get("numeric") or (),
    )
    if not changes:
        return None
    if changes == ["新版本的数据文件读不到"]:
        return f"{label}：新版本的数据文件读不到"
    return f"{label}的数据结构变了（{'；'.join(changes)}）"


def _advance(
    session: Session,
    settings: Settings,
    row: SemanticModel,
    *,
    only: str | None,
    frozen: set[str] | _Frozen,
    at_least: int | None = None,
    seen: dict[str, str] | None = None,
) -> ModelFollow | None:

    found = _published_bindings(session, row, only)
    if found is None:
        return None
    _release, published = found
    raw = published.definition.get("bindings", {})
    current_artifact = _current_artifact(session, row, published)
    held = current_artifact.definition.get("snapshots") or {}
    bindings: dict[str, Any] = {}
    numbers: tuple[int | None, int | None] = (None, None)
    for name, original in raw.items():
        binding = dict(original)
        version = (held.get(name) or {}).get("version") or binding.get("version")
        collection_id = binding.get("collection_id")
        if collection_id and (
            collection_id == only or (only is None and collection_id not in frozen)
        ):
            revision, table_id = int(binding["definition_revision"]), str(binding["table_id"])
            now = collection_snapshots.holding(session, collection_id, revision, table_id, version)
            floors = [n for n in (now.number if now else None, at_least) if n is not None]
            target = collection_snapshots.follow_target(
                session, collection_id, revision, at_least=max(floors) if floors else None
            )
            if target is not None and table_id in target.tables:
                version = target.tables[table_id]["version_id"]
                if collection_id == only:
                    numbers = (now.number if now else None, target.number)
            elif collection_id == only and now is not None:
                numbers = (now.number, now.number)
            binding["version"] = version
        elif collection_id or only is not None:
            binding["version"] = version
        bindings[name] = binding
    draft = SemanticModelDraft(
        id=row.id,
        name=published.definition.get("name", row.draft.get("name", row.id)),
        description=published.definition.get("description", ""),
        localizations=published.definition.get("localizations", {}),
        view_localizations=published.definition.get("view_localizations", {}),
        member_localizations=published.definition.get("member_localizations", {}),
        native=published.definition["native"],
        bindings=bindings,
        row_policy=published.definition.get("row_policy"),
        view_groups=published.definition.get("view_access"),
        **(
            {"timezone": published.definition["timezone"]}
            if "timezone" in published.definition
            else {}
        ),
    )

    def blocked(reason: str) -> ModelFollow:
        if seen is None or seen.get(row.id) != reason:
            logger.warning("semantic_model_refresh_skipped", model=row.id, reason=reason)
        if seen is not None:
            seen[row.id] = reason
        return ModelFollow(
            model_id=row.id,
            status="blocked",
            reason=reason,
            from_version=numbers[0],
            to_version=numbers[1],
        )

    previous = session.info.get("reachable_space_ids")
    session.info["reachable_space_ids"] = _binding_spaces(session, row, raw)
    try:
        current = bind_model(
            session,
            draft,
            settings,
            legacy_timezone="timezone" not in published.definition,
            legacy_cubes={
                cube["name"]
                for cube in published.model.get("cubes", [])
                if uses_filter_binding(cube)
            },
        )
    except AppError as exc:
        return blocked(exc.message)
    finally:
        if previous is None:
            session.info.pop("reachable_space_ids", None)
        else:
            session.info["reachable_space_ids"] = previous
    if current.compilation_key != published.compilation_key:
        return blocked("编译键变了（多半是数据结构变了），模型停在原快照，重新发布才会跟上新数据")
    after = current.definition.get("snapshots") or {}
    for name, entry in after.items():
        before = held.get(name)
        if (
            not isinstance(before, dict)
            or warehouse.is_live(entry)
            or before.get("version") == entry.get("version")
            or before.get("dataset_id") != entry.get("dataset_id")
        ):
            continue
        asset_id = str(entry["dataset_id"])
        binding = raw.get(name) or {}
        label = (
            f"数据集 {binding['collection_id']} 的表 {binding['table_id']}（模型里的 {name}）"
            if binding.get("collection_id")
            else f"表 {asset_id}（模型里的 {name}）"
        )
        changed = _structure_change(
            settings,
            session,
            asset_id,
            str(before["version"]),
            str(entry["version"]),
            label,
        )
        if changed:
            return blocked(changed + "，模型停在原来的数据上，确认后重新发布才会用上新数据")
    if current.snapshot_set_id == row.current_snapshot_set_id:
        return ModelFollow(
            model_id=row.id, status="unchanged", from_version=numbers[0], to_version=numbers[0]
        )
    registry.persist(session, current)
    row.current_snapshot_set_id = current.snapshot_set_id
    _hold_publication(session, row.id, warehouse.data_snapshots(after))
    if seen is not None:
        seen.pop(row.id, None)
    return ModelFollow(
        model_id=row.id, status="advanced", from_version=numbers[0], to_version=numbers[1]
    )


def _hold_publication(session: Session, model_id: str, snapshots: list[tuple[str, str]]) -> None:

    version_references.acquire(session, snapshots, kind="publication", owner_id=model_id)
    from sqlalchemy import delete, tuple_

    from db.version_references import VersionReference

    session.execute(
        delete(VersionReference).where(
            VersionReference.kind == "publication",
            VersionReference.owner_id == model_id,
            tuple_(VersionReference.source_id, VersionReference.version_id).not_in(snapshots),
        )
    )


def _binding_spaces(session: Session, row: SemanticModel, raw: dict[str, Any]) -> set[str]:
    spaces = {row.space_id} if row.space_id else set()
    for binding in raw.values():
        if not isinstance(binding, dict):
            continue
        if binding.get("collection_id"):
            collection = session.get(DatasetCollection, binding["collection_id"])
            if collection is not None and collection.space_id:
                spaces.add(collection.space_id)
        elif binding.get("dataset_id"):
            asset = session.get(TableAsset, binding["dataset_id"])
            if asset is not None and asset.space_id:
                spaces.add(asset.space_id)
    return spaces


def _probe_artifact(artifact: registry.Artifact, space_id: str | None) -> registry.Artifact:

    if not space_id:
        return artifact
    marker = {"space_id": space_id}
    return replace(
        artifact,
        id=registry.digest({"probe": artifact.id, **marker}),
        definition={**artifact.definition, "preview": marker},
        model_key=artifact.compilation_key,
        snapshot_set_key=artifact.snapshot_set_id,
    )


def public_views(model: dict[str, Any]) -> list[str]:

    return [v["name"] for v in model.get("views", []) if v.get("public", True)]


def row_probe_context(
    session: Session, artifact: registry.Artifact, space_id: str | None
) -> dict[str, Any]:

    trusted = session.info.get("cube_identity")
    if (
        not isinstance(trusted, dict)
        or not isinstance(trusted.get("tenant"), str)
        or not trusted["tenant"]
        or not isinstance(trusted.get("actor"), str)
        or not trusted["actor"]
        or trusted.get("actor_type") not in ("user", "client")
    ):
        raise ForbiddenError("模型发布缺少服务端可信身份")
    probe = _probe_artifact(artifact, space_id)
    registry.persist(session, probe)
    return {
        **registry.cube_context(probe),
        "tenant": trusted["tenant"],
        "actor": trusted["actor"],
        "actorType": trusted["actor_type"],
    }


def validate_model(
    session: Session,
    model_id: str,
    expected_revision: int,
    settings: Settings,
    *,
    live_check: str = "verify",
) -> SemanticModelValidation:
    record = get_model(session, model_id)
    if record.revision != expected_revision:
        raise ConflictError("草稿已变化，请保存并重新验证")
    artifact = bind_model(session, record.draft, settings, strict=True, live_check=live_check)
    registry.persist(session, artifact)
    timeout = runtime_config.platform_timeout(session, settings.cube_timeout_seconds)
    urls = cluster.query_urls(session, settings.cube_urls)
    with CubeClient(urls, settings.cube_api_secret, timeout=timeout) as client:
        tenant = session.info.get("tenant_id", "default")
        metadata = client.meta({**registry.cube_context(artifact), "tenant": tenant}, detail=True)
        choice = record.draft.row_policy
        rules = choice.rules_of() if choice is not None else []
        if choice is not None and rules:
            probe_context = row_probe_context(session, artifact, record.draft.space_id)
            for _policy_id, member in rules:
                probe_row_policy(
                    client,
                    probe_context,
                    member,
                    metadata,
                    artifact.model,
                    public_views(artifact.model),
                    public=frozenset(choice.public_cubes),
                )
    visible = {item.get("name") for item in metadata.get("cubes", [])}
    missing = {
        view["name"] for view in artifact.model["views"] if view.get("public", True)
    } - visible
    if missing:
        raise _invalid(f"语义模型未暴露视图: {sorted(missing)}")
    return SemanticModelValidation(
        artifact_id=artifact.id,
        model_key=artifact.compilation_key,
        snapshot_set_id=artifact.snapshot_set_id,
        semantic_revision=artifact.semantic_revision,
        snapshots=artifact.definition["snapshots"],
        metadata=metadata,
        timezone=record.draft.timezone,
    )


def publish_model(
    session: Session, model_id: str, expected_revision: int, settings: Settings
) -> SemanticModelPublication:
    validation = validate_model(session, model_id, expected_revision, settings)
    return apply_publication(session, model_id, expected_revision, validation)


def apply_publication(
    session: Session, model_id: str, expected_revision: int, validation: SemanticModelValidation
) -> SemanticModelPublication:

    release_id = registry.digest({"model_id": model_id, "artifact_id": validation.artifact_id})
    session.execute(
        insert(SemanticModelRelease)
        .values(
            id=release_id,
            model_id=model_id,
            artifact_id=validation.artifact_id,
            semantic_revision=validation.semantic_revision,
            model_key=validation.model_key,
            snapshot_set_id=validation.snapshot_set_id,
            cube_metadata=validation.metadata,
            timezone=validation.timezone,
        )
        .on_conflict_do_nothing(index_elements=["model_id", "artifact_id"])
    )
    release = session.get(SemanticModelRelease, (model_id, validation.artifact_id))
    assert release is not None
    release_id = release.id

    saved = session.execute(
        update(SemanticModel)
        .where(SemanticModel.id == model_id, SemanticModel.revision == expected_revision)
        .values(
            published_revision=validation.semantic_revision,
            published_artifact_id=validation.artifact_id,
            published_release_id=release_id,
            published_model_key=validation.model_key,
            current_snapshot_set_id=validation.snapshot_set_id,
        )
        .returning(SemanticModel.id)
    ).scalar_one_or_none()
    if saved is None:
        raise ConflictError("模型验证期间草稿已变化，请重新验证发布")
    artifact = registry.fetch(session, validation.artifact_id)

    snapshots = warehouse.data_snapshots(artifact.definition["snapshots"])

    references = [
        b
        for b in [
            *artifact.definition["bindings"].values(),
            *(artifact.definition.get("direct_sources") or {}).values(),
        ]
        if b.get("collection_id")
    ]
    collection_ids = sorted({b["collection_id"] for b in references})
    for collection_id in collection_ids:
        collection = session.scalar(
            select(DatasetCollection)
            .where(DatasetCollection.id == collection_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if collection is None:
            raise ConflictError("模型来源数据集已删除，请重新选择")
    for binding in references:
        if binding.get("collection_id"):
            if (
                session.get(
                    CollectionRevision,
                    (binding["collection_id"], binding["definition_revision"]),
                    populate_existing=True,
                )
                is None
            ):
                raise ConflictError("模型来源准备修订已删除")
            session.execute(
                insert(CollectionReference)
                .values(
                    collection_id=binding["collection_id"],
                    revision=binding["definition_revision"],
                    owner_id=validation.artifact_id,
                    tenant_id=session.info.get("tenant_id", "default"),
                )
                .on_conflict_do_nothing()
            )
    version_references.acquire(session, snapshots, kind="publication", owner_id=model_id)

    from sqlalchemy import delete, tuple_

    from db.version_references import VersionReference

    session.execute(
        delete(VersionReference).where(
            VersionReference.kind == "publication",
            VersionReference.owner_id == model_id,
            tuple_(VersionReference.source_id, VersionReference.version_id).not_in(snapshots),
        )
    )
    validate_snapshots(session, artifact)
    session.flush()
    row = session.get(SemanticModelRelease, (model_id, validation.artifact_id))
    assert row is not None
    return _publication(row, registry.fetch(session, row.artifact_id))


def _publication(
    row: SemanticModelRelease, artifact: registry.Artifact
) -> SemanticModelPublication:
    return SemanticModelPublication(
        release_id=row.id,
        model_id=row.model_id,
        artifact_id=row.artifact_id,
        model_key=artifact.compilation_key,
        snapshot_set_id=artifact.snapshot_set_id,
        semantic_revision=row.semantic_revision,
        snapshots=artifact.definition["snapshots"],
        metadata=row.cube_metadata,
        timezone=row.timezone or "UTC",
        published_at=row.published_at,
    )


def list_publications(session: Session, model_id: str) -> list[SemanticModelPublication]:
    get_model(session, model_id)
    return [
        _publication(row, registry.fetch(session, row.artifact_id))
        for row in session.scalars(
            select(SemanticModelRelease)
            .where(SemanticModelRelease.model_id == model_id)
            .order_by(SemanticModelRelease.published_at.desc())
        )
    ]


def _source_label(session: Session, binding: CubeBinding) -> str:

    if binding.registration_id:
        return f"{binding.schema_name}.{binding.table}" if binding.table else "SQL"
    if binding.collection_id:
        row = session.get(DatasetCollection, binding.collection_id)
        draft = row.draft if row is not None else {}
        table = next(
            (t.get("name") for t in draft.get("tables", []) if t.get("id") == binding.table_id),
            binding.table_id,
        )
        return f"{draft.get('name') or binding.collection_id} / {table}"
    asset = session.get(TableAsset, binding.dataset_id) if binding.dataset_id else None
    return asset.name if asset is not None else str(binding.dataset_id or "")


HIDDEN_SOURCE = "无权查看的数据集"
HIDDEN_SQL = "-- 无权查看：这是数据集里的数仓直连表，SQL 只给能看这个数据集的人"


def published_lineage(
    session: Session, model_id: str, can_see: Callable[[str], bool] | None = None
) -> SemanticModelLineageSource:

    artifact, _release = resolve_publication(session, model_id)
    definition = artifact.definition
    bindings = {
        name: CubeBinding.model_validate(raw)
        for name, raw in (definition.get("bindings") or {}).items()
    }
    direct_sources = definition.get("direct_sources") or {}
    sources: dict[str, str] = {}
    for name, binding in list(bindings.items()):
        direct = (
            CubeBinding.model_validate(direct_sources[name]) if name in direct_sources else None
        )
        dataset = (direct or binding).collection_id
        if dataset and can_see is not None and not can_see(dataset):
            sources[name] = HIDDEN_SOURCE + ("（数仓直连）" if direct else "")
            if direct is not None and binding.sql:
                bindings[name] = binding.model_copy(update={"sql": HIDDEN_SQL})
            continue
        sources[name] = (
            _source_label(session, direct) + "（数仓直连）"
            if direct is not None
            else _source_label(session, binding)
        )
    return SemanticModelLineageSource(
        name=str(definition.get("name") or model_id),
        native=definition["native"],
        bindings=bindings,
        sources=sources,
    )


def resolve_publication(
    session: Session, model_id: str, *, revision: str | None = None, artifact_id: str | None = None
) -> tuple[registry.Artifact, dict[str, Any]]:
    model = session.get(SemanticModel, model_id)
    if model is None or model.published_artifact_id is None:
        raise _invalid("该语义模型尚未发布")
    query = select(SemanticModelRelease).where(SemanticModelRelease.model_id == model_id)
    if artifact_id:
        query = query.where(SemanticModelRelease.artifact_id == artifact_id)
    elif revision:
        query = (
            query.where(SemanticModelRelease.semantic_revision == revision)
            .order_by(SemanticModelRelease.published_at.desc())
            .limit(1)
        )
    else:
        query = query.where(SemanticModelRelease.artifact_id == model.published_artifact_id)
    row = session.scalars(query).first()
    if row is None or (revision and row.semantic_revision != revision):
        raise _invalid("指定的发布版本不存在或不属于该模型")
    artifact = registry.fetch(session, row.artifact_id)
    validate_snapshots(session, artifact)
    return artifact, dict(row.cube_metadata)
