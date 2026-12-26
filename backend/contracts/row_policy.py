from datetime import datetime
from typing import Annotated, Final, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    StringConstraints,
    model_serializer,
    model_validator,
)

from contracts.identity_key import KEY_ID_PATTERN

UserMatch = Annotated[str, StringConstraints(pattern=KEY_ID_PATTERN.pattern)]

ALL_VALUES: Final = "*"

NO_ACCESS: Final = "__shuzi_no_access__"
_MEMBER = r"^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$"


class PolicyMember(BaseModel):
    """数据范围里的一个人或一组人：`user` = 账号编号，`group` = 空间里的用户组编号。"""

    model_config = ConfigDict(extra="forbid")
    kind: Literal["user", "group"]
    id: str = Field(min_length=1, max_length=64)


MAX_RULES: Final = 5


class RowPolicyRule(BaseModel):
    """模型上的一条行权限：用规则 `policy_id` 的取值筛 cube 维度成员 `member`。"""

    model_config = ConfigDict(extra="forbid")
    policy_id: str = Field(min_length=1, max_length=64)
    member: str = Field(pattern=_MEMBER)


class RowPolicyChoice(BaseModel):
    """模型的行权限：用规则筛 cube 维度成员（可以几条，**同时生效取交集**），或明确不受限。二选一。

    一条规则写在 `policy_id` + `member`（老写法）；两条及以上写在 `rules`（第三批 #8）。
    `rules` 里只有一条时规整回老写法：环境设置、发布产物、语义哈希里的存量形状一个字节不变
    （语义哈希变了编译键就变，刷新时模型会停在旧快照）。读规则一律经 `rules_of()`。"""

    model_config = ConfigDict(extra="forbid")
    policy_id: str | None = Field(default=None, min_length=1, max_length=64)
    member: str | None = Field(default=None, pattern=_MEMBER)
    rules: list[RowPolicyRule] = Field(default_factory=list, max_length=MAX_RULES)
    unrestricted: bool = False

    public_cubes: list[Annotated[str, StringConstraints(pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")]] = (
        Field(default_factory=list, max_length=20)
    )

    view_access: bool = False

    @model_validator(mode="after")
    def _one_form(self) -> "RowPolicyChoice":
        partial = (self.policy_id is None) != (self.member is None)
        if self.rules and self.policy_id is not None:
            raise ValueError("行权限的规则写在 rules 里时，不要再写 policy_id / member")
        if len(self.rules) == 1:
            only = self.rules[0]
            self.policy_id, self.member, self.rules = only.policy_id, only.member, []
        rules = self.rules_of()
        if partial or self.unrestricted == bool(rules):
            raise ValueError("行权限要么选规则和被筛成员，要么标记为不受限")
        members = [member for _, member in rules]
        if len(set(members)) != len(members):
            raise ValueError("同一个维度不能配两条行权限规则")
        if self.public_cubes and not rules:
            raise ValueError("不按行权限过滤的表只能配在选了规则的模型上")
        for member in members:
            if member.split(".", 1)[0] in self.public_cubes:
                raise ValueError("被筛的那张表不能设成不按行权限过滤")
        return self

    def rules_of(self) -> list[tuple[str, str]]:

        if self.policy_id is not None and self.member is not None:
            return [(self.policy_id, self.member)]
        return [(rule.policy_id, rule.member) for rule in self.rules]

    @model_serializer(mode="wrap")
    def _omit_empty(self, handler: SerializerFunctionWrapHandler) -> dict[str, object]:

        data: dict[str, object] = handler(self)
        if not self.rules:
            data.pop("rules", None)
        if not self.public_cubes:
            data.pop("public_cubes", None)
        if not self.view_access:
            data.pop("view_access", None)
        return data


class RowPolicySave(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=200)
    dataset_id: str = Field(min_length=1, max_length=128)
    user_column: str = Field(min_length=1, max_length=128)

    user_match: UserMatch | None = None
    value_column: str = Field(min_length=1, max_length=128)

    unrestricted_members: list[PolicyMember] | None = Field(default=None, max_length=200)
    expected_revision: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def _distinct_columns(self) -> "RowPolicySave":
        if self.user_column == self.value_column:
            raise ValueError("人员列和值列不能是同一列")
        return self


class RowPolicyCreate(RowPolicySave):
    space_id: str | None = Field(default=None, max_length=36)


class RowPolicyUsage(BaseModel):
    """一个用着这条规则的模型。`member` 是规则在这个模型里筛的维度；
    `live` = 当前发布产物里用到（只在草稿里 = False，发布后才生效）。"""

    id: str
    name: str
    member: str
    live: bool


class RowPolicyDataVersion(BaseModel):
    """权限表现在用的数据版本（`rows` 取不到是 None）。

    `source` 是这一版怎么来的：`dataset` = 数据集构建（表是数据集生成的内部表），
    其余取写出这一版的落地作业（`upload` 上传、`push` 接口推送、`package` 迁移包导入）；
    认不出来（工作流写的、老数据）是 None，界面不显示。
    """

    version_id: str
    created_at: datetime
    rows: int | None = None
    source: str | None = None


class RowPolicyOut(BaseModel):
    id: str
    space_id: str | None
    name: str
    dataset_id: str
    user_column: str
    user_match: UserMatch
    value_column: str
    unrestricted_members: list[PolicyMember] = Field(default_factory=list)
    revision: int
    updated_by: str

    used_by: list[str]
    used_by_detail: list[RowPolicyUsage] = Field(default_factory=list)
    dataset_name: str = ""

    owner_dataset_id: str | None = None
    data_version: RowPolicyDataVersion | None = None


class RowFilter(BaseModel):
    member: str
    values: list[str]


class RowFilterDecision(BaseModel):
    """决定点的回答（只给 cube.js）：值集合 / 全部 / 不受限，三者其一。

    `filters`（第三批 #8）：每条还要过滤的规则一项，cube.js 全部加进查询
    （Cube 顶层筛选是 AND = 交集）。
    只有一项时同时填老的 `member` / `values`，没升级的 cube.js 照旧工作；两项及以上老字段为空，
    老 cube.js 校验不过、整条查询拒绝——宁可查不了，不能只按一条规则放行。"""

    member: str | None = None
    values: list[str] | None = None
    filters: list[RowFilter] = Field(default_factory=list)
    all: bool = False
    none: bool = False

    public_cubes: list[str] = Field(default_factory=list)

    groups: list[str] | None = None


REPORT_LIMIT = 5000


class UnmatchedRow(BaseModel):
    row: int
    user: str
    value: str

    reason: Literal["no_account", "ambiguous_name", "blank", "conflict", "duplicate"]


class MatchedPerson(BaseModel):
    """对上了的一个人（或接口客户端）和他在权限表里的值（匹配报告按人看）。"""

    id: str
    name: str
    code: str = ""
    email: str = ""
    values: list[str]
    member: bool = True
    client: bool = False


class UnmatchedPerson(BaseModel):
    """没对上的一个人（按人员列的原文合并，权限表里一人多行）：原因、出现在哪几行、他的值。"""

    user: str
    reason: Literal["no_account", "ambiguous_name", "blank", "conflict", "duplicate"]
    rows: int
    first_row: int
    values: list[str]


class RowPolicyReport(BaseModel):
    version_id: str | None
    rows: int
    effective_rows: int
    people: int
    unmatched: list[UnmatchedRow]
    unmatched_total: int
    matched: list[MatchedPerson] = Field(default_factory=list)

    unmatched_people: list[UnmatchedPerson] = Field(default_factory=list)
    unmatched_people_total: int = 0

    not_members: list[str]
    not_members_total: int = 0

    problem: str | None = None


class PersonRowScope(BaseModel):
    """一条规则给某个人的结果（查人员权限页签，设计 2026-12-09 §5）。

    `status`：`values` 按权限表的值；`all` 看全部（点名为看全部的人，或权限表里写了 `*`）；
    `unmatched` 没对上，`reason` 用匹配报告同一组原因码（`no_account` 账号停用或不存在、
    `ambiguous_name` 重名、`blank` 他没有这个标识、`conflict` / `duplicate` 权限键冲突 / 重复），
    外加 `not_in_table`（标识对得上，但权限表里没有他）、`no_table`（权限表读不出来）；
    `not_member` 不是规则所在空间的成员（看不到这个空间的报表），不算也不给 `values`。"""

    policy_id: str
    name: str
    status: Literal["values", "all", "unmatched", "not_member"]
    values: list[str] = Field(default_factory=list)
    reason: str | None = None


class RowPolicyKey(BaseModel):
    """规则表单“匹配方式”里能选的权限键（内置三种不在这里）：默认键新建规则时默认选中。"""

    id: str
    name: str
    is_default: bool


class ScopeChangeRequest(BaseModel):
    """换权限表 / 人员列 / 权限值列之后谁多看到、谁少看到（只算，不改规则）。
    放请求体：名单进 URL 会超长。没写的表和列 = 规则现在的；名单没写 = 不动。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    dataset_id: str | None = Field(default=None, min_length=1, max_length=128)
    user_column: str | None = Field(default=None, min_length=1, max_length=128)
    value_column: str | None = Field(default=None, min_length=1, max_length=128)
    user_match: UserMatch | None = None

    unrestricted_members: list[PolicyMember] | None = Field(default=None, max_length=200)


class MatchChange(BaseModel):
    """把一条规则的匹配方式换掉之后，有效人员的变化（设计 §7）：先显示、再由有权限的人决定换不换。
    人数是账号数（接口客户端也算一个）；名字最多列 20 个，只给有「管理行权限」的人看。"""

    user_match: UserMatch
    before_people: int
    after_people: int

    lost: int
    gained: int
    lost_names: list[str]
    gained_names: list[str]

    problem: str | None = None

    scope: "ScopeChange | None" = None


SCOPE_CHECK_LIMIT = 2000
SCOPE_PEOPLE_LIMIT = 50
SCOPE_VALUE_LIMIT = 20


class PersonScopeChange(BaseModel):
    """一个人换表之后多看到 / 少看到的值（`*` = 全部）。按在线模型实际加进查询的值比，
    几条规则的模型里别的规则给他空的，那个模型对他没变化。"""

    id: str
    name: str
    gained: list[str]
    lost: list[str]
    gained_more: int = 0
    lost_more: int = 0


class ScopeChange(BaseModel):
    """换权限表 / 人员列 / 取值列之后谁多看到、谁少看到（保存前给有「管理行权限」的人看）。
    不是本空间成员的人只给个数，不给名字。"""

    people: list[PersonScopeChange]
    changed: int
    more: int
    hidden: int
    models: list[str]
    checked: int

    truncated: bool
    before_problem: str | None = None
    after_problem: str | None = None


MatchChange.model_rebuild()


class ColumnMatch(BaseModel):
    column: str
    user_match: UserMatch
    hit_rate: float
    sampled: int


class ColumnSuggestions(BaseModel):
    columns: list[str]
    user: list[ColumnMatch]


class MemberMatch(BaseModel):
    member: str
    overlap: float
    sampled: int


class SuggestColumnsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dataset_id: str = Field(min_length=1, max_length=128)


class DataScopeRequest(BaseModel):
    """问的是**调用者自己**在这个空间里对一组模型（和数据表）的数据范围——没有“用户”字段，
    探测不了别人。

    `table_ids`（设计 2026-12-02 第 3 块）：分享里有关联了数据表的查询时，打开的人也要能用那张表。
    """

    model_config = ConfigDict(extra="forbid")
    model_ids: list[str] = Field(default_factory=list, max_length=50)
    table_ids: list[str] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def _something(self) -> "DataScopeRequest":
        if not self.model_ids and not self.table_ids:
            raise ValueError("model_ids 和 table_ids 至少给一个")
        return self


TABLE_SCOPE_OK = "table:ok"


class DataScopeOut(BaseModel):
    """模型编号 → 数据范围指纹。`"all"` = 不受限；`None` = 没有“使用”权限、判定为空集，或模型不可用
    （都当“和任何人都不相同”）；其余是行权限取值集合的 sha256。

    `tables`：只在请求带了 `table_ids` 时出现。能「使用」这张表是 `"table:ok"`，否则 `None`。"""

    scopes: dict[str, str | None]
    tables: dict[str, str | None] = Field(default_factory=dict, exclude_if=lambda value: not value)


_FIELD = Annotated[str, StringConstraints(pattern=r"^[A-Za-z_][A-Za-z0-9_]*$", max_length=128)]


class AccessGroupView(BaseModel):
    """访问组里的一个视图：模型编码 + 视图名 + 这个组能用其中哪些字段（字段级，设计 2026-11-27）。

    `field_mode`：`all` 全部字段；`include` 只给 `fields` 里的；`exclude` 除了 `fields` 里的。
    字段名是视图对外的成员名（不带视图前缀）。部署生成 Cube 的 `member_level` includes / excludes；
    一个人在几个组里时，按 Cube 的规则取并集（任何一个组给了就能用）。"""

    model_config = ConfigDict(extra="forbid")
    model: str = Field(min_length=1, max_length=128)
    view: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")
    field_mode: Literal["all", "include", "exclude"] = "all"
    fields: list[_FIELD] = Field(default_factory=list, max_length=500)

    masked: list[_FIELD] = Field(default_factory=list, max_length=500)

    @model_validator(mode="after")
    def _fields_match_mode(self) -> "AccessGroupView":
        if self.field_mode == "all":
            self.fields = []
        elif self.field_mode == "include" and not self.fields:
            raise ValueError("「只给这些字段」至少要选一个字段")
        if self.field_mode == "exclude" and set(self.masked) & set(self.fields):
            raise ValueError("同一个字段不能既隐藏又脱敏")
        if self.field_mode == "include":
            self.fields = [f for f in self.fields if f not in set(self.masked)]
            if not self.fields and not self.masked:
                raise ValueError("「只给这些字段」至少要选一个字段")
        return self


class ViewGrant(BaseModel):
    """部署时一个视图上的一条授权：哪个访问组、能用哪些字段（生成 access_policy 的一条）。"""

    model_config = ConfigDict(extra="forbid")
    group: str = Field(min_length=1, max_length=64)
    includes: list[str] | Literal["*"] = "*"
    excludes: list[str] = Field(default_factory=list)

    masked: list[str] = Field(default_factory=list)


class DataAccessGroupSave(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    members: list[PolicyMember] = Field(default_factory=list, max_length=500)
    views: list[AccessGroupView] = Field(default_factory=list, max_length=500)
    expected_revision: int = Field(default=0, ge=0)


class DataAccessGroupCreate(DataAccessGroupSave):
    space_id: str = Field(min_length=1, max_length=36)


GrantStatus = Literal["ok", "model_retired", "model_missing", "view_missing", "fields_missing"]


class AccessGrantProblem(BaseModel):
    """一条失效的授权（服务端读的时候现算，不存库；设计 2026-12-11 §B1-1）。

    `model_retired` = 模型已下线（在回收站里，可恢复）；`model_missing` = 模型已不在；
    `view_missing` = 模型里没有这个视图了；`fields_missing` = 字段设置里有已删除的字段。
    失效条目保存时原样带回照样放行（只校验新加 / 改动的），由用户在编辑框里移除。"""

    model: str
    view: str
    status: GrantStatus
    missing_fields: list[str] = Field(default_factory=list)
    model_name: str = ""
    view_title: str = ""


class DataAccessGroupOut(BaseModel):
    id: str
    space_id: str
    name: str
    description: str
    members: list[PolicyMember]
    views: list[AccessGroupView]

    problems: list[AccessGrantProblem] = Field(default_factory=list)
    revision: int
    updated_by: str

    deployment_id: str | None = None


class DataAccessOverrideSave(BaseModel):
    """访问组列权限的个人覆盖（第三批 #10）：对（人, 模型编码, 视图）的替换式授权，
    取代该成员从各访问组得到的并集。`denied=True` 表示整个视图对该成员不可用。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    field_mode: Literal["all", "include", "exclude"] = "all"
    fields: list[_FIELD] = Field(default_factory=list, max_length=500)
    masked: list[_FIELD] = Field(default_factory=list, max_length=500)
    denied: bool = False
    expected_revision: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def _normalize_and_check(self) -> "DataAccessOverrideSave":
        if self.denied:
            self.field_mode = "all"
            self.fields = []
            self.masked = []
            return self
        self.fields = list(dict.fromkeys(self.fields))
        self.masked = list(dict.fromkeys(self.masked))
        if self.field_mode == "all":
            self.fields = []
        elif self.field_mode == "include" and not self.fields and not self.masked:
            raise ValueError("「只给这些字段」至少要选一个字段")
        if self.field_mode == "exclude" and set(self.masked) & set(self.fields):
            raise ValueError("同一个字段不能既隐藏又脱敏")
        if self.field_mode == "include":
            self.fields = [f for f in self.fields if f not in set(self.masked)]
            if not self.fields and not self.masked:
                raise ValueError("「只给这些字段」至少要选一个字段")
        return self


class DataAccessOverrideCreate(DataAccessOverrideSave):
    space_id: str = Field(min_length=1, max_length=36)
    user_id: str = Field(min_length=1, max_length=64)
    model: str = Field(min_length=1, max_length=128)
    view: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")


class DataAccessOverrideOut(BaseModel):
    id: str
    space_id: str
    user_id: str
    model: str
    view: str
    field_mode: Literal["all", "include", "exclude"] = "all"
    fields: list[_FIELD] = Field(default_factory=list)
    masked: list[_FIELD] = Field(default_factory=list)
    denied: bool = False
    revision: int
    updated_by: str
    deployment_id: str | None = None

    status: GrantStatus = "ok"
    missing_fields: list[str] = Field(default_factory=list)
    model_name: str = ""
    view_title: str = ""


class DataAccessOverrideDeleted(BaseModel):
    deployment_id: str | None = None


class EffectiveViewAccess(BaseModel):
    """某个成员在单个视图上的当前有效权限（服务端按访问组并集 + 个人覆盖替换计算）。"""

    view: str
    title: str = ""
    source: Literal["override", "groups", "none"]
    accessible: bool
    readable_fields: list[str] = Field(default_factory=list)
    masked_fields: list[str] = Field(default_factory=list)
    hidden_fields: list[str] = Field(default_factory=list)
    groups: list[str] = Field(default_factory=list)
    override_id: str | None = None

    group_accessible: bool | None = None
    group_readable_fields: list[str] | None = None
    group_masked_fields: list[str] | None = None


class EffectiveModelAccess(BaseModel):
    """某个成员在某个模型各对外视图上的当前有效权限（`GET /data-access-groups/effective`）。"""

    space_id: str
    user_id: str
    model: str
    has_override: bool = False
    synthetic_group: str | None = None
    view_access_enabled: bool = False
    views: list[EffectiveViewAccess] = Field(default_factory=list)


class AccessCatalogField(BaseModel):
    """访问组目录里视图的一个字段：对外名 + 中文名 / 说明 + 维度还是度量（界面按它分组）。"""

    name: str
    title: str = ""
    description: str = ""
    kind: Literal["dimension", "measure"]


class AccessCatalogView(BaseModel):
    view: str
    title: str = ""

    fields: list[str]

    members: list[AccessCatalogField] = Field(default_factory=list)


class AccessGroupSsoPeople(BaseModel):
    """访问组「按 SSO 组添加」：SSO 组里能加进名单的人（有平台账号、且是这个空间的成员），
    由界面一次性填进名单（`GET /data-access-groups/sso-people`）。不记组的引用，
    之后 SSO 组再变不跟着变；要持续跟随，把关联了这个 SSO 组的空间用户组加进访问组。"""

    user_ids: list[str]

    outside_space: int = 0

    without_account: int = 0


class AccessCatalogModel(BaseModel):
    """访问组编辑器能选的东西：空间里已上线的模型、它的对外视图和字段
    （`GET /data-access-groups/catalog`）。"""

    model: str
    name: str
    views: list[AccessCatalogView]

    view_access_enabled: bool = False


def choice_rules(choice: object) -> list[tuple[str, str]]:

    if not isinstance(choice, dict):
        return []
    if choice.get("policy_id") and choice.get("member"):
        return [(str(choice["policy_id"]), str(choice["member"]))]
    return [
        (str(rule["policy_id"]), str(rule["member"]))
        for rule in choice.get("rules") or []
        if isinstance(rule, dict) and rule.get("policy_id") and rule.get("member")
    ]


class OverrideBatchItem(BaseModel):
    """按人批量保存里的一个视图：`inherit` 恢复跟随访问组（删掉个人设置）、`set` 单独设置字段、
    `deny` 这个视图对他不可用。`expected_revision` 是打开时这条个人设置的版本，没有设置写 0。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    model: str = Field(min_length=1, max_length=128)
    view: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")
    action: Literal["inherit", "set", "deny"]
    field_mode: Literal["all", "include", "exclude"] = "all"
    fields: list[_FIELD] = Field(default_factory=list, max_length=500)
    masked: list[_FIELD] = Field(default_factory=list, max_length=500)
    expected_revision: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def _normalize(self) -> "OverrideBatchItem":

        if self.action == "set":
            n = DataAccessOverrideSave(
                field_mode=self.field_mode, fields=self.fields, masked=self.masked
            )
            self.field_mode, self.fields, self.masked = n.field_mode, n.fields, n.masked
        else:
            self.field_mode, self.fields, self.masked = "all", [], []
        return self


class OverrideBatch(BaseModel):
    """一个人在一个空间里的个人设置一次保存（单独调整抽屉）：一个事务、最多上线一次。"""

    model_config = ConfigDict(extra="forbid")
    space_id: str = Field(min_length=1, max_length=36)
    user_id: str = Field(min_length=1, max_length=64)
    items: list[OverrideBatchItem] = Field(default_factory=list, max_length=500)


class OverrideBatchResult(BaseModel):
    deployment_id: str | None = None
    overrides: list[DataAccessOverrideOut]
