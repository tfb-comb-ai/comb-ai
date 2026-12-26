from typing import Annotated

from fastapi import APIRouter, Query, Response

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.space import (
    PeopleResolveRequest,
    PeopleResolveResult,
    PersonHit,
    SpaceCapabilities,
    SpaceCreate,
    SpaceCredential,
    SpaceDelete,
    SpaceDeletionPreview,
    SpaceMemberOut,
    SpaceMembersAdd,
    SpaceMembersAdded,
    SpaceMemberUpdate,
    SpacePatch,
    SpacePersonProfile,
    SpaceSummary,
    SpaceTransfer,
)
from modules.data_platform import credentials as credential_store
from modules.governance import person_profile, space_deletion, spaces
from modules.governance.people import resolve_text, visible_to

router = APIRouter(prefix="/spaces", tags=["spaces"])


@router.get("/capabilities", response_model=SpaceCapabilities)
def capabilities(principal: PrincipalDep) -> SpaceCapabilities:
    return SpaceCapabilities(can_create_team=spaces.can_create_team(principal))


@router.get("", response_model=list[SpaceSummary])
def list_spaces(
    session: TenantSessionDep, principal: PrincipalDep, counts: bool = False
) -> list[SpaceSummary]:
    """counts=true 才带成员数/资源数：资源数要替每个空间建一遍资源目录，每页都调的列表不该付。"""
    return spaces.list_spaces(session, principal, counts=counts)


@router.post("", response_model=SpaceSummary, status_code=201)
def create_space(
    body: SpaceCreate,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> SpaceSummary:
    return spaces.create_space(session, principal, body)


@router.patch("/{space_id}", response_model=SpaceSummary)
def patch_space(
    space_id: str,
    body: SpacePatch,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> SpaceSummary:
    return spaces.patch_space(session, principal, space_id, body)


@router.get("/{space_id}/people", response_model=list[PersonHit])
def people(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    q: Annotated[str, Query(max_length=100, description="名字、登录码、邮箱或邮箱前缀")] = "",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[PersonHit]:
    return spaces.people(session, principal, space_id, q, limit)


@router.post("/{space_id}/people/resolve", response_model=PeopleResolveResult)
def resolve_people(
    space_id: str,
    body: PeopleResolveRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> PeopleResolveResult:
    """批量粘贴加人（访问组 / 行权限规则的成员编辑）：把一段文本里的登录码 / 邮箱 /
    邮箱前缀 / 权限键值精确认成人，只读、不加任何人。权限同访问组、行权限规则的编辑
    （管理行权限）。"""
    space = spaces.require_space(session, principal, space_id, "rowpolicy.manage")
    return resolve_text(
        session,
        principal.tenant_id,
        body.text,
        space_id=space.id,
        owner_id=space.owner_id,
        among=visible_to(session, principal.actor_id),
    )


@router.get("/{space_id}/deletion-preview", response_model=SpaceDeletionPreview)
def deletion_preview(
    space_id: str, response: Response, session: TenantSessionDep, principal: PrincipalDep
) -> SpaceDeletionPreview:
    response.headers["Cache-Control"] = "private, no-store"
    return space_deletion.deletion_preview(session, principal, space_id)


@router.delete("/{space_id}", status_code=204)
def delete_space(
    space_id: str, body: SpaceDelete, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    space_deletion.delete_space(session, principal, space_id, body)


@router.get("/{space_id}/members", response_model=list[SpaceMemberOut])
def members(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> list[SpaceMemberOut]:
    return spaces.members(session, principal, space_id)


@router.get("/{space_id}/people/{user_id}", response_model=SpacePersonProfile)
def person_profile_of(
    space_id: str,
    user_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> SpacePersonProfile:
    """人员卡片的「本空间」「数据权限」两段；要名册读权限，「数据权限」段另要「管理行权限」。"""
    return person_profile.build(session, principal, space_id, user_id)


@router.put("/{space_id}/members/{user_id}", response_model=SpaceMemberOut)
def save_member(
    space_id: str,
    user_id: str,
    body: SpaceMemberUpdate,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> SpaceMemberOut:
    return spaces.save_member(session, principal, space_id, user_id, body)


@router.post("/{space_id}/members/batch", response_model=SpaceMembersAdded)
def add_members(
    space_id: str,
    body: SpaceMembersAdd,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> SpaceMembersAdded:
    """批量加成员：一批人用同一组角色，已在空间里的跳过。"""
    return spaces.add_members(session, principal, space_id, body)


@router.delete("/{space_id}/members/{user_id}", status_code=204)
def delete_member(
    space_id: str,
    user_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> None:
    spaces.delete_member(session, principal, space_id, user_id)


@router.post("/{space_id}/transfer", response_model=SpaceSummary)
def transfer_space(
    space_id: str, body: SpaceTransfer, session: TenantSessionDep, principal: PrincipalDep
) -> SpaceSummary:
    return spaces.transfer_space(session, principal, space_id, body)


@router.get("/{space_id}/credentials", response_model=list[SpaceCredential])
def space_credentials(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[SpaceCredential]:
    """这个空间能引用哪些凭证：自己名下的 + 获准使用的。**只有编号、名称和说明，永远没有值。**

    给成员看是必要的：`{{secret.编号}}` 里的编号得从某个地方知道。看不到清单的话，
    人只能靠猜编号，而猜错的表现和"没获准"是同一条错误信息。
    """
    spaces.require_space(session, principal, space_id)
    granted = credential_store.granted_ids(session, space_id)
    return [
        SpaceCredential(
            id=row.id,
            code=row.code,
            name=row.name or row.code,
            description=row.description,
            kind=row.kind,
            space_id=row.space_id,
        )
        for row in credential_store.list_all(session)
        if row.space_id == space_id or row.id in granted
    ]
