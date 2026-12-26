#!/usr/bin/env python3
"""为已有演示团队空间补充权限示例；默认只预览，只新增、不覆盖现有记录。

    cd backend
    .venv/bin/python scripts/seed_demo_permissions.py
    .venv/bin/python scripts/seed_demo_permissions.py --apply --manifest /safe/path/seed.json

只写控制平面。模拟人员已停用、没有口令或身份；工作流没有调度且未发布。
新增的演示管理员角色只绑定开发身份 dev，只属于选中的演示团队空间。
撤销默认也只预览：--rollback seed.json；加 --apply 才会执行。被修改的示例或
新增依赖会阻止整笔撤销，避免误删后续用户操作；完整数据库备份由执行者另行保留。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from contracts.authorization import CAPABILITIES, RESOURCE_ACTIONS, RESOURCE_MODULES
from contracts.flow import FlowSpec
from contracts.report_library import ReportDocument
from core.settings import get_settings
from db.authorization_models import (
    ResourceGrant,
    ResourcePolicy,
    SpaceGroup,
    SpaceGroupMember,
    SpaceGroupRole,
    SpaceMemberRole,
    SpaceRole,
)
from db.models import (
    AppUser,
    DatasetCollection,
    DataVersion,
    SemanticModel,
    TableAsset,
    UserIdentity,
    UserToken,
    Workflow,
    WorkflowRun,
    WorkflowVersion,
)
from db.report_models import LibraryEntry, ReportRevision, ReportShareGrant
from db.session import get_session_factory
from db.space_models import Space, SpaceMember, SpacePerson
from modules.demo.seeder import OWNER, SPACE_NAME, TENANT

VERSION = "shuzi/demo-permissions/v1"
SOURCE_ASSET_ID = "demo_asset"
REMARK = "权限演示模拟人员；账号已停用，不设口令、不绑定登录身份。"
TABLES: dict[str, Any] = {
    model.__tablename__: model
    for model in (
        AppUser,
        SpacePerson,
        SpaceMember,
        SpaceRole,
        SpaceGroup,
        SpaceMemberRole,
        SpaceGroupMember,
        SpaceGroupRole,
        LibraryEntry,
        TableAsset,
        Workflow,
        WorkflowVersion,
        ResourcePolicy,
        ResourceGrant,
    )
}


def seed_id(kind: str, name: str) -> str:
    return str(uuid5(NAMESPACE_URL, f"{VERSION}/{kind}/{name}"))


@dataclass(frozen=True)
class SeedRow:
    table: str
    key: tuple[str | int, ...]
    values: dict[str, Any]


def _row(table: str, **values: Any) -> SeedRow:
    return SeedRow(
        table, tuple(values[c.name] for c in TABLES[table].__table__.primary_key), values
    )


def _capabilities(actions: set[str]) -> list[str]:
    kinds = ("folder", "table", "collection", "model", "report", "workflow")
    return sorted(
        f"{RESOURCE_MODULES[kind]}.{action}"
        for kind in kinds
        for action in RESOURCE_ACTIONS[kind]
        if action in actions
    )


def build_plan(sid: str, *, administrator: str = "dev") -> list[SeedRow]:

    plan: list[SeedRow] = []

    def add(table: str, **values: Any) -> None:
        plan.append(_row(table, **values))

    names = {
        "reader": "演示 · 林悦",
        "exporter": "演示 · 陈舟",
        "editor": "演示 · 周宁",
        "manager": "演示 · 许安",
    }
    for key, name in names.items():
        uid = seed_id("user", key)
        add(
            "app_user",
            id=uid,
            tenant_id=TENANT,
            code=f"demo_acl_{key}",
            email=None,
            email_verified=False,
            display_name=name,
            role="viewer",
            enabled=False,
            locale="zh-CN",
            remark=REMARK,
            password_hash="",
            auth_version=1,
        )
        add("workspace_person", tenant_id=TENANT, user_id=uid, display_name=name)

        add("workspace_member", space_id=sid, user_id=uid, actions=[])

    roles = {
        "admin": (
            "演示空间管理员",
            sorted(CAPABILITIES),
            "仅演示空间 dev 的显式操作能力；不会授予所有者或平台管理身份。",
        ),
        "reader": (
            "演示只读成员",
            _capabilities({"view", "use", "preview"}),
            "查看示例文件；导出单独授权。",
        ),
        "editor": (
            "演示协作编辑",
            _capabilities({"view", "use", "preview", "edit", "delete", "export"}),
            "编辑与导出仍受具体文件和目录的 ACL 限制。",
        ),
        "manager": (
            "演示目录管理员",
            _capabilities({"view", "use", "preview", "edit", "delete", "export", "manage"}),
            "可管理已授权的示例目录；不管理空间成员、角色或用户组。",
        ),
    }
    for key, (name, actions, description) in roles.items():
        add(
            "workspace_role",
            space_id=sid,
            id=seed_id("role", key),
            name=name,
            description=description,
            actions=actions,
            revision=1,
        )
    add(
        "workspace_member_role",
        space_id=sid,
        user_id=administrator,
        role_id=seed_id("role", "admin"),
    )
    groups = {
        "readers": ("演示查看者", "reader", ("reader", "exporter")),
        "editors": ("演示协作组", "editor", ("editor", "exporter")),
        "managers": ("演示目录管理组", "manager", ("manager",)),
    }
    for key, (name, role, members) in groups.items():
        gid = seed_id("group", key)
        add(
            "workspace_group",
            space_id=sid,
            id=gid,
            name=name,
            description="仅权限演示的模拟人员，账号无法登录。",
            revision=1,
        )
        add("workspace_group_role", space_id=sid, group_id=gid, role_id=seed_id("role", role))
        for person in members:
            add(
                "workspace_group_member",
                space_id=sid,
                group_id=gid,
                user_id=seed_id("user", person),
            )

    root, shared, restricted = [seed_id("folder", key) for key in ("root", "shared", "restricted")]
    for fid, name, parent in (
        (root, "权限演示", None),
        (shared, "团队协作", root),
        (restricted, "独立授权", shared),
    ):
        add(
            "workspace_file",
            id=fid,
            space_id=sid,
            source_file_id=None,
            parent_id=parent,
            name=name,
            kind="folder",
            revision=1,
            latest_version=0,
            published_version=None,
            document=None,
            created_by=OWNER.actor_id,
            updated_by=OWNER.actor_id,
        )
    document = ReportDocument(
        kind="perspective",
        binding={"kind": "dataset", "dataset_id": SOURCE_ASSET_ID},
        config={"plugin": "Datagrid"},
    )
    report = seed_id("report", "assets")
    add(
        "workspace_file",
        id=report,
        space_id=sid,
        source_file_id=None,
        parent_id=shared,
        name="示例资产明细",
        kind="perspective",
        revision=1,
        latest_version=0,
        published_version=None,
        document=document.model_dump(mode="json"),
        created_by=OWNER.actor_id,
        updated_by=OWNER.actor_id,
    )
    table = seed_id("table", "metadata")
    add(
        "table_asset",
        id=table,
        tenant_id=TENANT,
        folder_id=shared,
        name="权限示例表（无业务数据）",
        description="仅演示目录与权限；没有数据快照，不会读取或写入业务数据。",
        table_name="demo_acl_metadata",
        primary_key=["id"],
        columns=[{"column": "id", "type": "string", "nullable": False, "label": "编号"}],
        retention={},
        enabled=False,
        owner_id=OWNER.actor_id,
        space_id=sid,
        origin="shared",
        owner_dataset_id=None,
        created_by=OWNER.actor_id,
        updated_by=OWNER.actor_id,
        revision=1,
        tags=["权限演示"],
        localizations={},
    )
    workflow = seed_id("workflow", "draft")
    add(
        "workflow",
        id=workflow,
        tenant_id=TENANT,
        space_id=sid,
        folder_id=restricted,
        name="权限演示流程（未发布）",
        description="仅演示权限结构；禁用、无调度，不访问网络和业务数据。",
        enabled=False,
        schedule=None,
        error_handlers=[],
        published_version=None,
        lane="",
        timeout_seconds=0,
    )
    graph = FlowSpec(
        nodes=[
            {
                "id": "start",
                "kind": "start",
                "label": "开始",
                "version": "1",
                "position": {"x": 100, "y": 100},
            },
            {
                "id": "end",
                "kind": "end",
                "label": "结束",
                "version": "1",
                "position": {"x": 450, "y": 100},
            },
        ],
        edges=[{"source": "start", "target": "end"}],
    )
    add(
        "workflow_version",
        id=seed_id("workflow_version", "draft"),
        workflow_id=workflow,
        version=0,
        graph=graph.model_dump(mode="json"),
        note="权限演示草稿，不调度、不发布。",
        actor_id=OWNER.actor_id,
    )

    for fid, inherit in ((root, True), (shared, True), (restricted, False)):
        add(
            "workspace_resource_policy",
            space_id=sid,
            kind="folder",
            resource_id=fid,
            inherit=inherit,
            revision=1,
        )
    add(
        "workspace_resource_policy",
        space_id=sid,
        kind="report",
        resource_id=report,
        inherit=True,
        revision=1,
    )

    def grant(
        kind: str,
        rid: str,
        subject_type: str,
        subject: str,
        actions: list[str],
        *,
        effect: str = "allow",
        scope: str = "self_and_descendants",
    ) -> None:
        add(
            "workspace_resource_grant",
            space_id=sid,
            kind=kind,
            resource_id=rid,
            subject_type=subject_type,
            subject_id=subject,
            effect=effect,
            apply_to=scope,
            actions=actions,
        )

    grant("folder", root, "group", seed_id("group", "readers"), ["view", "use", "preview"])
    grant(
        "folder",
        root,
        "group",
        seed_id("group", "editors"),
        ["view", "use", "preview", "edit", "delete", "export"],
    )
    grant(
        "folder",
        root,
        "group",
        seed_id("group", "managers"),
        ["view", "use", "preview", "edit", "delete", "export", "manage"],
    )
    grant("folder", shared, "user", seed_id("user", "editor"), ["delete"], effect="deny")
    grant(
        "folder",
        restricted,
        "user",
        seed_id("user", "manager"),
        ["view", "edit", "delete", "export", "manage"],
    )
    grant(
        "folder",
        restricted,
        "user",
        administrator,
        [
            "view",
            "use",
            "preview",
            "edit",
            "delete",
            "export",
            "manage",
            "copy",
            "publish",
            "share",
            "run",
            "schedule",
        ],
    )
    grant(
        "report",
        report,
        "user",
        seed_id("user", "exporter"),
        ["export"],
        effect="deny",
        scope="self",
    )
    return plan


def _record(session: Session, row: SeedRow) -> Any:
    return session.get(TABLES[row.table], row.key)


def _validate_existing(row: SeedRow, record: Any) -> None:
    for column in ("tenant_id", "space_id", "workflow_id"):
        if column in row.values and getattr(record, column) != row.values[column]:
            raise ValueError(f"标识冲突：{row.table}/{row.key} 的 {column} 不属于此次演示")
    if row.table == "app_user" and (
        record.code != row.values["code"]
        or record.enabled
        or record.password_hash
        or record.remark != REMARK
    ):
        raise ValueError(f"模拟人员标识已被其他用途占用：{row.key}")


def preflight(
    session: Session, sid: str, plan: list[SeedRow], *, administrator: str = "dev"
) -> list[SeedRow]:
    space = session.get(Space, sid)
    if space is None or (
        space.tenant_id,
        space.name,
        space.kind,
        space.owner_id,
        space.archived,
    ) != (TENANT, SPACE_NAME, "team", OWNER.actor_id, False):
        raise ValueError("目标必须是未归档的 default/demo 演示团队空间")
    if session.get(SpaceMember, (sid, administrator)) is None:
        raise ValueError("演示管理员必须已经是该演示空间成员，脚本不会自动添加真实成员")
    asset = session.get(TableAsset, SOURCE_ASSET_ID)
    if asset is None or asset.tenant_id != TENANT or asset.space_id != sid or asset.deleted_at:
        raise ValueError("演示资产表缺失或不属于目标空间；先完成原有演示数据播种")
    missing: list[SeedRow] = []
    for row in plan:
        current = _record(session, row)
        if current is None:
            missing.append(row)
        else:
            _validate_existing(row, current)
    user_ids = [row.values["id"] for row in plan if row.table == "app_user"]
    if session.scalar(
        select(UserIdentity.id).where(UserIdentity.user_id.in_(user_ids)).limit(1)
    ) or session.scalar(select(UserToken.id).where(UserToken.user_id.in_(user_ids)).limit(1)):
        raise ValueError("模拟人员已有身份或令牌，拒绝继续播种")
    for row in missing:
        model = TABLES[row.table]

        conditions = (
            [model.tenant_id == TENANT, model.code == row.values["code"]]
            if row.table == "app_user"
            else [model.space_id == sid, model.name == row.values["name"]]
            if row.table in {"workspace_role", "workspace_group"}
            else [
                model.space_id == sid,
                model.parent_id == row.values["parent_id"],
                model.name == row.values["name"],
                model.deleted_at.is_(None),
            ]
            if row.table == "workspace_file"
            else []
        )
        if (
            conditions
            and session.scalar(select(model).where(and_(*conditions)).limit(1)) is not None
        ):
            name = row.values.get("name", row.values.get("code"))
            raise ValueError(f"名称已被现有对象占用：{row.table}/{name}")
    return missing


def _snapshot(record: Any) -> dict[str, Any]:
    return {column.name: getattr(record, column.name) for column in record.__table__.columns}


def fingerprint(snapshot: dict[str, Any]) -> str:
    return hashlib.sha256(
        json.dumps(snapshot, ensure_ascii=False, sort_keys=True, default=str).encode()
    ).hexdigest()


def apply_plan(
    session: Session, sid: str, plan: list[SeedRow], *, administrator: str = "dev"
) -> dict[str, Any]:

    missing = preflight(session, sid, plan, administrator=administrator)
    created = []
    session.info.update(tenant_id=TENANT, actor_id=OWNER.actor_id)
    for row in missing:
        record = TABLES[row.table](**row.values)
        session.add(record)
        session.flush()
        created.append(
            {
                "table": row.table,
                "key": list(row.key),
                "fingerprint": fingerprint(_snapshot(record)),
            }
        )
    return {
        "version": VERSION,
        "space_id": sid,
        "tenant_id": TENANT,
        "administrator": administrator,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "created": created,
    }


def _rollback_rows(session: Session, manifest: dict[str, Any]) -> list[Any]:
    if manifest.get("version") != VERSION or manifest.get("tenant_id") != TENANT:
        raise ValueError("不是本脚本的撤销清单")
    sid = manifest["space_id"]
    space = session.get(Space, sid)
    if space is None or space.tenant_id != TENANT or space.owner_id != OWNER.actor_id:
        raise ValueError("演示空间归属已变化，拒绝撤销")
    records = []
    listed: dict[str, set[tuple[Any, ...]]] = {}
    own_keys = {
        (row.table, row.key) for row in build_plan(sid, administrator=manifest["administrator"])
    }
    for entry in manifest["created"]:
        model = TABLES.get(entry["table"])
        if model is None or (entry["table"], tuple(entry["key"])) not in own_keys:
            raise ValueError("撤销清单包含不受支持的表")
        listed.setdefault(entry["table"], set()).add(tuple(entry["key"]))
        record = session.get(model, tuple(entry["key"]))
        if record is None:
            continue
        if fingerprint(_snapshot(record)) != entry["fingerprint"]:
            raise ValueError(f"示例已被修改，拒绝整笔撤销：{entry['table']}/{entry['key']}")
        records.append(record)

    file_ids = [record.id for record in records if isinstance(record, LibraryEntry)]
    role_ids = [record.id for record in records if isinstance(record, SpaceRole)]
    group_ids = [record.id for record in records if isinstance(record, SpaceGroup)]
    user_ids = [record.id for record in records if isinstance(record, AppUser)]
    workflow_ids = [record.id for record in records if isinstance(record, Workflow)]
    table_ids = [record.id for record in records if isinstance(record, TableAsset)]
    checks = (
        (LibraryEntry, LibraryEntry.parent_id.in_(file_ids)),
        (TableAsset, TableAsset.folder_id.in_(file_ids)),
        (Workflow, Workflow.folder_id.in_(file_ids)),
        (WorkflowVersion, WorkflowVersion.workflow_id.in_(workflow_ids)),
        (SpaceMemberRole, SpaceMemberRole.role_id.in_(role_ids)),
        (SpaceMemberRole, SpaceMemberRole.user_id.in_(user_ids)),
        (SpaceGroupRole, SpaceGroupRole.role_id.in_(role_ids)),
        (SpaceGroupRole, SpaceGroupRole.group_id.in_(group_ids)),
        (SpaceGroupMember, SpaceGroupMember.group_id.in_(group_ids)),
        (SpaceGroupMember, SpaceGroupMember.user_id.in_(user_ids)),
        (SpaceMember, SpaceMember.user_id.in_(user_ids)),
        (SpacePerson, SpacePerson.user_id.in_(user_ids)),
        (UserIdentity, UserIdentity.user_id.in_(user_ids)),
        (UserToken, UserToken.user_id.in_(user_ids)),
        (ReportRevision, ReportRevision.file_id.in_(file_ids)),
        (ReportShareGrant, ReportShareGrant.file_id.in_(file_ids)),
        (DataVersion, DataVersion.source_id.in_(table_ids)),
        (WorkflowRun, WorkflowRun.workflow_id.in_(workflow_ids)),
        (ResourcePolicy, ResourcePolicy.resource_id.in_([*file_ids, *table_ids, *workflow_ids])),
        (
            ResourceGrant,
            or_(
                and_(ResourceGrant.subject_type == "user", ResourceGrant.subject_id.in_(user_ids)),
                and_(
                    ResourceGrant.subject_type == "group", ResourceGrant.subject_id.in_(group_ids)
                ),
            ),
        ),
    )
    for model, condition in checks:
        for dependency in session.scalars(select(model).where(condition)):
            key = tuple(getattr(dependency, column.name) for column in model.__table__.primary_key)
            if key not in listed.get(model.__tablename__, set()):
                raise ValueError(f"示例已有新依赖，拒绝整笔撤销：{model.__tablename__}/{key}")

    protected_ids = {*file_ids, *table_ids, *workflow_ids}
    if protected_ids:
        for model, column in (
            (SemanticModel, SemanticModel.draft),
            (DatasetCollection, DatasetCollection.draft),
            (LibraryEntry, LibraryEntry.document),
        ):
            for dependency in session.scalars(select(model).where(column.is_not(None))):
                key = tuple(getattr(dependency, c.name) for c in model.__table__.primary_key)
                if key in listed.get(model.__tablename__, set()):
                    continue
                document = json.dumps(getattr(dependency, column.key), ensure_ascii=False)
                if any(identifier in document for identifier in protected_ids):
                    raise ValueError(
                        f"示例已有新 JSON 引用，拒绝整笔撤销：{model.__tablename__}/{key}"
                    )
    return records


def rollback_plan(session: Session, manifest: dict[str, Any], *, apply: bool = False) -> int:
    records = _rollback_rows(session, manifest)
    if apply:
        for record in reversed(records):
            session.delete(record)
            session.flush()
    return len(records)


def _write_manifest(path: Path, manifest: dict[str, Any]) -> None:
    temporary = path.with_name(f"{path.name}.pending")
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temporary, path)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--space-id", default="")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--rollback", type=Path)
    args = parser.parse_args()
    settings = get_settings()
    if not settings.dev_skip_auth and not settings.demo_allow_with_auth:
        parser.error("只允许 DEV_SKIP_AUTH 或明确 DEMO_ALLOW_WITH_AUTH 的演示环境")
    try:
        with get_session_factory()() as session:
            if args.rollback:
                manifest = json.loads(args.rollback.read_text(encoding="utf-8"))
                count = rollback_plan(session, manifest, apply=args.apply)
                if args.apply:
                    session.commit()
                print(
                    json.dumps(
                        {"operation": "rollback", "apply": args.apply, "rows": count},
                        ensure_ascii=False,
                    )
                )
                return 0
            sid = args.space_id or session.scalar(
                select(Space.id).where(
                    Space.tenant_id == TENANT,
                    Space.name == SPACE_NAME,
                    Space.owner_id == OWNER.actor_id,
                    Space.kind == "team",
                    Space.archived.is_(False),
                )
            )
            if not sid:
                raise ValueError("找不到已有演示团队空间，脚本不会新建空间")
            plan = build_plan(sid)
            missing = preflight(session, sid, plan)
            print(
                json.dumps(
                    {
                        "operation": "seed",
                        "apply": args.apply,
                        "space_id": sid,
                        "new_rows": dict(Counter(row.table for row in missing)),
                        "existing_rows_preserved": len(plan) - len(missing),
                        "new_people": [
                            {
                                "id": row.values["id"],
                                "name": row.values["display_name"],
                                "enabled": False,
                            }
                            for row in missing
                            if row.table == "app_user"
                        ],
                        "administrator_binding": {
                            "user_id": "dev",
                            "role_id": seed_id("role", "admin"),
                            "space_id": sid,
                        },
                        "existing_member_actions_or_resource_acl_modified": False,
                        "data_plane_writes": False,
                    },
                    ensure_ascii=False,
                    indent=2,
                )
            )
            if args.apply:
                if args.manifest is None or args.manifest.exists():
                    raise ValueError("执行需要 --manifest 指向尚不存在的清单文件")
                args.manifest.parent.mkdir(parents=True, exist_ok=True)
                manifest = apply_plan(session, sid, plan)
                _write_manifest(args.manifest, {**manifest, "state": "prepared"})
                session.commit()
                try:
                    _write_manifest(args.manifest, {**manifest, "state": "applied"})
                except OSError as exc:
                    print(
                        f"数据已提交，但清单状态更新失败：{exc}；"
                        "保留 prepared 清单用于核对或撤销。",
                        file=sys.stderr,
                    )
                    return 1
                print(f"已提交 {len(manifest['created'])} 条新增记录；撤销清单：{args.manifest}")
        return 0
    except (ValueError, OSError) as exc:
        print(f"拒绝执行：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
