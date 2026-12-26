from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ResourceKind = Literal[
    "table",
    "collection",
    "model",
    "workflow",
    "folder",
    "report",
    "connection",
    "credential",
    "variable_group",
]
ResourceAction = Literal[
    "view",
    "use",
    "preview",
    "edit",
    "delete",
    "publish",
    "share",
    "copy",
    "export",
    "manage",
    "run",
    "schedule",
    "reveal",
    "audit",
]
GrantEffect = Literal["allow", "deny"]
GrantScope = Literal["self", "self_and_descendants", "descendants"]
PermissionPatchValue = Literal["keep", "allow", "deny", "remove"]
RESOURCE_MODULES: dict[str, str] = {
    "table": "tables",
    "collection": "datasets",
    "model": "models",
    "workflow": "workflows",
    "folder": "folders",
    "report": "reports",
    "connection": "connections",
    "credential": "credentials",
    "variable_group": "variables",
}
RESOURCE_ACTIONS: dict[str, list[ResourceAction]] = {
    "table": ["view", "use", "preview", "edit", "delete", "export", "manage"],
    "collection": [
        "view",
        "use",
        "preview",
        "edit",
        "delete",
        "publish",
        "run",
        "schedule",
        "export",
        "manage",
    ],
    "model": ["view", "use", "preview", "edit", "delete", "publish", "copy", "export", "manage"],
    "workflow": [
        "view",
        "edit",
        "delete",
        "publish",
        "run",
        "schedule",
        "copy",
        "export",
        "manage",
    ],
    "folder": ["view", "edit", "delete", "manage"],
    "report": [
        "view",
        "use",
        "edit",
        "delete",
        "publish",
        "share",
        "copy",
        "export",
        "manage",
        "audit",
    ],
    "connection": ["view", "use", "preview", "edit", "delete", "share", "manage"],
    "credential": ["view", "use", "edit", "delete", "share", "reveal", "manage"],
    "variable_group": ["view", "use", "edit", "delete", "manage"],
}

FOLDER_RESOURCE_KINDS: tuple[ResourceKind, ...] = (
    "folder",
    "report",
    "table",
    "model",
    "collection",
    "workflow",
)
FOLDER_DESCENDANT_ACTIONS: list[ResourceAction] = sorted(
    {action for kind in FOLDER_RESOURCE_KINDS for action in RESOURCE_ACTIONS[kind]}
)
SPACE_CAPABILITIES = (
    "members.manage",
    "roles.manage",
    "groups.manage",
    "access.manage",
    "connections.use",
    "connections.share",
    "folders.manage",
    "reports.edit",
    "reports.publish",
    "rowpolicy.manage",
    "rowpolicy.bind",
    "portal.edit",
    "alerts.edit",
    "code.view",
    "code.edit",
    "code.review",
    "code.admin",
)
CAPABILITIES = frozenset(SPACE_CAPABILITIES) | frozenset(
    f"{RESOURCE_MODULES[kind]}.{action}"
    for kind, actions in RESOURCE_ACTIONS.items()
    for action in [*actions, "create"]
)


_CAP_RESOURCE = {
    "tables": "数据表",
    "datasets": "数据集合",
    "models": "语义模型",
    "workflows": "工作流",
    "folders": "文件夹",
    "reports": "报表",
    "connections": "连接",
    "credentials": "凭据",
    "variables": "变量组",
    "members": "成员",
    "rowpolicy": "数据访问限制",
    "portal": "报表中心",
    "roles": "角色",
    "groups": "用户组",
    "access": "资源授权",
    "space": "空间",
    "code": "代码仓库",
}
_CAP_ACTION = {
    "view": "查看",
    "use": "使用",
    "preview": "预览数据",
    "edit": "维护内容",
    "delete": "删除",
    "publish": "发布",
    "share": "分享",
    "copy": "复制",
    "export": "导出",
    "manage": "管理授权",
    "run": "运行",
    "schedule": "调度",
    "create": "新增",
    "reveal": "查看凭据明文",
    "review": "评审与合并",
    "admin": "管理设置",
    "audit": "查看访问日志",
    "bind": "设置模型的数据权限",
}


def capability_label(cap: str) -> str:

    resource, _, action = cap.partition(".")
    name = f"{_CAP_RESOURCE.get(resource, resource)} · {_CAP_ACTION.get(action, action)}"
    return f"{name}（{cap}）"


def missing_capability(cap: str) -> str:

    return (
        f"缺少空间权限「{capability_label(cap)}」：请空间所有者在「空间设置」的成员或角色里"
        "给你加上这一项（或包含它的角色）"
    )


class AuthorizationInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class RoleSave(AuthorizationInput):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    actions: list[str] = Field(default_factory=list, max_length=150)
    expected_revision: int = Field(default=0, ge=0)

    @field_validator("actions")
    @classmethod
    def valid_actions(cls, value: list[str]) -> list[str]:
        if not set(value).issubset(CAPABILITIES):
            raise ValueError("角色包含未知或不可委派的操作；所有者身份不能通过角色授予")
        return sorted(set(value))


class SpaceRole(AuthorizationInput):
    id: str
    name: str
    description: str
    actions: list[str]
    revision: int

    system: str | None = None


class GroupSave(AuthorizationInput):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    role_ids: list[str] = Field(default_factory=list, max_length=100)
    member_ids: list[str] = Field(default_factory=list, max_length=500)
    expected_revision: int = Field(default=0, ge=0)

    directory_group_id: str | None = Field(default=None, max_length=36)

    @field_validator("role_ids", "member_ids")
    @classmethod
    def distinct_ids(cls, value: list[str]) -> list[str]:
        if any(not v or len(v) > 64 for v in value):
            raise ValueError("主体标识不能为空或超过64字符")
        return sorted(set(value))


class SsoGroupRef(BaseModel):
    """记下来的一个 SSO 目录组。"""

    id: str
    name: str
    description: str = ""
    provider_id: str
    provider_label: str = ""
    member_count: int = 0

    members_synced_at: str | None = None


class SpaceGroup(AuthorizationInput):
    id: str
    name: str
    description: str
    role_ids: list[str]

    member_ids: list[str]
    revision: int
    directory_group: SsoGroupRef | None = None

    synced_member_ids: list[str] = Field(default_factory=list)


class ResourceGrant(AuthorizationInput):
    subject_type: Literal["user", "group"]
    subject_id: str = Field(min_length=1, max_length=64)
    actions: list[ResourceAction] = Field(default_factory=list, max_length=13)
    effect: GrantEffect = "allow"
    apply_to: GrantScope = "self_and_descendants"

    @field_validator("actions")
    @classmethod
    def distinct_actions(cls, value: list[ResourceAction]) -> list[ResourceAction]:
        return sorted(set(value))


class InheritedResourceGrant(ResourceGrant):
    source_id: str
    source_name: str
    subject_name: str


class GrantSubject(AuthorizationInput):
    subject_type: Literal["user", "group"]
    subject_id: str
    name: str


SWITCHABLE_ACTIONS: list[ResourceAction] = ["export", "share", "copy"]


def switchable_actions(kind: str) -> list[ResourceAction]:
    if kind == "folder":
        return []
    return [a for a in SWITCHABLE_ACTIONS if a in RESOURCE_ACTIONS.get(kind, [])]


class ResourceSwitchesSave(AuthorizationInput):
    """改元素级总开关（`PUT …/access/switches`）。`disabled_actions` 是关掉的操作的完整清单。"""

    expected_revision: int = Field(default=0, ge=0)
    disabled_actions: list[ResourceAction] = Field(default_factory=list, max_length=10)


class ResourceAccessSave(AuthorizationInput):
    expected_revision: int = Field(default=0, ge=0)
    inherit: bool = True
    grants: list[ResourceGrant] = Field(default_factory=list, max_length=500)

    @model_validator(mode="after")
    def distinct_subjects(self) -> "ResourceAccessSave":
        subjects = [(g.subject_type, g.subject_id, g.effect, g.apply_to) for g in self.grants]
        if len(subjects) != len(set(subjects)):
            raise ValueError("同一主体、效果和作用范围只能有一条规则")
        return self


class PermissionSource(AuthorizationInput):
    kind: Literal["owner", "legacy", "role", "group_role", "direct", "group", "inherited", "shared"]
    id: str
    name: str
    actions: list[str]
    via: str | None = None
    effect: GrantEffect = "allow"


class PermissionExplanation(AuthorizationInput):
    action: ResourceAction
    allowed: bool
    operation_allowed: bool
    resource_allowed: bool
    platform_allowed: bool
    sources: list[PermissionSource]
    reason: str | None = None
    reason_key: (
        Literal[
            "platform_required",
            "operation_missing",
            "resource_missing",
            "shared_restriction",
            "explicit_deny",
            "element_disabled",
        ]
        | None
    ) = None


class ResourceSummary(AuthorizationInput):
    kind: ResourceKind
    id: str
    name: str
    space_id: str
    parent_kind: Literal["folder"] | None = None
    parent_id: str | None = None
    inherit: bool = True
    permissions: list[ResourceAction]
    platform_required_actions: list[ResourceAction]
    shared: bool = False
    source_space_id: str | None = None


class ResourceAccess(AuthorizationInput):
    kind: ResourceKind
    resource_id: str
    space_id: str
    inherit: bool
    revision: int
    grants: list[ResourceGrant]
    inherited_grants: list[InheritedResourceGrant] = Field(default_factory=list)
    grantable_actions: list[ResourceAction] = Field(default_factory=list)
    grantable_actions_by_scope: dict[GrantScope, list[ResourceAction]] = Field(default_factory=dict)
    grant_subjects: list[GrantSubject] = Field(default_factory=list)
    allowed_actions: list[ResourceAction]
    platform_required_actions: list[ResourceAction]
    explanation: list[PermissionExplanation]

    switchable_actions: list[ResourceAction] = Field(default_factory=list)
    disabled_actions: list[ResourceAction] = Field(default_factory=list)


class ResourcePersonAccess(AuthorizationInput):
    user_id: str
    display_name: str
    is_owner: bool = False
    allowed_actions: list[ResourceAction]
    explanation: list[PermissionExplanation]


class ResourcePeopleAccess(AuthorizationInput):
    kind: ResourceKind
    resource_id: str
    space_id: str
    revision: int
    items: list[ResourcePersonAccess]
    total: int


class ResourceCatalog(AuthorizationInput):
    items: list[ResourceSummary]
    counts: dict[str, int]


class MemberResourceAccess(ResourceSummary):
    explanation: list[PermissionExplanation]

    revision: int = 0
    direct_grants: list[ResourceGrant] = Field(default_factory=list)
    grantable_actions_by_scope: dict[GrantScope, list[ResourceAction]] = Field(default_factory=dict)
    can_manage: bool = False


class MemberResourceAccessPatch(AuthorizationInput):
    kind: ResourceKind
    resource_id: str = Field(min_length=1, max_length=128)
    expected_revision: int = Field(default=0, ge=0)
    apply_to: GrantScope = "self"
    patch: dict[ResourceAction, PermissionPatchValue] = Field(min_length=1, max_length=13)

    @model_validator(mode="after")
    def has_changes(self) -> "MemberResourceAccessPatch":
        if all(value == "keep" for value in self.patch.values()):
            raise ValueError("至少选择一个需要调整的权限动作")
        return self


class MemberAccessBatchSave(AuthorizationInput):
    items: list[MemberResourceAccessPatch] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def distinct_resources(self) -> "MemberAccessBatchSave":
        keys = [(item.kind, item.resource_id) for item in self.items]
        if len(keys) != len(set(keys)):
            raise ValueError("每个资源在同一批次只能调整一次")
        return self


class MemberAccess(AuthorizationInput):
    user_id: str
    display_name: str
    actions: list[str]
    role_ids: list[str]
    group_ids: list[str]
    resources: list[MemberResourceAccess]


class PermissionCapability(AuthorizationInput):
    id: str
    label: str
    module: str
    resource_kind: ResourceKind | None = None
    action: str | None = None
    platform_required: bool = False
    description: str = ""


class PermissionCatalog(AuthorizationInput):
    capabilities: list[PermissionCapability]
    resource_actions: dict[str, list[ResourceAction]]
