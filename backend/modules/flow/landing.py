from collections.abc import Callable
from pathlib import Path
from typing import Any

import duckdb
from sqlalchemy import or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from contracts.dataset import DatasetSpec
from contracts.errors import ConflictError, ErrorCode, ForbiddenError, InvalidRequestError
from contracts.flow import LandConfig, LandPreview
from db.models import TableAsset, Workflow, WorkflowLandBinding
from modules.data_platform import repository, sync
from modules.data_platform.mapping import FALSE_WORDS, TRUE_WORDS, RowMapper
from modules.data_platform.merge import NO_KEY_INCREMENTAL
from modules.flow.frames import Frame


def _binding(session: Session, workflow_id: str, node_id: str) -> WorkflowLandBinding | None:
    return session.get(
        WorkflowLandBinding, (session.info.get("tenant_id", "default"), workflow_id, node_id)
    )


def _authorize_target(session: Session, flow: Workflow | None, table: TableAsset | None) -> None:
    authorize = session.info.get("authorize_flow_landing")
    if callable(authorize):
        authorize(session, flow, table)
    elif (flow is not None and flow.space_id) or (table is not None and table.space_id):
        raise ForbiddenError("空间落地缺少服务端可信授权上下文")


def target(
    session: Session, config: LandConfig, workflow_id: str, node_id: str
) -> tuple[TableAsset | None, bool]:
    if config.new_table and config.dataset_id:
        raise InvalidRequestError("首次创建与选择已有表不能同时配置")
    flow = session.get(Workflow, workflow_id) if workflow_id else None
    if config.new_table and flow is None:
        raise InvalidRequestError("首次创建目标前请先保存工作流")
    binding = _binding(session, workflow_id, node_id) if config.new_table else None
    if binding and config.new_table and binding.dataset_id != config.new_table.id:
        raise ConflictError(
            "此节点已绑定目标，不能通过修改初始化编码更换表；请选择已有表或使用新节点"
        )
    identifier = binding.dataset_id if binding else config.dataset_id
    if config.new_table and binding is None:
        _authorize_target(session, flow, None)
        return None, False
    if not identifier:
        raise InvalidRequestError("请选择目标表或配置首次创建的表结构")
    record = session.get(TableAsset, identifier)
    if record is None or (binding and record.created_at != binding.asset_created_at):
        raise InvalidRequestError("已绑定的目标表已删除或不可访问，请显式修复绑定；不会自动重建")
    if record.origin != "shared":
        raise InvalidRequestError("数据集内部产物不能由工作流直接写入，请选择共享表资产")
    if record.space_id is not None and (flow is None or record.space_id != flow.space_id):
        raise InvalidRequestError("目标表不属于当前工作流空间，不能写入")
    if not record.enabled:
        raise InvalidRequestError("目标表已停用")
    _authorize_target(session, flow, record)
    return record, binding is not None


def _require_available(session: Session, spec: DatasetSpec) -> None:
    collision = session.execute(
        select(TableAsset.__table__.c.id).where(
            or_(
                TableAsset.__table__.c.id == spec.id,
                TableAsset.__table__.c.table_name == spec.table,
                (TableAsset.__table__.c.name == spec.name)
                & (TableAsset.__table__.c.tenant_id == session.info.get("tenant_id", "default")),
            )
        )
    ).first()
    if collision:
        raise ConflictError(
            "目标编码、表名或名称已被占用；请选择已有表或换一个独立目标，不能自动接管"
        )


def _initialize(session: Session, config: LandConfig, workflow_id: str, node_id: str) -> TableAsset:
    assert config.new_table is not None

    session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": "land-init"})
    record, _ = target(session, config, workflow_id, node_id)
    if record is not None:
        return record
    spec = config.new_table
    _require_available(session, spec)
    flow = session.get(Workflow, workflow_id)
    assert flow is not None

    spec = spec.model_copy(update={"space_id": flow.space_id, "folder_id": None, "owner_id": None})
    try:
        record = repository.save_dataset(session, spec, create_only=True)
    except IntegrityError as exc:
        raise ConflictError("目标已被其他请求创建，请更换编码或显式选择已有表") from exc
    session.add(
        WorkflowLandBinding(
            tenant_id=session.info.get("tenant_id", "default"),
            workflow_id=workflow_id,
            node_id=node_id,
            dataset_id=record.id,
            asset_created_at=record.created_at,
        )
    )
    session.flush()
    return record


def _plan(
    config: LandConfig, spec: DatasetSpec
) -> tuple[DatasetSpec, dict[str, str], set[str], set[str]]:

    existing = {c.column: c for c in spec.columns}
    additions = {c.column: c for c in config.add_columns}
    if len(additions) != len(config.add_columns):
        raise InvalidRequestError("批准新增列存在重复名称")
    for name, column in additions.items():
        if name in existing:
            if existing[name] != column:
                raise ConflictError(f"列 {name} 已存在且定义不同；不允许自动修改类型")
        elif not column.nullable:
            raise InvalidRequestError(f"新增列 {name} 必须可空；历史数据回填请先全量准备")
    expected_columns = config.expected_columns or (
        config.new_table.columns if config.new_table else []
    )
    if expected_columns:
        expected = {c.column: c for c in expected_columns}
        for name, column in existing.items():
            if column != expected.get(name) and column != additions.get(name):
                raise ConflictError(f"目标结构已变更：{name}，请重新检查并确认结构")
        if expected.keys() - existing.keys():
            raise ConflictError("目标列已被删除，请重新检查并确认结构")
    expected_key = config.expected_primary_key or (
        config.new_table.primary_key if config.new_table else []
    )
    if expected_key and spec.primary_key != expected_key:
        raise ConflictError("目标唯一键已变更，请重新检查并确认结构")
    added = additions.keys() - existing.keys()
    desired = spec.model_copy(
        update={"columns": spec.columns + [additions[n] for n in additions if n in added]}
    )
    names = {c.column for c in desired.columns}
    if config.column_mapping.keys() - names:
        raise InvalidRequestError("字段映射包含不存在的目标列")
    mapping = {name: config.column_mapping.get(name, name) for name in names}
    if any(not value for value in mapping.values()):
        raise InvalidRequestError("字段映射的来源列不能为空")
    sources = set(mapping.values())
    if sources & set(config.ignored_columns):
        raise InvalidRequestError("同一个源字段不能同时映射和忽略")
    return desired, mapping, sources, set(added)


def prepare(
    config: LandConfig, spec: DatasetSpec, rows: list[dict[str, Any]]
) -> tuple[DatasetSpec, list[dict[str, Any]], set[str]]:

    if not rows:
        raise InvalidRequestError("上游没有数据行，本次不创建目标或发布新版本")
    desired, mapping, sources, added = _plan(config, spec)
    output = []
    for index, row in enumerate(rows):
        missing = sources - row.keys()
        if missing:
            raise InvalidRequestError(
                f"第 {index + 1} 行缺少源字段 {sorted(missing)}；缺失不等于清空"
            )
        unknown = row.keys() - sources - set(config.ignored_columns)
        if unknown:
            raise InvalidRequestError(f"上游有未映射字段 {sorted(unknown)}；请明确新增、映射或忽略")
        output.append({name: row[source] for name, source in mapping.items()})

    if not desired.primary_key:
        return desired, output, added
    table = RowMapper(desired.columns).to_arrow(output)
    keys = table.select(desired.primary_key).to_pylist()
    seen = set()
    for row in keys:
        key = tuple(row[n] for n in desired.primary_key)
        if key in seen:
            raise InvalidRequestError(DUPLICATE_KEY)
        seen.add(key)
    return desired, output, added


def _reject_keyless_incremental(config: LandConfig, spec: DatasetSpec) -> None:

    if not spec.primary_key and config.mode == "incremental":
        raise InvalidRequestError(NO_KEY_INCREMENTAL, code=ErrorCode.INVALID_CONFIG)


DUPLICATE_KEY = "本批数据的唯一键重复，请先在上游明确去重规则"


def prepare_frame(
    config: LandConfig, spec: DatasetSpec, frame: Frame | None, workdir: Path
) -> tuple[DatasetSpec, Path, set[str]]:

    if frame is None or not frame.rows:
        raise InvalidRequestError("上游没有数据行，本次不创建目标或发布新版本")
    desired, mapping, sources, added = _plan(config, spec)
    columns = set(frame.columns)
    missing = sources - columns
    if missing:
        raise InvalidRequestError(f"上游缺少源字段 {sorted(missing)}；缺失不等于清空")
    partly = sources & frame.partial
    if partly:
        raise InvalidRequestError(f"有的行缺少源字段 {sorted(partly)}；缺失不等于清空")
    unknown = columns - sources - set(config.ignored_columns)
    if unknown:
        raise InvalidRequestError(f"上游有未映射字段 {sorted(unknown)}；请明确新增、映射或忽略")

    workdir.mkdir(parents=True, exist_ok=True)
    target_path = workdir / "delta.parquet"
    source = frame.source_sql()
    connection = duckdb.connect()
    try:
        connection.execute("SET TimeZone = 'UTC'")
        connection.execute("SET enable_progress_bar = false")
        kinds = {
            str(row[0]): str(row[1])
            for row in connection.execute(f"DESCRIBE SELECT * FROM {source}").fetchall()
        }
        plan = [
            (column, _quote(mapping[column.column]), kinds.get(mapping[column.column], "VARCHAR"))
            for column in desired.columns
        ]
        exprs = [_cast(column, quoted, kind) for column, quoted, kind in plan]
        checks = [
            f"count_if({quoted} IS NOT NULL AND ({expr}) IS NULL)"
            for (_, quoted, _), expr in zip(plan, exprs, strict=True)
        ] + [f"count_if({quoted} IS NULL)" for _, quoted, _ in plan]
        counts = connection.execute(f"SELECT {', '.join(checks)} FROM {source}").fetchone() or ()
        width = len(plan)
        for index, ((column, quoted, _), expr) in enumerate(zip(plan, exprs, strict=True)):
            if counts[index]:
                sample = connection.execute(
                    f"SELECT CAST({quoted} AS VARCHAR) FROM {source} "
                    f"WHERE {quoted} IS NOT NULL AND ({expr}) IS NULL LIMIT 1"
                ).fetchone()
                raise InvalidRequestError(
                    f"列 {column.column} 的值 {sample[0] if sample else ''!r} 无法转换为 "
                    f"{column.type}（共 {counts[index]} 行）"
                )
            if not column.nullable and counts[width + index]:
                raise InvalidRequestError(
                    f"列 {column.column} 不允许为空，但有 {counts[width + index]} 行没有值。"
                    "检查上游列名是否对得上——对不上就在「字段命名」节点里改。"
                )
        select = ", ".join(
            f"{expr} AS {_quote(column.column)}"
            for (column, _, _), expr in zip(plan, exprs, strict=True)
        )
        literal = str(target_path).replace("'", "''")
        connection.execute(
            f"COPY (SELECT {select} FROM {source}) TO '{literal}' "
            "(FORMAT PARQUET, COMPRESSION ZSTD)"
        )

        duplicated = None
        if desired.primary_key:
            keys = ", ".join(_quote(k) for k in desired.primary_key)
            duplicated = connection.execute(
                f"SELECT 1 FROM read_parquet('{literal}') GROUP BY {keys} "
                "HAVING count(*) > 1 LIMIT 1"
            ).fetchone()
    finally:
        connection.close()
    if duplicated:
        raise InvalidRequestError(DUPLICATE_KEY)
    return desired, target_path, added


def check(
    config: LandConfig,
    *,
    space_id: str | None,
    frame: Frame | None,
    workdir: Path,
    session: Session,
) -> int:

    if config.new_table or not config.dataset_id:
        raise InvalidRequestError("落地目标要选仓库里的表资产：运行时建表已不支持")
    record = session.get(TableAsset, config.dataset_id)
    if record is None:
        raise InvalidRequestError("落地目标表不存在或不可访问")
    if record.origin != "shared":
        raise InvalidRequestError("数据集内部产物不能由工作流直接写入，请选择共享表资产")
    if record.space_id is not None and record.space_id != space_id:
        raise InvalidRequestError("目标表不属于当前工作流空间，不能写入")
    if not record.enabled:
        raise InvalidRequestError("目标表已停用")
    spec = repository.dataset_spec(record)
    _reject_keyless_incremental(config, spec)
    prepare_frame(config, spec, frame, workdir)
    return frame.rows if frame is not None else 0


def execute(
    config: LandConfig,
    *,
    workflow_id: str,
    node_id: str,
    session_factory: sessionmaker[Session],
    tenant_id: str,
    data_root: Path,
    rows: list[dict[str, Any]] | None = None,
    frame: Frame | None = None,
    workdir: Path | None = None,
    authorize: Callable[[Session, Workflow | None, TableAsset | None], None] | None = None,
) -> sync.SyncOutcome:

    if not rows and (frame is None or not frame.rows):
        raise InvalidRequestError("上游没有数据行，本次不创建目标或发布新版本")
    if config.new_table and config.dataset_id:
        raise InvalidRequestError("首次创建与选择已有表不能同时配置")

    factory = sessionmaker(
        bind=session_factory.kw["bind"],
        expire_on_commit=False,
        info={"tenant_id": tenant_id, "authorize_flow_landing": authorize},
    )
    record: TableAsset | None
    with factory.begin() as session:
        if config.new_table:
            record = _initialize(session, config, workflow_id, node_id)
        else:
            record, _ = target(session, config, workflow_id, node_id)
        assert record is not None
        identifier = record.id

    with sync.SourceLock(f"dataset:{identifier}") as acquired:
        if not acquired:
            raise ConflictError("目标表正在写入，请稍后重试；本次没有写入数据")
        with factory() as session:
            record, _ = target(session, config, workflow_id, node_id)
            assert record is not None
            current = repository.dataset_spec(record)
            revision = record.revision
        _reject_keyless_incremental(config, current)
        mapped: list[dict[str, Any]] | None = None
        delta: Path | None = None
        if frame is not None and frame.rows:
            spec, delta, added = prepare_frame(
                config, current, frame, workdir or Path(data_root) / "_flow_spool" / "adhoc"
            )
        else:
            spec, mapped, added = prepare(config, current, rows or [])

        with factory() as session:
            target(session, config, workflow_id, node_id)
        outcome = sync._land_locked(
            spec=spec,
            rows=mapped,
            delta=delta,
            rows_fetched=frame.rows if frame is not None else None,
            session_factory=factory,
            data_root=data_root,
            trigger="push",
            mode=config.mode,
            expected_revision=revision,
            added_columns=added,
        )
        if outcome.status != "success":
            raise InvalidRequestError(outcome.error or "落地未成功")
        return outcome


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


_INTEGERS = (
    "TINYINT",
    "SMALLINT",
    "INTEGER",
    "BIGINT",
    "HUGEINT",
    "UTINYINT",
    "USMALLINT",
    "UINTEGER",
    "UBIGINT",
    "UHUGEINT",
)
_FRACTIONS = ("FLOAT", "DOUBLE", "REAL")


def _cast(column: Any, source: str, kind: str) -> str:

    kind = kind.upper()
    fraction = kind in _FRACTIONS or kind.startswith("DECIMAL")
    numeric = fraction or kind in _INTEGERS
    text_value = f"trim(CAST({source} AS VARCHAR))"
    if column.type == "string":
        return f"CAST({source} AS VARCHAR)"
    if column.type == "integer":
        if fraction:
            return f"CASE WHEN {source} = trunc({source}) THEN TRY_CAST({source} AS BIGINT) END"
        return f"TRY_CAST({source} AS BIGINT)" if numeric else f"TRY_CAST({text_value} AS BIGINT)"
    if column.type == "decimal":
        target = f"DECIMAL({column.precision},{column.scale})"
        return (
            f"TRY_CAST({source} AS {target})" if numeric else f"TRY_CAST({text_value} AS {target})"
        )
    if column.type == "boolean":
        if kind == "BOOLEAN":
            return source
        if numeric:
            return f"({source} <> 0)"
        truthy = ", ".join(f"'{w}'" for w in sorted(TRUE_WORDS))
        falsy = ", ".join(f"'{w}'" for w in sorted(FALSE_WORDS))
        return (
            f"CASE WHEN lower({text_value}) IN ({truthy}) THEN TRUE "
            f"WHEN lower({text_value}) IN ({falsy}) THEN FALSE END"
        )
    if column.type == "date":
        if kind == "DATE":
            return source
        if kind.startswith("TIMESTAMP"):
            return f"CAST({source} AS DATE)"
        return f"TRY_CAST(left({text_value}, 10) AS DATE)"
    if column.type == "timestamp":
        if kind == "TIMESTAMP WITH TIME ZONE":
            return source
        if kind.startswith("TIMESTAMP") or kind == "DATE":
            return f"timezone('UTC', CAST({source} AS TIMESTAMP))"
        return f"TRY_CAST(replace({text_value}, 'Z', '+00:00') AS TIMESTAMPTZ)"
    raise AssertionError(f"未处理的列类型: {column.type}")


def preview(
    session: Session,
    config: LandConfig,
    *,
    workflow_id: str,
    node_id: str,
    input_nodes: list[str],
    actor_id: str,
) -> LandPreview:
    from db.models import FlowDebugCache
    from modules.data_platform.tabular import infer
    from modules.flow import debug

    result = LandPreview(
        warnings=[
            "结构来自本人上游运行缓存，不保证对应当前草稿；缓存时间为最近访问时间，修改上游后请重新运行。",
            "类型和唯一键检查仅基于缓存样本，正式运行会重新校验全部输入；金额精度需确认。",
        ]
    )
    rows: list[dict[str, Any]] = []
    for identifier in dict.fromkeys(input_nodes):
        cached = debug.rows_of(session, workflow_id, actor_id, identifier)
        cached_record = session.get(FlowDebugCache, (workflow_id, actor_id, identifier))
        if cached_record and (
            result.sample_at is None or cached_record.updated_at < result.sample_at
        ):
            result.sample_at = cached_record.updated_at
        if cached.reason:
            result.issues.append(f"上游 {cached.label or identifier} 缓存不可用：{cached.reason}")
        elif not cached.rows:
            result.issues.append(f"上游 {cached.label or identifier} 尚无数据，请先运行上游")
        rows.extend(cached.rows[:1000])
    rows = rows[:1000]
    result.sample_rows = len(rows)
    result.input_columns = list(dict.fromkeys(k for row in rows for k in row))
    result.source_columns = infer(result.input_columns, rows)
    try:
        effective = config
        if not config.dataset_id and config.new_table is None:
            binding = _binding(session, workflow_id, node_id)
            if binding:
                candidate = session.get(TableAsset, binding.dataset_id)
                if candidate is None or candidate.created_at != binding.asset_created_at:
                    raise InvalidRequestError("已绑定目标已删除或不可访问，不会自动重建")
                effective = config.model_copy(update={"dataset_id": binding.dataset_id})
                result.bound = True
        record, bound = target(session, effective, workflow_id, node_id)
        result.bound = result.bound or bound
        result.target = repository.dataset_spec(record) if record else config.new_table
        result.dataset_id = result.target.id if result.target else ""
        if record is None and config.new_table:
            _require_available(session, config.new_table)
        if result.target:
            _reject_keyless_incremental(config, result.target)
            desired, _, added = prepare(config, result.target, rows)
            if added:
                result.warnings.append("将新增可空列：" + "、".join(sorted(added)) + "；历史行填空")
    except (InvalidRequestError, ConflictError) as exc:
        result.issues.append(exc.message)
    if not input_nodes:
        result.issues.append("请连接上游节点并先运行上游获取结构")
    return result
