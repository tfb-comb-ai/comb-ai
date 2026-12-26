from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from contracts.common import Localizations

MemberAction = Literal[
    "members.manage",
    "connections.use",
    "connections.share",
    "folders.manage",
    "reports.edit",
    "reports.publish",
    "rowpolicy.manage",
    "rowpolicy.bind",
    "alerts.edit",
]


class SpaceInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


SPACE_CODE_PATTERN = r"^[a-z][a-z0-9]*(_[a-z0-9]+)*$"
SPACE_CODE_MAX = 28


class SpaceCreate(SpaceInput):
    name: str = Field(min_length=1, max_length=200)
    kind: Literal["team"] = "team"

    code: str | None = Field(
        default=None, pattern=SPACE_CODE_PATTERN, min_length=2, max_length=SPACE_CODE_MAX
    )

    request_id: UUID | None = None


class SpacePatch(SpaceInput):
    expected_revision: int = Field(ge=0)
    name: str | None = Field(default=None, min_length=1, max_length=200)
    archived: bool | None = None

    code: str | None = None


class SpaceTransfer(SpaceInput):
    new_owner_id: str = Field(min_length=1, max_length=64)
    expected_revision: int = Field(ge=1)
    reason: str = Field(min_length=1, max_length=1000)


class SpaceDelete(SpaceInput):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)

    expected_revision: int = Field(ge=1)
    confirmation_name: str = Field(min_length=1, max_length=200)


class SpaceDeletionBlocker(SpaceInput):
    kind: str
    count: int = Field(ge=1)


class SpaceDeletionPreview(SpaceInput):
    space_id: str
    name: str
    revision: int
    archived: bool
    can_delete: bool
    blockers: list[SpaceDeletionBlocker]


class SpaceSummary(SpaceInput):
    id: str
    tenant_id: str
    name: str

    code: str
    kind: Literal["personal", "team"]
    owner_id: str
    owner_name: str = ""
    archived: bool
    revision: int
    permissions: list[str]

    member_count: int | None = None
    resource_count: int | None = None

    via_admin: bool = False

    demo: bool = False

    localizations: Localizations = Field(default_factory=dict)


class SpaceCapabilities(SpaceInput):
    can_create_team: bool


class SpaceMemberUpdate(SpaceInput):
    actions: list[MemberAction] = Field(default_factory=list, max_length=9)

    role_ids: list[str] | None = Field(default=None, max_length=100)

    @field_validator("actions")
    @classmethod
    def distinct_actions(cls, value: list[MemberAction]) -> list[MemberAction]:
        return sorted(set(value))


class SpacePerson(SpaceInput):
    """只有名字的一行：给不该看到别人邮箱的选人框（试查询「以…身份查看」、指标负责人）。"""

    user_id: str
    display_name: str


class PersonHit(SpacePerson):
    """选人 / 显示人用的一行（`modules.governance.people`），给本来就能看人员名册的地方。

    `user_id` 只用来提交，界面上认人靠名字、邮箱、登录码和登录方式
    （比如 Microsoft 登录进来的人以邮箱前缀为准，只给名字 + 一串编号就搜不到）。"""

    code: str = ""
    email: str = ""

    sources: list[str] = Field(default_factory=list)
    enabled: bool = True


class PeopleResolveRequest(SpaceInput):
    """批量粘贴：一整段文本，按换行、中英文逗号、分号、空白切开，每段是一个登录码 / 邮箱 /
    邮箱前缀 / 权限键值（名字不认）。"""

    text: str = Field(max_length=20000)


class PeopleResolveResult(BaseModel):
    """`POST /spaces/{sid}/people/resolve`：认出的人（同一个人只一次，顺序同首次出现）、
    其中不是空间成员的（`user_id`，仍在 `found` 里：访问组里加了也用不了，由界面提示）、
    认不出的原文、命中多个账号的原文（一个都不收，要人去搜）。"""

    found: list[PersonHit] = Field(default_factory=list)
    outside: list[str] = Field(default_factory=list)
    unknown: list[str] = Field(default_factory=list)
    ambiguous: list[str] = Field(default_factory=list)


class SpaceMemberOut(PersonHit):
    actions: list[str]
    role_ids: list[str] = Field(default_factory=list)
    group_ids: list[str] = Field(default_factory=list)
    legacy_actions: list[str] = Field(default_factory=list)
    is_owner: bool = False


class NamedRef(BaseModel):
    id: str
    name: str


class PersonKeyValue(BaseModel):
    """一个权限键在这个人身上的值：内置的登录码 / 邮箱，和租户自己定义的键。
    `value` 为空 = 没有值，或算不出（冲突 / 重复）——这个键对他不起作用。"""

    key: str
    name: str
    value: str | None = None


class SpacePersonData(BaseModel):
    """人员卡片的「数据权限」段：只给有「管理行权限」的人。"""

    access_groups: list[NamedRef] = Field(default_factory=list)

    unrestricted_rules: list[NamedRef] = Field(default_factory=list)
    keys: list[PersonKeyValue] = Field(default_factory=list)


class SpacePersonProfile(BaseModel):
    """人员卡片的「本空间」「数据权限」两段（`GET /spaces/{sid}/people/{user_id}`）。
    要空间成员名册读权限。`email`、`sso_groups`、数据权限段里的键值只给本空间的成员
    （`member=True`）：非成员（比如选人框里点出来的外人）只给名字，名册读者在成员页本来
    也只看得到成员的这些。"""

    member: bool
    owner: bool = False
    email: str = ""
    roles: list[NamedRef] = Field(default_factory=list)
    groups: list[NamedRef] = Field(default_factory=list)
    sso_groups: list[str] = Field(default_factory=list)

    data: SpacePersonData | None = None


class DirectoryPick(SpaceInput):
    """选人框里选中的一个目录用户（还没有平台账号的）。**只有编号**：名字、邮箱由服务端重新从目录读。
    `id` 是 Entra 的 oid 或飞书的 union_id。"""

    provider_id: str = Field(min_length=1, max_length=64)
    id: str = Field(min_length=1, max_length=128)


class SpaceDirectorySource(BaseModel):
    """空间加成员时能从哪些 SSO 开通账号。
    `kind`：entra = 能按名字搜；feishu = 只能按邮箱 / 手机号核实。"""

    id: str
    name: str
    kind: Literal["entra", "feishu"]


class SpaceDirectoryPerson(BaseModel):
    """目录里的一个人（还没有平台账号）。选中后提交时只带 `provider_id` + `id`。"""

    provider_id: str
    provider_name: str = ""
    id: str
    name: str = ""
    email: str = ""
    department: str = ""
    job_title: str = ""


class FeishuLookup(SpaceInput):
    """飞书：按邮箱或手机号核实一个人（飞书应用身份不能按名字搜）。"""

    provider_id: str = Field(min_length=1, max_length=64)
    query: str = Field(min_length=3, max_length=320)


class UserProvisionPolicyOut(BaseModel):
    """租户级开关：允许空间管理员从 SSO 目录开通访问者账号（默认开）。"""

    space_provision: bool = True


class UserProvisionPolicySave(SpaceInput):
    space_provision: bool


class SpaceMembersAdd(SpaceInput):
    """批量加成员：一批人用同一组角色。`people` 每一项是选人框选中的用户编号，
    或粘贴进来的登录账号 / 邮箱（不分大小写、精确匹配）；空的、重复的忽略。
    `directory_groups` 是 SSO 组编号：服务端展开成组里**有平台账号**的人，一次性加进来
    （之后 SSO 组再变不跟着变；要持续跟随，用“用户组关联 SSO 组”）。
    `people` 和 `directory_groups` 至少给一样。"""

    people: list[str] = Field(default_factory=list, max_length=200)
    directory_groups: list[str] = Field(default_factory=list, max_length=20)

    directory_people: list[DirectoryPick] = Field(default_factory=list, max_length=50)
    actions: list[MemberAction] = Field(default_factory=list, max_length=9)
    role_ids: list[str] = Field(default_factory=list, max_length=100)

    @field_validator("people")
    @classmethod
    def each_short(cls, value: list[str]) -> list[str]:
        return [item.strip()[:320] for item in value]

    @model_validator(mode="after")
    def someone(self) -> "SpaceMembersAdd":
        if not any(self.people) and not self.directory_groups and not self.directory_people:
            raise ValueError("请选择要加的人或 SSO 组")
        return self


class SpaceMembersAdded(SpaceInput):
    """加了谁；已经在空间里的（跳过、没改他们的角色）；认不出的；
    对上不止一个人的（请改用账号或从名单里选）。"""

    added: list[SpaceMemberOut]
    existing: list[str] = Field(default_factory=list)
    not_found: list[str] = Field(default_factory=list)
    ambiguous: list[str] = Field(default_factory=list)

    without_account: int = 0

    provisioned: list[str] = Field(default_factory=list)


class SpaceCredential(SpaceInput):
    """空间能引用的一条凭证。**只有编号和名称**——能用和能看是两个权限。"""

    id: str
    code: str
    name: str
    description: str = ""
    kind: str = "token"

    space_id: str | None = None
