from __future__ import annotations

from fastapi import APIRouter, Query

from apps.api.deps import AdminDep, PrincipalDep, SessionDep, TenantSessionDep
from contracts.errors import ErrorCode, ForbiddenError, NotFoundError
from contracts.identity_key import UserKeyOut, UserKeySet
from contracts.user import (
    PasswordSet,
    UserCreate,
    UserIdentityOut,
    UserLookupRequest,
    UserManagerSet,
    UserPatch,
    UserPreferences,
    UserRef,
    UserSummary,
    UserTokenCreate,
    UserTokenIssued,
    UserTokenOut,
)
from modules.governance import (
    identity_keys,
    org_chart,
    people,
    spaces,
)
from modules.governance import users as service
from modules.governance.audit import record as audit_record

router = APIRouter(prefix="/users", tags=["users"])


@router.get("", response_model=list[UserSummary], summary="列出用户")
def list_users(
    session: TenantSessionDep,
    admin: AdminDep,
    q: str = Query(default="", description="按登录码、邮箱、显示名筛"),
) -> list[UserSummary]:
    return service.list_users(session, admin.tenant_id, q)


@router.post("/lookup", response_model=list[UserRef], summary="按编号认一批人（显示「谁」用）")
def lookup_users(
    body: UserLookupRequest, session: TenantSessionDep, principal: PrincipalDep
) -> list[UserRef]:
    """日志、作业、审批、版本记录里存的是编号，界面上要显示成名字（`<UserRef>`）。

    谁都能调（能看到这条记录的人就该知道是谁做的），但**不是管理员只回名字**；
    只认本租户的人，别的租户的编号一律 `unknown`。开放注册的号只认自己和同空间的人。"""
    among = people.visible_to(session, principal.actor_id)
    if among is not None:
        among |= people.co_members(session, principal.actor_id)
    return people.lookup(
        session, principal.tenant_id, body.ids, full=principal.is_admin, among=among
    )


@router.get("/me", response_model=UserSummary, summary="我自己")
def me(session: SessionDep, principal: PrincipalDep) -> UserSummary:
    """`/auth/me` 回的是令牌里的快照，这里回的是**库里的那一行**。

    设没设口令、有没有访问令牌这些东西不在令牌里，也不该在——它们会变，
    而令牌是不变的。
    """
    return service.summary(session, _self(session, principal))


@router.post("", response_model=UserSummary, status_code=201, summary="预置一个账号")
def create_user(body: UserCreate, session: TenantSessionDep, admin: AdminDep) -> UserSummary:
    """**先建账号，再等人登录。**

    原来账号只在 OIDC 首次登录时才出现，后果是管理员在同事第一次登录之前
    什么都做不了：加不进空间、提不了权、连名字都打不出来。
    """
    user = service.create_user(session, admin.tenant_id, body)
    spaces.remember_person(session, admin.tenant_id, user.id, user.display_name or user.code)
    audit_record(
        session,
        actor=admin,
        action="user.create",
        resource=user.code,
        detail={"role": user.role, "with_password": bool(body.password)},
    )
    return service.summary(session, user)


@router.get("/me/preferences", response_model=UserPreferences, summary="我的展示偏好")
def my_preferences(session: SessionDep, principal: PrincipalDep) -> UserPreferences:
    user = _self(session, principal)
    return UserPreferences(locale=user.locale, page_open_mode=user.page_open_mode)


@router.put("/me/preferences", response_model=UserPreferences, summary="保存我的展示偏好")
def save_my_preferences(
    body: UserPreferences, session: SessionDep, principal: PrincipalDep
) -> UserPreferences:
    user = _self(session, principal)

    if "locale" in body.model_fields_set:
        user.locale = body.locale
    if "page_open_mode" in body.model_fields_set:
        user.page_open_mode = body.page_open_mode
    session.flush()
    return UserPreferences(locale=user.locale, page_open_mode=user.page_open_mode)


@router.put("/me/password", status_code=204, summary="改我自己的口令")
def set_my_password(body: PasswordSet, session: SessionDep, principal: PrincipalDep) -> None:
    user = _self(session, principal)
    if not service.can_change_own_password(user):
        raise ForbiddenError(
            "你通过 SSO 登录，口令由身份提供商管理，不能在这里修改",
            code=ErrorCode.PASSWORD_MANAGED_BY_SSO,
        )
    service.set_password(session, user, body.password)
    audit_record(session, actor=principal, action="user.password_change", resource=user.code)


@router.get("/me/tokens", response_model=list[UserTokenOut], summary="我的 API 令牌")
def my_tokens(session: SessionDep, principal: PrincipalDep) -> list[UserTokenOut]:
    return service.list_tokens(session, _self(session, principal).id)


@router.post("/me/tokens", response_model=UserTokenIssued, summary="签一把 API 令牌")
def create_token(
    body: UserTokenCreate, session: SessionDep, principal: PrincipalDep
) -> UserTokenIssued:
    """**明文只有这一次。**

    一个人可以有好几把，各自有名字、各自可撤销。一人一把的问题不是不够用，
    是撤销的粒度：CI 上那把泄漏了，撤掉它会把本机脚本一起打掉，于是没人敢撤。
    """
    user = _self(session, principal)
    token, record = service.create_token(session, user, body)
    audit_record(
        session,
        actor=principal,
        action="user.token_create",
        resource=user.code,
        detail={"name": record.name, "expires_at": record.expires_at, "scopes": record.scopes},
    )
    return UserTokenIssued(token=token, record=record)


@router.delete("/me/tokens/{token_id}", status_code=204, summary="删掉我的一把令牌")
def delete_my_token(token_id: str, session: SessionDep, principal: PrincipalDep) -> None:
    user = _self(session, principal)
    service.delete_token(session, user.id, token_id)
    audit_record(
        session,
        actor=principal,
        action="user.token_delete",
        resource=user.code,
        detail={"token_id": token_id},
    )


@router.get("/me/identities", response_model=list[UserIdentityOut], summary="我绑了哪些登录方式")
def my_identities(session: SessionDep, principal: PrincipalDep) -> list[UserIdentityOut]:
    return service.list_identities(session, _self(session, principal).id)


@router.delete("/me/identities/{identity_id}", status_code=204, summary="解绑一个登录方式")
def unlink_identity(identity_id: str, session: SessionDep, principal: PrincipalDep) -> None:
    """解绑最后一个登录方式时会被拒——除非已经设过口令，否则你就进不来了。"""
    user = _self(session, principal)
    service.unlink_identity(session, user, identity_id)
    audit_record(
        session,
        actor=principal,
        action="user.identity_unlink",
        resource=user.code,
        detail={"identity_id": identity_id},
    )


@router.patch("/{user_id}", response_model=UserSummary, summary="改角色、启用状态与资料")
def patch_user(
    user_id: str, body: UserPatch, session: TenantSessionDep, admin: AdminDep
) -> UserSummary:
    user = service.patch_user(session, admin.tenant_id, user_id, body, actor_id=admin.actor_id)
    spaces.remember_person(session, admin.tenant_id, user.id, user.display_name or user.code)
    audit_record(
        session,
        actor=admin,
        action="user.patch",
        resource=user.code,
        detail=body.model_dump(exclude_none=True),
    )
    return service.summary(session, user)


@router.put(
    "/{user_id}/manager", response_model=UserSummary, summary="手动设 / 恢复跟随目录的直属上级"
)
def set_manager(
    user_id: str, body: UserManagerSet, session: TenantSessionDep, admin: AdminDep
) -> UserSummary:
    """没接目录的账号也能设；设过的标记为手动，目录同步不覆盖。`null` = 回到跟随目录。"""
    user = service.get_user(session, admin.tenant_id, user_id)
    org_chart.set_manual(session, user, body.manager_id)
    audit_record(
        session,
        actor=admin,
        action="user.manager",
        resource=user.code,
        detail={"manager_id": body.manager_id},
    )
    return service.summary(session, user)


@router.post("/{user_id}/lift-signup", response_model=UserSummary, summary="解除开放注册账号的限制")
def lift_signup(user_id: str, session: TenantSessionDep, admin: AdminDep) -> UserSummary:
    """开放注册自己建的号受一组限制（平台级资源、数据连接、大模型网关……）。确认是自己人之后由
    平台管理员解除：之后和管理员建的号一样。只有默认租户（平台运营方）的管理员能做。"""
    if admin.tenant_id != "default":
        raise ForbiddenError("只有平台运营方的管理员能解除开放注册账号的限制")
    user = service.get_user(session, admin.tenant_id, user_id)
    if user.self_signup:
        user.self_signup = False
        audit_record(session, actor=admin, action="user.signup_lifted", resource=user.code)
    return service.summary(session, user)


@router.put("/{user_id}/password", status_code=204, summary="设置或重置口令")
def set_password(
    user_id: str, body: PasswordSet, session: TenantSessionDep, admin: AdminDep
) -> None:
    """重置之后这个账号所有在飞的令牌立刻失效。

    只挡住下一次登录是不够的——被盗的那个 access token 在过期前照样能用。
    """
    user = service.get_user(session, admin.tenant_id, user_id)
    service.set_password(session, user, body.password)
    audit_record(session, actor=admin, action="user.password_reset", resource=user.code)


@router.get("/{user_id}/tokens", response_model=list[UserTokenOut], summary="某个人的令牌")
def user_tokens(user_id: str, session: TenantSessionDep, admin: AdminDep) -> list[UserTokenOut]:
    """**管理员看得到别人的令牌元数据，但同样看不到明文。**

    离职、泄漏、"这把是谁在用"——这几件事都要有人能从外面看和撤，不能只靠本人。
    """
    return service.list_tokens(session, service.get_user(session, admin.tenant_id, user_id).id)


@router.delete("/{user_id}/tokens/{token_id}", status_code=204, summary="撤掉某个人的令牌")
def revoke_user_token(
    user_id: str, token_id: str, session: TenantSessionDep, admin: AdminDep
) -> None:
    """管理员**撤销不删除**：删掉之后"这把是谁、什么时候撤的、最近还在不在用"
    就查不到了，而那恰恰是事后判断影响范围的唯一线索。本人删自己的才真删。"""
    user = service.get_user(session, admin.tenant_id, user_id)
    record = service.revoke_token(session, user.id, token_id)
    audit_record(
        session,
        actor=admin,
        action="user.token_revoke",
        resource=user.code,
        detail={"token_id": token_id, "name": record.name},
    )


@router.delete("/{user_id}/identities/{identity_id}", status_code=204, summary="解绑某个人的身份")
def unlink_user_identity(
    user_id: str, identity_id: str, session: TenantSessionDep, admin: AdminDep
) -> None:
    user = service.get_user(session, admin.tenant_id, user_id)
    service.unlink_identity(session, user, identity_id)
    audit_record(
        session,
        actor=admin,
        action="user.identity_unlink",
        resource=user.code,
        detail={"identity_id": identity_id},
    )


@router.get(
    "/{user_id}/keys", response_model=list[UserKeyOut], summary="某个人在各个权限键下的值与来源"
)
def user_keys(user_id: str, session: TenantSessionDep, admin: AdminDep) -> list[UserKeyOut]:
    return identity_keys.user_keys(session, service.get_user(session, admin.tenant_id, user_id))


@router.put(
    "/{user_id}/keys/{key_id}", response_model=UserKeyOut, summary="手填 / 清除某个人的权限键值"
)
def set_user_key(
    user_id: str, key_id: str, body: UserKeySet, session: TenantSessionDep, admin: AdminDep
) -> UserKeyOut:
    """给算不出键的账号（预置的、没有这个 claim 的）补一个值；`value` 为 null = 清除。

    手填值和登录方式算出来的值一起算：两边不一样就是冲突，这个键对这个人不起作用，
    所以这里记审计（谁在什么时候把谁的什么值从什么改成什么）。
    """
    user = service.get_user(session, admin.tenant_id, user_id)
    before, after = identity_keys.set_manual(session, user, key_id, body.value)
    audit_record(
        session,
        actor=admin,
        action="user.key_set",
        resource=user.code,
        detail={"key": key_id, "before": before, "after": after},
    )
    return next(row for row in identity_keys.user_keys(session, user) if row.key_id == key_id)


def _self(session: SessionDep, principal: PrincipalDep):  # type: ignore[no-untyped-def]
    if principal.actor_type != "user":
        raise ForbiddenError("外部调用方没有用户账号", message_key="errors.accountRequired")
    try:
        return service.get_user(session, principal.tenant_id, principal.actor_id)
    except NotFoundError:
        raise ForbiddenError(
            "当前身份没有对应的账号", message_key="errors.accountNotFound"
        ) from None
