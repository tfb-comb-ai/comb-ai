import hashlib
import json
from datetime import date
from typing import TYPE_CHECKING

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from contracts.dataset_collection import DatasetCollectionDraft, DatasetTableEntry
from contracts.errors import AppError
from db.models import (
    AppUser,
    AuditLog,
    CollectionJob,
    CollectionRevision,
    DatasetCollection,
    DataVersion,
    TableAsset,
)
from modules.data_platform import collection_jobs, collection_snapshots
from modules.data_platform import collections as collection_service
from modules.data_platform.collection_revisions import resolve_entry
from modules.demo.definitions import col
from modules.governance import audit, collection_execution
from modules.governance.authorization import (
    require_capability,
    require_controlled_space,
    require_resource,
)
from modules.governance.cube_context import bind
from modules.governance.tokens import Principal

if TYPE_CHECKING:
    from modules.demo.scenarios import DemoScenario

NAMES = {
    "sales": ("商品销售数据集", "营业日期", "月度营业期间"),
    "valuation": ("资产估值数据集", "估值日期", "月末估值期间"),
    "finance": ("财务报表数据集", "会计日期", "月度会计期间"),
    "leasing": ("园区租赁数据集", "账期日期", "月度账期"),
    "budget": ("全面预算数据集", "预算日期", "月度预算期间"),
    "fund": ("基金与资产数据集", "估值日期", "月度经营期间"),
    "develop": ("开发建设数据集", "进度日期", "月度进度期间"),
    "esg": ("ESG 与能源数据集", "能耗日期", "月度能耗期间"),
    "service": ("物业服务数据集", "报修日期", "月度服务期间"),
    "investor": ("投资人披露数据集", "披露日期", "月度披露期间"),
}
DESCRIPTIONS = {
    "sales": "销售及退款明细与商品、门店、客户主数据；准备营业日历及月度周内天数。",
    "valuation": "估值、交易、净值与资产、组合主数据；准备月末日期和估值期间。",
    "finance": "利润、资产负债、现金流与公司、科目主数据；准备月度会计期间。",
    "leasing": "园区月度经营、租约、租金账单与园区、租户主数据；准备月度账期。",
    "budget": "预算 / 最新预测 / 实际、租金量价驱动、资本性支出与成本中心、科目主数据；"
    "准备月度预算期间。",
    "fund": "基金、园区、园区月度经营、季末估值、基金现金流与季度业绩；准备月度经营期间。",
    "develop": "开发项目、项目月度进度与投资、投资分项；准备月度进度期间。",
    "esg": "园区绿色建筑与光伏、园区月度能耗与碳排；准备月度能耗期间。",
    "service": "服务工单、班组月度人数与处理量和园区、班组主数据；准备月度服务期间。",
    "investor": "园区月度经营、季末估值、基金季度业绩、园区月度能耗与园区、基金主数据；"
    "准备月度披露期间。",
}
VERSION = "shuzi.demo.collections/v1"


def draft(scenario: "DemoScenario", today: date, space_id: str) -> DatasetCollectionDraft:
    name, calendar_name, period_name = NAMES[scenario.key]
    tables = [
        DatasetTableEntry(
            id=item.spec.id,
            name=item.spec.name.removeprefix("演示 · "),
            description=item.spec.description,
            source={"kind": "table_asset", "table_asset_id": item.spec.id},
            columns=item.spec.columns,
            grain=item.spec.primary_key,
        )
        for item in scenario.datasets
        if item.spec.id != f"demo_{scenario.key}_permissions"
    ]
    tables.extend(
        [
            DatasetTableEntry(
                id="calendar_days",
                name=f"{calendar_name}（原始日期）",
                description="当前及上一自然年的逐日日期。",
                source={
                    "kind": "date_table",
                    "start": date(today.year - 1, 1, 1),
                    "end": date(today.year, 12, 31),
                },
                columns=[
                    col("date_key", "date", "日期", nullable=False),
                    col("year", "integer", "年", nullable=False),
                    col("quarter", "integer", "季度", nullable=False),
                    col("month", "integer", "月", nullable=False),
                    col("day", "integer", "日", nullable=False),
                ],
                grain=["date_key"],
            ),
            DatasetTableEntry(
                id="calendar",
                name=calendar_name,
                description="当前及上一自然年，包含年月编码和周末标记。",
                source={
                    "kind": "sql",
                    "sql": (
                        "SELECT date_key, year, quarter, month, day, "
                        "strftime(date_key, '%Y-%m') AS month_key, "
                        "isodow(date_key) >= 6 AS is_weekend "
                        "FROM calendar_days"
                    ),
                    "inputs": [{"alias": "calendar_days", "table_id": "calendar_days"}],
                },
                columns=[
                    col("date_key", "date", "日期", nullable=False),
                    col("year", "integer", "年", nullable=False),
                    col("quarter", "integer", "季度", nullable=False),
                    col("month", "integer", "月", nullable=False),
                    col("day", "integer", "日", nullable=False),
                    col("month_key", "string", "年月", nullable=False),
                    col("is_weekend", "boolean", "周末", nullable=False),
                ],
                grain=["date_key"],
                storage_mode="materialized",
            ),
            DatasetTableEntry(
                id="periods",
                name=period_name,
                description="按年月汇总期间起止日、自然天数和周一至周五天数。",
                source={
                    "kind": "sql",
                    "sql": (
                        "SELECT date_trunc('month', date_key)::DATE AS period_start, "
                        "max(date_key) AS period_end, month_key AS period_key, "
                        "count(*)::INTEGER AS days_in_period, "
                        "sum(CASE WHEN is_weekend THEN 0 ELSE 1 END)::INTEGER AS weekday_days "
                        "FROM calendar_input GROUP BY 1, month_key ORDER BY 1"
                    ),
                    "inputs": [{"alias": "calendar_input", "table_id": "calendar"}],
                },
                columns=[
                    col("period_start", "date", "期间起日", nullable=False),
                    col("period_end", "date", "期间末日", nullable=False),
                    col("period_key", "string", "年月", nullable=False),
                    col("days_in_period", "integer", "自然天数", nullable=False),
                    col("weekday_days", "integer", "周内天数", nullable=False),
                ],
                grain=["period_start"],
                storage_mode="materialized",
            ),
        ]
    )
    assert scenario.collection_id is not None
    return DatasetCollectionDraft(
        id=scenario.collection_id,
        name=name,
        description=DESCRIPTIONS[scenario.key],
        space_id=space_id,
        tags=["演示"],
        tables=tables,
    )


def _marker(
    session: Session, scenario: "DemoScenario", space_id: str, phase: str
) -> AuditLog | None:
    return session.scalar(
        select(AuditLog).where(
            AuditLog.action == f"demo.collection.{phase}",
            AuditLog.resource == scenario.collection_id,
            AuditLog.detail["version"].astext == VERSION,
            AuditLog.detail["scene"].astext == scenario.key,
            AuditLog.detail["space_id"].astext == space_id,
        )
    )


def initialized(session: Session, scenario: "DemoScenario", space_id: str) -> bool:
    return _marker(session, scenario, space_id, "ready") is not None


def _fingerprint(definition: dict) -> str:

    normalized = DatasetCollectionDraft.model_validate(definition).model_dump(mode="json")
    return hashlib.sha256(json.dumps(normalized, sort_keys=True).encode()).hexdigest()


def _ready(session: Session, record: DatasetCollection) -> bool:
    if record.published_revision is None or record.space_id is None:
        return False
    snapshot = collection_snapshots.latest_ready(
        session, record.id, revision=record.published_revision, tenant_id=record.tenant_id
    )
    revision = session.get(CollectionRevision, (record.id, record.published_revision))
    if (
        snapshot is None
        or revision is None
        or snapshot.collection_id != record.id
        or snapshot.tenant_id != record.tenant_id
        or snapshot.status != "ready"
        or snapshot.definition_revision != record.published_revision
    ):
        return False
    job = session.get(CollectionJob, snapshot.job_id) if snapshot.job_id else None
    if job is None or job.status != "success" or job.collection_id != record.id:
        return False
    definition = DatasetCollectionDraft.model_validate(revision.definition)
    for entry in definition.tables:
        if entry.storage_mode != "materialized":
            continue
        try:
            _, source, version = resolve_entry(
                session, record.id, revision.revision, entry.id, reachable={record.space_id}
            )
        except AppError:
            return False
        asset = session.get(TableAsset, source)
        ready = session.scalar(
            select(DataVersion).where(
                DataVersion.source_id == source,
                DataVersion.version_id == version,
                DataVersion.status == "ready",
            )
        )
        if (
            asset is None
            or asset.tenant_id != record.tenant_id
            or asset.space_id != record.space_id
            or asset.owner_dataset_id != record.id
            or ready is None
        ):
            return False
    return True


def _administrator(session: Session, definition: DatasetCollectionDraft) -> Principal | None:
    for user in session.scalars(
        select(AppUser)
        .where(
            AppUser.tenant_id == session.info["tenant_id"],
            AppUser.role == "admin",
            AppUser.enabled.is_(True),
        )
        .order_by(AppUser.id)
    ):
        principal = Principal(
            actor_type="user",
            actor_id=user.id,
            role=user.role,
            tenant_id=user.tenant_id,
            auth_version=user.auth_version,
        )
        try:
            require_resource(session, principal, "collection", definition.id, "publish")
            collection_execution.authorize_sources(session, principal, definition, raw=True)
        except AppError:
            continue
        return principal
    return None


def seed(
    session_factory: sessionmaker[Session],
    space_id: str,
    today: date,
    scenario: "DemoScenario",
    owner: Principal,
) -> str:

    with session_factory() as session:
        bind(session, owner)
        if initialized(session, scenario, space_id):
            return "ok（已初始化，保留用户修改）"
        created = _marker(session, scenario, space_id, "create")
        record = session.get(DatasetCollection, scenario.collection_id)
        if record is None:
            if created is not None:
                return "等待：已初始化的集合被删除或已移除，请由管理员处理"
            require_capability(session, owner, space_id, "datasets.create", write=True)
            require_controlled_space(session, space_id)
            definition = draft(scenario, today, space_id)
            collection_execution.authorize_sources(session, owner, definition)
            record = collection_service.save_draft(session, definition, expected_revision=0)
            audit.record(
                session,
                actor=owner,
                action="demo.collection.create",
                resource=record.id,
                detail={
                    "version": VERSION,
                    "scene": scenario.key,
                    "space_id": space_id,
                    "fingerprint": _fingerprint(record.draft),
                },
            )
            session.commit()
            created = _marker(session, scenario, space_id, "create")
        if record.tenant_id != owner.tenant_id or record.space_id != space_id:
            raise RuntimeError(f"演示集合标识属于其他空间：{scenario.collection_id}")
        if created is None:
            return "等待：集合已有用户定义，不自动发布，请由管理员处理"
        if _ready(session, record):
            audit.record(
                session,
                actor=owner,
                action="demo.collection.ready",
                resource=record.id,
                detail={"version": VERSION, "scene": scenario.key, "space_id": space_id},
            )
            session.commit()
            return "ok（多表准备定义已发布）"
        if _fingerprint(record.draft) != created.detail.get("fingerprint"):
            return "等待：集合草稿已有人工修改，请通过数据集页面正常发布"
        if collection_jobs.active_build(session, record.id) is not None:
            return "等待：集合准备定义正在后台构建"
        if record.published_revision is not None:
            return "等待：集合已发布版本不可用，请由管理员处理"
        latest = session.scalar(
            select(CollectionJob)
            .where(CollectionJob.collection_id == record.id, CollectionJob.kind == "publish")
            .order_by(CollectionJob.created_at.desc())
            .limit(1)
        )
        if latest is not None and latest.status == "cancelled":
            return "等待：集合构建已取消，请由管理员处理"
        require_controlled_space(session, space_id)
        definition = DatasetCollectionDraft.model_validate(record.draft)
        administrator = _administrator(session, definition)
        if administrator is None:
            return "等待：缺少有集合发布及来源读取权限的启用平台管理员"
        job = collection_jobs.enqueue(
            session,
            collection_id=record.id,
            kind="publish",
            actor_id=administrator.actor_id,
            expected_revision=record.draft_revision,
            retry_of=latest.snapshot_id
            if latest is not None and latest.status == "failed"
            else None,
        )
        collection_execution.record_identity(session, administrator, job)
        audit.record(
            session,
            actor=administrator,
            action="dataset_collection.publish",
            resource=record.id,
            detail={"job_id": job.id, "demo_version": VERSION},
        )
        session.commit()
        return "等待：集合发布已排队，由后台生成日历与期间表"
