from __future__ import annotations

import json
import secrets
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from uuid import NAMESPACE_URL, uuid5

import pyarrow.parquet as pq
import structlog
import yaml
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from contracts.dataset import DatasetSpec
from contracts.errors import AppError
from contracts.row_policy import ALL_VALUES
from core.settings import Settings, get_settings
from db.code_models import CodeDeployment, CodeEnvironment, CodeRepo
from db.models import (
    AppUser,
    AuditLog,
    CubeSnapshotPublication,
    DataVersion,
    TableAsset,
)
from db.report_models import LibraryEntry
from db.row_policy_models import RowPolicy
from db.space_models import Space
from modules.codebase import deploy
from modules.codebase import service as code_service
from modules.data_platform import repository, sync, version_references
from modules.data_platform.cube_snapshot import snapshot_sql
from modules.data_platform.storage import VersionLayout
from modules.demo import access, permissions
from modules.demo import code as demo_code
from modules.demo.scenarios import SCENARIOS, DemoScenario
from modules.governance import (
    audit,
    collection_execution,
    preset_roles,
    report_library,
    row_policy,
    space_codes,
)
from modules.governance.cube_context import bind as bind_cube_identity
from modules.governance.tokens import Principal
from modules.repository import engine

logger = structlog.get_logger(__name__)
TENANT = "default"
REPORTS_VERSION = "shuzi.demo.reports/v1"

SPACE_NAME = "演示 · 估值分析"
OWNER = Principal(
    actor_type="user", actor_id="demo", role="admin", display_name="演示数据", tenant_id=TENANT
)


@dataclass
class Status:
    steps: dict[str, str] = field(default_factory=dict)
    done: bool = False

    def line(self) -> str:
        return "；".join(f"{k}={v}" for k, v in self.steps.items())


def _bind(session: Session, owner: Principal) -> None:
    bind_cube_identity(session, owner)


def _space_id(scenario: DemoScenario) -> str:
    return str(uuid5(NAMESPACE_URL, json.dumps(["shuzi-demo", TENANT, scenario.key])))


def _space(session_factory: sessionmaker[Session], scenario: DemoScenario, owner: Principal) -> str:

    identifier = _space_id(scenario)
    with session_factory() as session:
        space = session.get(Space, identifier)
        if space is None:
            session.add(
                Space(
                    id=identifier,
                    tenant_id=owner.tenant_id,
                    name=scenario.name,
                    code=space_codes.allocate(
                        session,
                        owner.tenant_id,
                        space_codes.normalize(scenario.key, lead="s"),
                        fallback="s" + secrets.token_hex(3),
                    ),
                    kind="team",
                    owner_id=owner.actor_id,
                    demo=True,
                )
            )
        elif space.tenant_id != owner.tenant_id or space.kind != "team":
            raise RuntimeError(f"演示空间标识冲突：{scenario.key}")
        else:
            space.demo = True
        session.flush()
        preset_roles.seed(session, identifier)
        session.commit()
    return identifier


def ensure_assets(
    session_factory: sessionmaker[Session], space_id: str, scenario: DemoScenario, owner: Principal
) -> int:

    changed = 0
    for item in scenario.datasets:
        spec = item.spec.model_copy(update={"space_id": space_id, "owner_id": owner.actor_id})
        with session_factory() as session:
            _bind(session, owner)
            record = session.get(TableAsset, spec.id)
            if record is None:
                if spec.id == f"demo_{scenario.key}_permissions" and _row_policy_initialized(
                    session, scenario.key
                ):
                    raise RuntimeError("演示权限表已移除，不自动恢复授权，请由管理员处理")
                repository.save_dataset(session, spec)
            elif record.tenant_id != owner.tenant_id or record.space_id not in (None, space_id):
                raise RuntimeError(f"演示表资产标识属于其他空间：{spec.id}")
            elif record.space_id is None:
                record.space_id = space_id
            elif not record.code_managed and (
                (live := repository.get_dataset(session, spec.id)).columns != spec.columns
                or live.primary_key != spec.primary_key
            ):
                spec = spec.model_copy(
                    update={"folder_id": record.folder_id, "enabled": record.enabled}
                )
                repository.save_dataset(session, spec)
            else:
                continue
            session.commit()
            changed += 1
    return changed


def _current(session: Session, dataset_id: str) -> DataVersion | None:
    return session.scalar(
        select(DataVersion).where(
            DataVersion.source_id == dataset_id,
            DataVersion.status == "ready",
            DataVersion.is_current.is_(True),
        )
    )


def _datasets(
    session_factory: sessionmaker[Session],
    data_root: Path,
    today: date,
    space_id: str,
    scenario: DemoScenario,
    owner: Principal,
) -> str:
    fixed = ensure_assets(session_factory, space_id, scenario, owner)
    landed = 0
    for item in scenario.datasets:
        with session_factory() as session:
            _bind(session, owner)
            spec = repository.get_dataset(session, item.spec.id)
            ready = _current(session, item.spec.id)
            path = ready and VersionLayout(data_root, spec.id, ready.version_id).table_path(
                spec.table
            )

            if path and path.is_file() and _has_columns(path, spec):
                continue
            if item.spec.id == f"demo_{scenario.key}_permissions" and _row_policy_initialized(
                session, scenario.key
            ):
                raise RuntimeError("演示权限数据缺失，不自动恢复授权，请由管理员处理")
        rows = item.rows(today)
        if item.spec.id == f"demo_{scenario.key}_permissions":
            with session_factory() as session:
                administrators = session.scalars(
                    select(AppUser.code).where(
                        AppUser.tenant_id == owner.tenant_id,
                        AppUser.role == "admin",
                        AppUser.enabled.is_(True),
                    )
                )
                rows = permissions.rows(scenario.key, administrators=administrators)
        outcome = sync.land_rows(
            spec=spec,
            rows=rows,
            session_factory=session_factory,
            data_root=data_root,
            trigger="manual",
        )
        if outcome.status != "success":
            raise RuntimeError(f"数据集 {spec.id} 落地失败：{outcome.error or outcome.status}")
        landed += 1
    return f"ok（本轮落地 {landed} 个，新增或归属调整 {fixed} 个）"


def _has_columns(path: Path, spec: DatasetSpec) -> bool:
    return {c.column for c in spec.columns} <= set(pq.read_schema(path).names)


def _row_policy_initialized(session: Session, key: str) -> bool:
    return bool(
        session.scalar(
            select(AuditLog.id).where(
                AuditLog.action == "demo.row_policy.create", AuditLog.resource == f"rp_demo_{key}"
            )
        )
    )


def ensure_dev_access(
    session_factory: sessionmaker[Session], data_root: Path, scenarios: Any = SCENARIOS
) -> list[str]:

    if not get_settings().dev_skip_auth:
        return []
    dev = access.DEVELOPMENT_USER
    with session_factory() as session:
        if session.get(AppUser, dev) is None:
            session.add(
                AppUser(
                    id=dev,
                    tenant_id=TENANT,
                    code=dev,
                    display_name="开发模式",
                    role="admin",
                    remark="开发模式（DEV_SKIP_AUTH）的身份。行权限按账号判定，没有这一行就看不到演示数据。",
                )
            )
            session.commit()
    landed: list[str] = []
    for scenario in scenarios:
        dataset_id = f"demo_{scenario.key}_permissions"
        with session_factory() as session:
            _bind(session, OWNER)
            policy = session.get(RowPolicy, f"rp_demo_{scenario.key}")
            ready = _current(session, dataset_id)
            if policy is None or ready is None:
                continue
            spec = repository.get_dataset(session, dataset_id)
            user_column, value_column = policy.user_column, policy.value_column
            version_id = ready.version_id
        path = VersionLayout(data_root, dataset_id, version_id).table_path(spec.table)
        rows = pq.read_table(path, columns=[c.column for c in spec.columns]).to_pylist()
        if any(row_policy.normalize(row.get(user_column)) == dev for row in rows):
            continue
        grant = {spec.primary_key[0]: f"{scenario.key}_dev", user_column: dev, value_column: "*"}
        outcome = sync.land_rows(
            spec=spec,
            rows=[*rows, grant],
            session_factory=session_factory,
            data_root=data_root,
            trigger="manual",
        )
        if outcome.status != "success":
            raise RuntimeError(f"给开发模式补演示授权失败：{dataset_id} {outcome.error}")
        landed.append(dataset_id)
    return landed


def ensure_everyone(
    session_factory: sessionmaker[Session], data_root: Path, scenarios: Any = SCENARIOS
) -> list[str]:

    joined: list[str] = []
    for scenario in scenarios:
        space_id = _space_id(scenario)
        with session_factory() as session:
            session.info["tenant_id"] = TENANT
            space = session.get(Space, space_id)
            if space is None or not access.is_ready(session, scenario.key, space_id):
                continue
            pending = access.everyone_pending(session, scenario.key, space_id)
            if not pending:
                continue
            dataset_id = f"demo_{scenario.key}_permissions"
            if not any(item.spec.id == dataset_id for item in scenario.datasets):
                for user in pending:
                    access.open_to(session, scenario.key, space, user, OWNER)
                    joined.append(f"{scenario.key}:{user.code}")
                session.commit()
                continue
            policy = session.get(RowPolicy, f"rp_demo_{scenario.key}")
            ready = _current(session, dataset_id)
            if policy is None or ready is None:
                continue
            spec = repository.get_dataset(session, dataset_id)
            user_column, value_column = policy.user_column, policy.value_column
            version_id = ready.version_id
            codes = {user.code for user in pending}
        path = VersionLayout(data_root, dataset_id, version_id).table_path(spec.table)
        rows = pq.read_table(path, columns=[c.column for c in spec.columns]).to_pylist()
        granted = {row_policy.normalize(row.get(user_column)) for row in rows}
        missing = sorted(code for code in codes if row_policy.normalize(code) not in granted)
        if missing:
            key = spec.primary_key[0]
            grants = [
                {key: f"{scenario.key}_all_{code}", user_column: code, value_column: ALL_VALUES}
                for code in missing
            ]
            outcome = sync.land_rows(
                spec=spec,
                rows=[*rows, *grants],
                session_factory=session_factory,
                data_root=data_root,
                trigger="manual",
            )
            if outcome.status != "success":
                raise RuntimeError(f"给演示权限表补授权失败：{dataset_id} {outcome.error}")
        with session_factory() as session:
            session.info["tenant_id"] = TENANT
            space = session.get(Space, space_id)
            assert space is not None
            for user in access.everyone_pending(session, scenario.key, space_id):
                if user.code in codes:
                    access.open_to(session, scenario.key, space, user, OWNER)
                    joined.append(f"{scenario.key}:{user.code}")
            session.commit()
    return joined


def _row_policy(session: Session, key: str, space_id: str, owner: Principal) -> str:

    policy_id = f"rp_demo_{key}"
    existing = session.get(RowPolicy, policy_id)
    if existing is not None:
        if existing.tenant_id != owner.tenant_id or existing.space_id != space_id:
            raise RuntimeError(f"演示行权限标识属于其他空间：{policy_id}")
        return "ok（已有规则保留）"
    if _row_policy_initialized(session, key):
        return "等待：已初始化的行权限规则被删除，请由管理员处理"
    dataset_id = f"demo_{key}_permissions"
    asset = session.get(TableAsset, dataset_id)
    if asset is None or asset.tenant_id != owner.tenant_id or asset.space_id != space_id:
        raise RuntimeError(f"演示权限表不存在或归属不匹配：{dataset_id}")
    session.add(
        RowPolicy(
            id=policy_id,
            tenant_id=owner.tenant_id,
            space_id=space_id,
            name=f"演示 · 按{permissions.SCOPES[key][0]}授权",
            dataset_id=dataset_id,
            user_column="user_code",
            user_match="code",
            value_column="scope_value",
            created_by=owner.actor_id,
            updated_by=owner.actor_id,
        )
    )
    audit.record(
        session,
        actor=owner,
        action="demo.row_policy.create",
        resource=policy_id,
        detail={"scene": key, "dataset_id": dataset_id},
    )
    session.flush()
    return "ok（新增真实行权限规则）"


def _valid_publication(session: Session, source: str, version: str, table: str) -> bool:
    publication = session.get(CubeSnapshotPublication, (source, version))
    if publication is None or not publication.tables:
        return False
    try:
        snapshot_sql(source, version, table, publication.tables)
    except AppError:
        return False
    return True


def _replicas(
    session_factory: sessionmaker[Session], settings: Settings, scenario: DemoScenario
) -> str | None:
    if not settings.cube_snapshot_database_url:
        return "等待：查询副本数据库尚未配置"
    with session_factory() as session:
        for item in scenario.datasets:
            version = _current(session, item.spec.id)
            asset = session.get(TableAsset, item.spec.id)
            if (
                version is None
                or asset is None
                or not _valid_publication(
                    session, item.spec.id, version.version_id, asset.table_name
                )
            ):
                return f"等待：{item.spec.id} 的查询副本还没发布（后台每 5 秒一轮）"
    return None


def _deployer(session: Session) -> Principal | None:

    user = session.scalar(
        select(AppUser)
        .where(AppUser.tenant_id == TENANT, AppUser.role == "admin", AppUser.enabled.is_(True))
        .order_by(AppUser.id)
        .limit(1)
    )
    if user is not None:
        return access._principal(user)
    if get_settings().dev_skip_auth:
        return Principal(
            actor_type="user", actor_id=access.DEVELOPMENT_USER, role="admin", tenant_id=TENANT
        )
    return None


def _seeded_head(session: Session, repo: CodeRepo) -> str | None:

    row = session.scalar(
        select(AuditLog)
        .where(AuditLog.action == "code.commit.system", AuditLog.resource == repo.id)
        .order_by(AuditLog.occurred_at.desc(), AuditLog.id.desc())
        .limit(1)
    )
    after = (row.detail or {}).get("after") if row is not None else None
    return after if isinstance(after, str) else None


_MARKERS: dict[tuple[str, str], demo_code.Marker | None] = {}

_BROKEN = demo_code.Marker(scenario="", version=0, baseline=None)


def _marker_at(repo: CodeRepo, commit: str | None) -> demo_code.Marker | None:
    if not commit:
        return None
    key = (repo.id, commit)
    if key not in _MARKERS:
        if len(_MARKERS) > 1000:
            _MARKERS.clear()
        store = code_service._store(repo)
        blob = engine.files_at(store, commit).get(demo_code.MARKER)
        try:
            marker = demo_code.marker_of(engine.get_blob(store, blob).decode()) if blob else None
        except (yaml.YAMLError, AttributeError, TypeError, ValueError):
            marker = _BROKEN
        _MARKERS[key] = marker
    return _MARKERS[key]


def _baseline(repo: CodeRepo, commit: str, marker: demo_code.Marker) -> date:
    if marker.baseline is not None:
        return marker.baseline
    info = engine.read_commit(code_service._store(repo), commit)
    return datetime.fromtimestamp(info.time).date()


_EXPECTED: dict[tuple[Any, ...], str] = {}


def _fresh(repo: CodeRepo, commit: str, marker: demo_code.Marker) -> bool:

    scenario = next((s for s in SCENARIOS if s.key == marker.scenario), None)
    if scenario is None or marker.version < demo_code.VERSION or marker.digest is None:
        return False
    baseline = _baseline(repo, commit, marker)
    key = (id(demo_code.files), demo_code.VERSION, scenario.key, baseline, repo.space_id)
    if key not in _EXPECTED:
        _EXPECTED[key] = demo_code.digest(demo_code.files(scenario, baseline, repo.space_id))
    return marker.digest == _EXPECTED[key]


def version_state(session: Session, repo: CodeRepo) -> str:

    head = code_service._ref(session, repo, code_service.MAIN).commit_sha
    marker = _marker_at(repo, head)
    if marker is None:
        return "edited" if _seeded_head(session, repo) else "missing"
    if _fresh(repo, head, marker):
        return "current"
    return "outdated" if _seeded_head(session, repo) == head else "edited"


def baseline_of(session: Session, repo: CodeRepo) -> date:

    head = code_service._ref(session, repo, code_service.MAIN).commit_sha
    marker = _marker_at(repo, head)
    if marker is None:
        info = engine.read_commit(code_service._store(repo), head)
        return datetime.fromtimestamp(info.time).date()
    return _baseline(repo, head, marker)


def code_done(session: Session, repo: CodeRepo, env: CodeEnvironment) -> bool:

    if not env.deployed_commit:
        return False
    state = version_state(session, repo)
    if state == "edited":
        return True
    if state != "current":
        return False
    deployed = _marker_at(repo, env.deployed_commit)
    return deployed is None or _fresh(repo, env.deployed_commit, deployed)


def space_code_done(session: Session, space_id: str) -> bool:

    repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == space_id))
    env = deploy.production_environment(session, repo) if repo is not None else None
    return repo is not None and env is not None and code_done(session, repo, env)


def upgrade_note(session: Session, space_id: str) -> str | None:
    repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == space_id))
    if repo is None or version_state(session, repo) != "edited":
        return None
    space = session.get(Space, space_id)
    head = code_service._ref(session, repo, code_service.MAIN).commit_sha
    marker = _marker_at(repo, head)
    version = marker.version if marker is not None else 1
    name = space.name if space is not None else space_id
    return f"{name}：演示内容被人改过，没有自动升级（停在第 {version} 版）"


def upgrade_notes(session: Session) -> list[str]:
    notes = (upgrade_note(session, _space_id(scenario)) for scenario in SCENARIOS)
    return [note for note in notes if note]


_SEEDED = ("报表/", "数据/", "模型/")


def _code(
    session_factory: sessionmaker[Session],
    space_id: str,
    today: date,
    scenario: DemoScenario,
    owner: Principal,
) -> str | None:

    with session_factory() as session:
        _bind(session, owner)
        _space, repo, _level = code_service._access(session, owner, space_id, "admin", write=True)
        env = deploy.ensure_environment(session, repo)
        if code_done(session, repo, env):
            session.commit()
            return None
        latest = session.scalar(
            select(CodeDeployment)
            .where(CodeDeployment.environment_id == env.id)
            .order_by(CodeDeployment.created_at.desc())
            .limit(1)
        )
        if latest is not None and latest.status in deploy.ACTIVE:
            session.commit()
            return f"等待：部署进行中（{latest.phase}）"
        if (
            latest is not None
            and latest.status == "failed"
            and latest.finished_at is not None
            and datetime.now(timezone.utc) - latest.finished_at < timedelta(minutes=5)
        ):
            session.commit()
            return f"等待：部署失败（{latest.error[:160]}），稍后重试"
        _retire_legacy_reports(session, space_id, owner)
        deployer = _deployer(session)
        if deployer is None:
            session.commit()
            return "等待：没有启用的平台管理员账号，部署（要构建数据集）需要管理员发起"
        state = version_state(session, repo)
        main = code_service._ref(session, repo, code_service.MAIN).commit_sha
        if state == "missing":
            main = code_service.commit_to_main(
                session,
                repo,
                demo_code.stamped(demo_code.files(scenario, today, space_id)),
                owner,
                f"初始化演示数据：{scenario.name}",
            )
        elif state == "outdated":
            files = demo_code.stamped(
                demo_code.files(scenario, baseline_of(session, repo), space_id)
            )
            current = engine.files_at(code_service._store(repo), main)
            stale = [
                path
                for path in current
                if path not in files and (path.startswith(_SEEDED) or path == "README.md")
            ]
            main = code_service.commit_to_main(
                session,
                repo,
                files,
                owner,
                f"同步演示数据：{scenario.name}（第 {demo_code.VERSION} 版）",
                remove=stale,
            )

        env.row_policies = {
            **{m.id: m.row_policy.model_dump(mode="json") for m in scenario.models if m.row_policy},
            **env.row_policies,
        }
        row = deploy._enqueue(session, env, main, "deploy", deployer.actor_id)

        row.state = {
            "requester": collection_execution.identity_proof(deployer),
            "trigger": "demo",
        }
        session.commit()
        return "等待：已排部署"


def _retire_legacy_reports(session: Session, space_id: str, owner: Principal) -> None:

    now = datetime.now(timezone.utc)
    for entry in session.scalars(
        select(LibraryEntry).where(
            LibraryEntry.space_id == space_id,
            LibraryEntry.kind.in_(report_library.CODE_KINDS),
            LibraryEntry.code_managed.is_(False),
            LibraryEntry.created_by == owner.actor_id,
            LibraryEntry.deleted_at.is_(None),
        )
    ):
        entry.deleted_at, entry.trash_root_id = now, entry.id
        version_references.release(session, kind="report", owner_id=entry.id)


@contextmanager
def _scope(factory: Any) -> Iterator[Session]:
    if isinstance(factory, sessionmaker):
        with factory() as session:
            session.info["tenant_id"] = TENANT
            yield session
    else:
        yield factory()


def is_done(session_factory: Any) -> bool:
    with _scope(session_factory) as session:
        for scenario in SCENARIOS:
            space_id = _space_id(scenario)
            space = session.get(Space, space_id)
            if space is None or space.tenant_id != TENANT or space.kind != "team" or space.archived:
                return False
            if not access.is_ready(session, scenario.key, space_id):
                return False
            if any(
                item.spec.id == f"demo_{scenario.key}_permissions" for item in scenario.datasets
            ):
                policy = session.get(RowPolicy, f"rp_demo_{scenario.key}")
                if policy is None or policy.tenant_id != TENANT or policy.space_id != space_id:
                    return False
            for item in scenario.datasets:
                asset = session.get(TableAsset, item.spec.id)
                version = _current(session, item.spec.id)
                if (
                    asset is None
                    or asset.tenant_id != TENANT
                    or asset.space_id != space_id
                    or version is None
                    or not _valid_publication(
                        session, item.spec.id, version.version_id, asset.table_name
                    )
                ):
                    return False
            if not space_code_done(session, space_id):
                return False
        return True


def run_once(
    settings: Settings, session_factory: sessionmaker[Session], *, today: date | None = None
) -> Status:
    today = today or date.today()
    status = Status()
    for scenario in SCENARIOS:
        prefix = scenario.name
        try:
            with session_factory() as session:
                owner = access.ensure_accounts(session, scenario.key)
                session.commit()
            space_id = _space(session_factory, scenario, owner)
            with session_factory() as session:
                access.ensure_permissions(session, scenario.key, space_id)
                session.commit()
            status.steps[f"{prefix}/空间与成员"] = "ok"
            status.steps[f"{prefix}/数据集"] = _datasets(
                session_factory, Path(settings.data_root), today, space_id, scenario, owner
            )
            if any(
                item.spec.id == f"demo_{scenario.key}_permissions" for item in scenario.datasets
            ):
                with session_factory() as session:
                    _bind(session, owner)
                    policy_status = _row_policy(session, scenario.key, space_id, owner)
                    session.commit()
                status.steps[f"{prefix}/行权限"] = policy_status
                if policy_status.startswith("等待"):
                    continue
            waiting = _replicas(session_factory, settings, scenario)
            status.steps[f"{prefix}/副本"] = waiting or "ok"
            if waiting:
                continue

            waiting = _code(session_factory, space_id, today, scenario, owner)
            status.steps[f"{prefix}/代码与部署"] = waiting or "ok"
            if waiting:
                continue
            with session_factory() as session:
                access.ensure_permissions(session, scenario.key, space_id)
                session.commit()
        except (AppError, RuntimeError, ValueError) as exc:
            status.steps[f"{prefix}/错误"] = str(exc)[:300]
            logger.error("demo_seed_failed", scenario=scenario.key, error=str(exc))
    status.done = is_done(session_factory)
    return status
