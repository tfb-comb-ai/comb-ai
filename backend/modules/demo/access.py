from __future__ import annotations

import fcntl
import json
import os
import stat
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from contracts.authorization import (
    CAPABILITIES,
    FOLDER_DESCENDANT_ACTIONS,
    FOLDER_RESOURCE_KINDS,
    RESOURCE_ACTIONS,
    RESOURCE_MODULES,
)
from contracts.code import CODE_CAPABILITIES
from contracts.user import UserCreate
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
from db.models import AppUser, AuditLog
from db.report_models import LibraryEntry
from db.space_models import Space, SpaceMember, SpacePerson
from modules.governance import audit, spaces, users
from modules.governance.tokens import Principal

VERSION = "shuzi.demo.access/v1"
TENANT = "default"
SCENE_NAMES = {
    "sales": "商品销售",
    "valuation": "资产估值",
    "finance": "财务报表",
    "leasing": "园区租赁运营",
    "budget": "全面预算管理",
    "fund": "基金与资产管理",
    "develop": "开发建设",
    "esg": "ESG 与能源",
    "service": "物业服务工单",
    "investor": "投资人视角",
}
ACCOUNT_ROLES = {"owner": "空间管理员", "editor": "协作编辑", "reader": "只读成员"}
DEFAULT_PASSWORD = "12345678"

CODE_ACTIONS = {
    "owner": sorted(CODE_CAPABILITIES),
    "editor": ["code.edit"],
    "reader": ["code.view"],
}


def _repository_root(module_path: Path) -> Path:

    backend_root = module_path.parents[2]
    return backend_root.parent if backend_root.name == "backend" else backend_root


REPOSITORY = _repository_root(Path(__file__).resolve())
DEVELOPMENT_USER = "dev"


def _scene(key: str) -> str:
    if key not in SCENE_NAMES:
        raise ValueError("未知的演示场景")
    return SCENE_NAMES[key]


def _id(key: str, kind: str, name: str) -> str:
    return str(uuid5(NAMESPACE_URL, f"{VERSION}/{key}/{kind}/{name}"))


def _owned(session: Session, user: AppUser, key: str, role: str) -> bool:
    return bool(
        session.scalar(
            select(AuditLog.id).where(
                AuditLog.action == "demo.account.create",
                AuditLog.resource == user.id,
                AuditLog.detail["version"].astext == VERSION,
                AuditLog.detail["scene"].astext == key,
                AuditLog.detail["role"].astext == role,
            )
        )
    )


def _accounts(session: Session, key: str) -> dict[str, AppUser | None]:
    _scene(key)
    result: dict[str, AppUser | None] = {}
    for role in ACCOUNT_ROLES:
        found = list(session.scalars(select(AppUser).where(AppUser.code == f"demo_{key}_{role}")))
        if len(found) > 1 or (
            found and (found[0].tenant_id != TENANT or not _owned(session, found[0], key, role))
        ):
            raise ValueError("演示登录码已被非演示账号占用，拒绝修改现有账号")
        result[role] = found[0] if found else None
    return result


def _credential_path() -> Path:
    path = get_settings().demo_credentials_file.expanduser().absolute()
    if path.is_symlink():
        raise ValueError("演示凭据文件不能是符号链接")
    if path.resolve().is_relative_to(REPOSITORY):
        raise ValueError("演示凭据必须保存在仓库外的私有目录")
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    parent = path.parent.stat()
    if parent.st_uid != os.getuid() or stat.S_IMODE(parent.st_mode) & 0o077:
        raise ValueError("演示凭据目录必须是当前用户的私有目录（0700）")
    if path.exists():
        existing = path.lstat()
        if not stat.S_ISREG(existing.st_mode) or existing.st_uid != os.getuid():
            raise ValueError("演示凭据必须是当前用户拥有的私有普通文件")
        if stat.S_IMODE(existing.st_mode) != 0o600:
            raise ValueError("演示凭据文件权限必须为 0600")
    return path


@contextmanager
def _credentials() -> Iterator[tuple[Path, dict[str, Any]]]:
    path = _credential_path()
    descriptor = os.open(str(path) + ".lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        if path.exists():
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                raise ValueError("演示凭据文件无法读取，不覆盖原文件") from exc
            if (
                not isinstance(payload, dict)
                or payload.get("version") != VERSION
                or not isinstance(payload.get("accounts"), list)
            ):
                raise ValueError("演示凭据文件格式不受支持，不覆盖原文件")
        else:
            payload = {"version": VERSION, "accounts": []}
        yield path, payload
    finally:
        fcntl.flock(descriptor, fcntl.LOCK_UN)
        os.close(descriptor)


def _write_credentials(path: Path, payload: dict[str, Any]) -> None:
    temporary: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, prefix=".demo-credentials-", delete=False
        ) as output:
            temporary = output.name
            os.fchmod(output.fileno(), 0o600)
            json.dump(payload, output, ensure_ascii=False, indent=2)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
        temporary = None
    finally:
        if temporary is not None:
            Path(temporary).unlink(missing_ok=True)


def _principal(user: AppUser) -> Principal:
    return Principal(
        actor_type="user",
        actor_id=user.id,
        role=user.role,
        tenant_id=user.tenant_id,
        display_name=user.display_name or user.code,
        auth_version=user.auth_version,
    )


def ensure_accounts(session: Session, key: str) -> Principal:

    name = _scene(key)
    if not get_settings().demo_mode:
        raise ValueError("只有演示模式允许自动创建演示账号")

    lock_id = uuid5(NAMESPACE_URL, f"{VERSION}/{key}/accounts").int & ((1 << 63) - 1)
    session.execute(select(func.pg_advisory_xact_lock(lock_id)))
    records = _accounts(session, key)
    with _credentials() as (path, payload):
        changed = False
        for role, user in records.items():
            if user is not None:
                continue
            password = DEFAULT_PASSWORD
            user = users.create_user(
                session,
                TENANT,
                UserCreate(
                    code=f"demo_{key}_{role}",
                    display_name=f"{name} · {ACCOUNT_ROLES[role]}",
                    role="viewer",
                    remark=f"梳子真实演示账号：{name} / {ACCOUNT_ROLES[role]}",
                    password=password,
                ),
            )
            records[role] = user
            spaces.remember_person(session, TENANT, user.id, user.display_name or user.code)
            audit.record(
                session,
                actor=_principal(user),
                action="demo.account.create",
                resource=user.id,
                detail={"version": VERSION, "scene": key, "role": role},
            )
            payload["accounts"] = [
                r for r in payload["accounts"] if isinstance(r, dict) and r.get("code") != user.code
            ]
            payload["accounts"].append(
                {
                    "user_id": user.id,
                    "code": user.code,
                    "scene": key,
                    "scene_name": name,
                    "display_name": user.display_name,
                    "role": ACCOUNT_ROLES[role],
                    "password": password,
                }
            )
            changed = True
        if changed:
            _write_credentials(path, payload)
    session.flush()
    owner = records["owner"]
    assert owner is not None
    return _principal(owner)


def _initialized(session: Session, key: str, space: Space, phase: str) -> bool:
    return bool(
        session.scalar(
            select(AuditLog.id).where(
                AuditLog.action == f"demo.access.{phase}",
                AuditLog.resource == space.id,
                AuditLog.detail["version"].astext == VERSION,
                AuditLog.detail["scene"].astext == key,
                AuditLog.detail["owner_id"].astext == space.owner_id,
            )
        )
    )


def _mark(session: Session, key: str, space: Space, phase: str, owner: AppUser) -> None:
    audit.record(
        session,
        actor=_principal(owner),
        action=f"demo.access.{phase}",
        resource=space.id,
        detail={"version": VERSION, "scene": key, "owner_id": space.owner_id},
    )
    session.flush()


def _capabilities(actions: set[str]) -> list[str]:
    return sorted(
        {
            f"{RESOURCE_MODULES[kind]}.{action}"
            for kind in FOLDER_RESOURCE_KINDS
            for action in RESOURCE_ACTIONS[kind]
            if action in actions
        }
    )


def _initialize_members(
    session: Session, key: str, space: Space, records: dict[str, AppUser]
) -> None:
    actions = {
        "owner": sorted(CAPABILITIES),
        "editor": _capabilities({"view", "use", "preview", "edit", "delete", "export"})
        + CODE_ACTIONS["editor"],
        "reader": _capabilities({"view", "use"}) + CODE_ACTIONS["reader"],
    }
    for role, user in records.items():
        if session.get(SpaceMember, (space.id, user.id)) is None:
            session.add(SpaceMember(space_id=space.id, user_id=user.id, actions=[]))
        session.flush()
        rid, gid = _id(key, "role", role), _id(key, "group", role)

        same = session.scalar(
            select(SpaceRole.id).where(
                SpaceRole.space_id == space.id, SpaceRole.name == ACCOUNT_ROLES[role]
            )
        )
        if same is not None:
            rid = same
        else:
            session.add(
                SpaceRole(
                    space_id=space.id,
                    id=rid,
                    name=ACCOUNT_ROLES[role],
                    description="演示空间操作能力；文件范围由目录授权控制。",
                    actions=actions[role],
                )
            )
        session.add(
            SpaceGroup(
                space_id=space.id,
                id=gid,
                name=ACCOUNT_ROLES[role] + "组",
                description="真实演示账号，可分别登录核对权限。",
            )
        )
        session.flush()
        if role == "owner":
            session.add(SpaceMemberRole(space_id=space.id, user_id=user.id, role_id=rid))
        session.add(SpaceGroupRole(space_id=space.id, group_id=gid, role_id=rid))
        session.add(SpaceGroupMember(space_id=space.id, group_id=gid, user_id=user.id))
    administrators = list(
        session.scalars(
            select(AppUser).where(
                AppUser.tenant_id == TENANT, AppUser.role == "admin", AppUser.enabled.is_(True)
            )
        )
    )
    identifiers = {user.id for user in administrators} | {DEVELOPMENT_USER}
    for user in administrators:
        if session.get(SpacePerson, (TENANT, user.id)) is None:
            spaces.remember_person(session, TENANT, user.id, user.display_name or user.code)
    if session.get(SpacePerson, (TENANT, DEVELOPMENT_USER)) is None:
        spaces.remember_person(session, TENANT, DEVELOPMENT_USER, "开发模式")
    for uid in sorted(identifiers):
        if (
            uid not in {user.id for user in records.values()}
            and session.get(SpaceMember, (space.id, uid)) is None
        ):
            session.add(
                SpaceMember(space_id=space.id, user_id=uid, actions=sorted(spaces.OWNER_ACTIONS))
            )
            session.flush()
        membership = (space.id, _id(key, "group", "owner"), uid)
        if session.get(SpaceGroupMember, membership) is None:
            session.add(SpaceGroupMember(space_id=space.id, group_id=membership[1], user_id=uid))
    session.flush()


def _example_folders(session: Session, key: str, space: Space) -> dict[str, LibraryEntry]:
    result: dict[str, LibraryEntry] = {}
    for name, parent in (("权限演示", None), ("独立授权", "权限演示"), ("只读归档", "权限演示")):
        identifier = _id(key, "folder", name)
        row = session.get(LibraryEntry, identifier)
        if row is None:
            row = LibraryEntry(
                id=identifier,
                space_id=space.id,
                kind="folder",
                name=name,
                parent_id=result[parent].id if parent else None,
                created_by=space.owner_id,
                updated_by=space.owner_id,
            )
            session.add(row)
            session.flush()
        elif row.space_id != space.id:
            raise ValueError("演示目录标识不属于当前空间")
        result[name] = row
    return result


def _grant(
    session: Session,
    key: str,
    space: Space,
    folder: LibraryEntry,
    role: str,
    actions: list[str],
    *,
    effect: str = "allow",
) -> None:
    session.add(
        ResourceGrant(
            space_id=space.id,
            kind="folder",
            resource_id=folder.id,
            subject_type="group",
            subject_id=_id(key, "group", role),
            actions=actions,
            effect=effect,
            apply_to="self_and_descendants",
        )
    )


def _initialize_acl(session: Session, key: str, space: Space) -> None:
    examples = _example_folders(session, key, space)
    roots = list(
        session.scalars(
            select(LibraryEntry).where(
                LibraryEntry.space_id == space.id,
                LibraryEntry.kind == "folder",
                LibraryEntry.parent_id.is_(None),
                LibraryEntry.deleted_at.is_(None),
            )
        )
    )
    for folder in [*roots, examples["独立授权"], examples["只读归档"]]:
        if session.get(ResourcePolicy, (space.id, "folder", folder.id)) is not None:
            continue
        session.add(
            ResourcePolicy(
                space_id=space.id,
                kind="folder",
                resource_id=folder.id,
                inherit=folder.id == examples["只读归档"].id,
            )
        )
        session.flush()
        _grant(session, key, space, folder, "owner", list(FOLDER_DESCENDANT_ACTIONS))
        if folder.id == examples["独立授权"].id:
            _grant(session, key, space, folder, "editor", ["view", "edit"])
        elif folder.id == examples["只读归档"].id:
            _grant(session, key, space, folder, "editor", ["edit", "delete"], effect="deny")
        else:
            _grant(
                session,
                key,
                space,
                folder,
                "editor",
                ["view", "use", "preview", "edit", "delete", "export"],
            )
            _grant(session, key, space, folder, "reader", ["view", "use"])
            _grant(session, key, space, folder, "reader", ["delete", "export"], effect="deny")
    session.flush()


def _grant_code(session: Session, key: str, space: Space) -> None:

    for role, actions in CODE_ACTIONS.items():
        row = session.get(SpaceRole, (space.id, _id(key, "role", role)))
        if row is not None:
            row.actions = sorted({*row.actions, *actions})
    for member in session.scalars(select(SpaceMember).where(SpaceMember.space_id == space.id)):
        if "space.manage" in member.actions:
            member.actions = sorted({*member.actions, *CODE_ACTIONS["owner"]})
    session.flush()


def ensure_permissions(session: Session, key: str, space_id: str) -> None:

    found = _accounts(session, key)
    if any(user is None for user in found.values()):
        raise ValueError("演示账号尚未创建")
    records = {role: user for role, user in found.items() if user is not None}
    owner = records["owner"]
    space = session.scalar(select(Space).where(Space.id == space_id).with_for_update())
    if (
        space is None
        or space.tenant_id != TENANT
        or space.kind != "team"
        or space.owner_id != owner.id
    ):
        raise ValueError("目标空间的所有者不属于当前演示场景")
    if not _initialized(session, key, space, "members"):
        _initialize_members(session, key, space, records)
        _mark(session, key, space, "members", owner)
    if not _initialized(session, key, space, "resources") and session.scalar(
        select(LibraryEntry.id)
        .where(
            LibraryEntry.space_id == space.id,
            LibraryEntry.kind != "folder",
            LibraryEntry.deleted_at.is_(None),
        )
        .limit(1)
    ):
        _initialize_acl(session, key, space)
        _mark(session, key, space, "resources", owner)
    if _initialized(session, key, space, "members") and not _initialized(
        session, key, space, "code"
    ):
        _grant_code(session, key, space)
        _mark(session, key, space, "code", owner)


def is_ready(session: Session, key: str, space_id: str) -> bool:

    found = _accounts(session, key)
    if any(user is None for user in found.values()):
        return False
    space = session.get(Space, space_id)
    owner = found["owner"]
    if space is None or owner is None or space.owner_id != owner.id:
        return False
    return all(
        _initialized(session, key, space, phase) for phase in ("members", "resources", "code")
    ) and bool(
        session.scalar(select(SpaceRole.id).where(SpaceRole.space_id == space_id).limit(1))
        and session.scalar(select(SpaceGroup.id).where(SpaceGroup.space_id == space_id).limit(1))
    )


EVERYONE = "demo.access.everyone"


def everyone_pending(session: Session, key: str, space_id: str) -> list[AppUser]:

    done = set(
        session.scalars(
            select(AuditLog.resource).where(
                AuditLog.action == EVERYONE, AuditLog.detail["scene"].astext == key
            )
        )
    )
    members = set(
        session.scalars(select(SpaceMember.user_id).where(SpaceMember.space_id == space_id))
    )
    return [
        user
        for user in session.scalars(
            select(AppUser)
            .where(AppUser.tenant_id == TENANT, AppUser.enabled.is_(True))
            .order_by(AppUser.id)
        )
        if user.id not in members and f"{space_id}:{user.id}" not in done
    ]


def open_to(session: Session, key: str, space: Space, user: AppUser, actor: Principal) -> None:

    if session.get(SpacePerson, (TENANT, user.id)) is None:
        spaces.remember_person(session, TENANT, user.id, user.display_name or user.code)
    if session.get(SpaceMember, (space.id, user.id)) is None:
        session.add(SpaceMember(space_id=space.id, user_id=user.id, actions=[]))
        session.flush()
    group = _id(key, "group", "reader")
    if session.get(SpaceGroupMember, (space.id, group, user.id)) is None:
        session.add(SpaceGroupMember(space_id=space.id, group_id=group, user_id=user.id))
    audit.record(
        session,
        actor=actor,
        action=EVERYONE,
        resource=f"{space.id}:{user.id}",
        detail={"version": VERSION, "scene": key, "user_id": user.id},
    )
    session.flush()
