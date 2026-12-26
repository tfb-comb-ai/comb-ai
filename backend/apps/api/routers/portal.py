from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.portal import (
    PortalAudienceCheck,
    PortalAudienceCheckIn,
    PortalAudienceOptions,
    PortalForest,
    PortalFromFolders,
    PortalHome,
    PortalItemView,
    PortalMarkSave,
    PortalMove,
    PortalNode,
    PortalNodeCreate,
    PortalNodePatch,
    PortalSearch,
    PortalTree,
)
from modules.governance import portal as service

router = APIRouter(tags=["portal"])
SPACE = "/spaces/{space_id}/portal"


@router.get(SPACE, response_model=PortalTree, summary="这个空间里我看得到的栏目树")
def get_tree(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    all: Annotated[bool, Query(description="维护人看全部（含受众外、已下线）")] = False,
) -> PortalTree:
    return service.tree(session, principal, space_id, all_nodes=all)


SpaceScope = Annotated[str | None, Query(max_length=64)]


@router.get("/portal/tree", response_model=PortalForest, summary="报表中心左栏：按空间分的整棵树")
def get_forest(
    session: TenantSessionDep, principal: PrincipalDep, space_id: SpaceScope = None
) -> PortalForest:
    return service.forest(session, principal, space_id)


@router.get("/portal/home", response_model=PortalHome, summary="首页：接着看、收藏、新上架")
def get_home(
    session: TenantSessionDep, principal: PrincipalDep, space_id: SpaceScope = None
) -> PortalHome:
    return service.home(session, principal, space_id)


@router.get("/portal/search", response_model=PortalSearch, summary="搜我看得到的条目和栏目")
def get_search(
    session: TenantSessionDep,
    principal: PrincipalDep,
    q: Annotated[str, Query(max_length=200)] = "",
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    space_id: SpaceScope = None,
) -> PortalSearch:
    return service.search(session, principal, q, limit, space_id)


@router.get("/portal/items/{node_id}", response_model=PortalItemView, summary="打开一个条目")
def get_item(node_id: str, session: TenantSessionDep, principal: PrincipalDep) -> PortalItemView:
    return service.item(session, principal, node_id)


@router.put("/portal/marks/{node_id}", response_model=PortalNode, summary="收藏 / 固定 / 取消")
def put_mark(
    node_id: str, body: PortalMarkSave, session: TenantSessionDep, principal: PrincipalDep
) -> PortalNode:
    return service.mark(session, principal, node_id, body)


@router.post(
    SPACE + "/nodes",
    response_model=PortalNode | PortalAudienceCheck,
    summary="建栏目 / 加条目（check_only 只做加入前检查）",
)
def post_node(
    space_id: str, body: PortalNodeCreate, session: TenantSessionDep, principal: PrincipalDep
) -> PortalNode | PortalAudienceCheck:
    return service.create(session, principal, space_id, body)


@router.patch(SPACE + "/nodes/{node_id}", response_model=PortalNode, summary="改名、说明、受众")
def patch_node(
    space_id: str,
    node_id: str,
    body: PortalNodePatch,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> PortalNode:
    return service.patch(session, principal, space_id, node_id, body)


@router.post(SPACE + "/nodes/{node_id}/move", response_model=PortalNode, summary="挪动 / 排序")
def move_node(
    space_id: str,
    node_id: str,
    body: PortalMove,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> PortalNode:
    return service.move(session, principal, space_id, node_id, body)


@router.delete(
    SPACE + "/nodes/{node_id}", status_code=204, summary="删栏目（连同下面的）/ 移出条目"
)
def delete_node(
    space_id: str, node_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    service.delete(session, principal, space_id, node_id)


@router.post(
    SPACE + "/audience-check", response_model=PortalAudienceCheck, summary="谁看得到却打不开"
)
def post_check(
    space_id: str, body: PortalAudienceCheckIn, session: TenantSessionDep, principal: PrincipalDep
) -> PortalAudienceCheck:
    return service.check(session, principal, space_id, body)


@router.post(SPACE + "/from-folders", response_model=PortalTree, summary="从报表库的文件夹生成栏目")
def post_from_folders(
    space_id: str, body: PortalFromFolders, session: TenantSessionDep, principal: PrincipalDep
) -> PortalTree:
    return service.from_folders(session, principal, space_id, body)


@router.get(
    SPACE + "/audience-options", response_model=PortalAudienceOptions, summary="受众编辑器的选项"
)
def get_audience_options(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> PortalAudienceOptions:
    return service.audience_options(session, principal, space_id)
