from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from contracts.query import NativeQueryRequest
from contracts.row_policy import RowPolicyChoice
from contracts.semantic_model import PublishedSemanticView

CodeLevel = Literal["none", "view", "edit", "review", "admin"]
CODE_LEVELS: tuple[CodeLevel, ...] = ("none", "view", "edit", "review", "admin")

CODE_CAPABILITIES: dict[str, CodeLevel] = {
    "code.view": "view",
    "code.edit": "edit",
    "code.review": "review",
    "code.admin": "admin",
}
CodeChangeStatus = Literal["open", "review", "merged", "closed"]
CodeFileStatus = Literal["added", "modified", "deleted"]
CodeReviewState = Literal["approved", "changes_requested"]
Sha = str


class CodeInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CodeProtection(CodeInput):
    """main 的保护规则。三项都关时 main 不受保护：编写者可直接合并自己的变更。"""

    required_approvals: int = Field(default=1, ge=0, le=10)
    require_code_owner_review: bool = True
    allow_self_approval: bool = True

    always_confirm_reports: bool = False


class CodeRepoSummary(BaseModel):
    id: str
    space_id: str
    default_branch: str
    head: Sha
    level: CodeLevel
    protection: CodeProtection
    protected: bool

    apply_ready: bool = False
    apply_blocked_reason: str | None = None

    model_apply_ready: bool = False

    review_required: bool = False


class CodeTreeEntry(BaseModel):
    path: str
    blob: Sha | None

    status: CodeFileStatus | None = None

    uncommitted: bool = False


class CodeTree(BaseModel):
    commit: Sha
    files: list[CodeTreeEntry]


class CodeFile(BaseModel):
    path: str
    blob: Sha
    content: str
    uncommitted: bool = False


class AgentsObject(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: str = Field(min_length=1, max_length=32)
    code: str = Field(min_length=1, max_length=200)


class AgentsChainRequest(BaseModel):
    """取项目说明（`AGENTS.md`）链：按对象（平台解析出它的资源目录）或直接按目录；根目录那份总在。"""

    model_config = ConfigDict(extra="forbid")

    objects: list[AgentsObject] = Field(default_factory=list, max_length=50)
    directories: list[str] = Field(default_factory=list, max_length=20)


class AgentsFile(BaseModel):
    path: str
    content: str
    blob: Sha

    truncated: bool = False


class AgentsChain(BaseModel):
    """读的是当前查看环境已部署的提交；没部署过 `commit` 是 null、没有文件。
    根目录在前，越往下越具体。
    `truncated`：合计超过上限，后面的没给。"""

    commit: Sha | None
    files: list[AgentsFile]
    truncated: bool = False


class SpaceSkill(BaseModel):
    """空间仓库里的一份技能：`skills/<名字>.md` 或 `skills/<名字>/SKILL.md`。
    `name` / `description` 取自文件开头的 frontmatter（没写名字用文件 / 目录名，没写说明是空串）；
    `text` 是 frontmatter 之后的正文。`truncated`：正文超过单份上限，或合计放不下，
    `text` 只是前一段（可能为空）。"""

    path: str
    name: str
    description: str
    text: str
    truncated: bool


class SpaceSkills(BaseModel):
    """读的是当前查看环境已部署的提交；没部署过 `commit` 是 null、没有技能。按路径排序。
    形状由 agent 库消费（助手把它并进技能目录），改字段要两边一起改。"""

    commit: Sha | None
    skills: list[SpaceSkill]


class SpaceReadme(BaseModel):
    """空间说明：仓库根目录 `README.md`，读当前查看环境已部署的提交；没部署过 `commit` 是 null。
    `content` 里的 `report:<种类>/<编码>` 链接已换成 `/reports?file=<编号>`，找不到的只留文字。
    `truncated`：超过上限，只给了前一段。"""

    commit: Sha | None
    content: str
    truncated: bool = False


class CodeCommitInfo(BaseModel):
    sha: Sha
    parents: list[Sha]
    author: str
    message: str
    time: datetime


class CodeFileChange(BaseModel):
    path: str
    status: CodeFileStatus
    uncommitted: bool = False


class CodeCommitDetail(CodeCommitInfo):
    changes: list[CodeFileChange]


class CodeDiffFile(BaseModel):
    path: str
    status: CodeFileStatus | None
    original: str | None
    modified: str | None


class CodeReview(BaseModel):
    reviewer_id: str
    state: CodeReviewState
    commit: Sha
    comment: str
    created_at: datetime

    current: bool


class CodeMergeability(BaseModel):
    can_merge: bool
    reasons: list[str]
    approvals: int
    required_approvals: int

    owners_missing: list[str]
    conflicts_with_main: list[str]


class CodeChangeSummary(BaseModel):
    id: str
    title: str
    status: CodeChangeStatus
    created_by: str
    created_at: datetime
    updated_at: datetime
    head: Sha
    pending_files: int

    conflicts: list[str]
    updating: bool

    external_url: str | None = None

    origin: Literal["manual", "draft"] = "manual"


class CodeChangedResource(BaseModel):
    """发布前的改动清单里的一项。

    `kind == "file"` 是不属于任何资源的普通文件（`code` 和 `name` 都是路径）。"""

    kind: str
    code: str
    name: str
    status: Literal["added", "modified", "deleted"]


class CodeReturned(BaseModel):
    """审批人退回时留下的话（草稿回到申请人手里，`by_name` 查不到人名时是用户编码）。"""

    by: str
    by_name: str
    comment: str
    at: datetime


class CodeDraft(BaseModel):
    """我的草稿（草稿与发布）：编辑页读写的那份变更。

    `review` = 已申请发布、等批准，仍是同一份草稿。
    `returned`：草稿是 `open`、最近一条评审是“退回”、而且退回的就是现在这个头时才有值；
    申请人改过内容再申请（头变了）、或重新进入 `review` 之后就没有了。"""

    id: str
    status: Literal["open", "review"]
    head: Sha
    updated_at: datetime

    changed: int
    returned: CodeReturned | None = None

    items: list[CodeChangedResource] = Field(default_factory=list)


class CodePublishRequest(BaseModel):
    """发布草稿：发布说明可不写，不写就按改动的资源自动生成。"""

    model_config = ConfigDict(extra="forbid")
    note: str = Field(default="", max_length=200)

    ask_admin: bool = False


class CodeRestoreResult(BaseModel):
    """“撤销这次发布”的结果：已经把发布之前的内容放进了我的草稿（还没发布）。

    `restored`：恢复进草稿的资源 / 文件，状态相对**现在的线上**——那次发布新增的现在是 `deleted`，
    删掉的现在是 `added`，修改的还是 `modified`；`skipped`：那次发布之后又被改过、没有恢复的
    （状态沿用那次发布里的，不去覆盖别人之后的修改）。"""

    draft: CodeDraft
    restored: list[CodeChangedResource]
    skipped: list[CodeChangedResource]


class CodeStaleResource(BaseModel):
    """主线上在草稿的基线之后被别人改过的资源。`also_edited`：我的草稿也改了它（同步时可能要选）。"""

    kind: str
    code: str
    name: str
    status: Literal["added", "modified", "deleted"]
    changed_by: str
    changed_by_name: str
    changed_at: datetime
    also_edited: bool


class CodeStaleness(BaseModel):
    """草稿过期了没有：`stale` 为空就是基线已经是最新的。`main` 是此刻的主线提交。"""

    stale: list[CodeStaleResource]
    main: Sha


class CodeConflictItem(BaseModel):
    """同步最新时两边都改了的一处，要用户选“我的 / 最新的”。

    `key` 稳定（路径 + `::` + 文件内的位置），`label` 是给人看的位置（文件级冲突为空）；
    `mine` / `latest` 是展示用的字符串，那一边没有（被删了）就是 `None`。
    `type`：`value` 同一处两边改成不同的值；`file_deleted` 一边删了文件、一边改了它；
    `text` 文本按行合并有冲突（只能整份选一边）。"""

    key: str
    kind: str
    code: str
    name: str
    path: str
    label: str
    type: Literal["value", "file_deleted", "text"]
    mine: str | None = None
    latest: str | None = None


class CodeSyncRequest(BaseModel):
    """同步最新：`choices` 是用户对冲突项的选择（`key` → `mine` / `latest`）；
    `main` 是他看到冲突时的主线提交，主线又动了就不应用选择、重新返回冲突。"""

    model_config = ConfigDict(extra="forbid")
    choices: dict[str, Literal["mine", "latest"]] = Field(default_factory=dict)
    main: Sha | None = None


class CodeSyncResult(BaseModel):
    """`up_to_date` 已经是最新；`merged` 已同步（`brought_in` 是带进来的资源）；
    `conflicts` 有两边都改了的地方，草稿没动，等用户选。"""

    state: Literal["up_to_date", "merged", "conflicts"]
    conflicts: list[CodeConflictItem] = Field(default_factory=list)
    main: Sha
    brought_in: list[CodeChangedResource] = Field(default_factory=list)
    draft: CodeDraft


class CodePresenceBeat(BaseModel):
    """编辑页的心跳：我此刻打开了这个资源。"""

    model_config = ConfigDict(extra="forbid")
    kind: str = Field(min_length=1, max_length=16)
    code: str = Field(min_length=1, max_length=128)


class CodePresenceUser(BaseModel):
    user_id: str
    user_name: str
    last_seen_at: datetime


class CodePresence(BaseModel):
    """此刻（90 秒内）还有谁也打开了这个资源，不含自己。只是提示，不影响任何保存 / 发布。"""

    others: list[CodePresenceUser] = Field(default_factory=list)


class CodeCleanupRequest(BaseModel):
    """清理长期没动过的手动变更（“高级”里用）：N 天没更新、没有未提交保存的才关。"""

    model_config = ConfigDict(extra="forbid")
    days: int = Field(default=30, ge=1, le=3650)


class CodeCleanupResult(BaseModel):
    closed: int


class CodePublishDecision(BaseModel):
    """批准并发布：批准意见可不写。"""

    model_config = ConfigDict(extra="forbid")
    comment: str = Field(default="", max_length=500)


class CodeReturnRequest(BaseModel):
    """退回修改：必须写原因，申请人在草稿条里看到。"""

    model_config = ConfigDict(extra="forbid")
    comment: str = Field(min_length=1, max_length=500)


class CodePublishBlocker(BaseModel):
    """不能发布的原因（结构化：前端按类别写文案，不解析字符串）。"""

    kind: Literal["empty", "conflict", "error", "needs_admin", "row_policy"]
    message: str
    paths: list[str] = Field(default_factory=list)


class CodePublishRequestItem(BaseModel):
    """“待我批准”里的一条发布申请。

    `changed` 只看提交上来的头；`stale_work` = 申请之后又保存、还没提交的文件数，大于 0 时审批人
    不能批准（要申请人重新申请）；`my_review` 只看当前头上我的最新一条评审，头变了就是 `none`。"""

    id: str
    title: str
    created_by: str
    created_by_name: str
    updated_at: datetime
    changed: int
    stale_work: int
    my_review: Literal["none", "approved", "changes_requested"]


class CodePublishOutcome(BaseModel):
    """申请人的结果提示：我的草稿被别人批准并发布了。"""

    id: str
    title: str
    merged_by: str
    merged_by_name: str
    merged_at: datetime


class CodePublishResult(BaseModel):
    """`published` = 已合并，部署随后进行（`deployment_id` 为空表示还没排上，之后会追上）；
    `awaiting_approval` = 已申请发布，等有批准权的人；`blocked` = 有阻断项，草稿原样没动。"""

    state: Literal["published", "awaiting_approval", "blocked"]
    blockers: list[CodePublishBlocker] = Field(default_factory=list)
    merge_commit: Sha | None = None
    deployment_id: str | None = None

    needs_admin: bool = False


class CodeChangeDetail(CodeChangeSummary):
    description: str
    contributors: list[str]
    reviews: list[CodeReview]
    changes: list[CodeFileChange]
    mergeability: CodeMergeability
    merge_commit: Sha | None


class CodeChangeCreate(CodeInput):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=10000)


class CodeChangeUpdate(CodeInput):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=10000)


class CodeFileSave(CodeInput):
    """`expected_blob` 是打开文件时看到的版本（新文件为空）。和服务器当前版本对不上即 409，
    客户端保留文本——两个人在同一个变更里改同一个文件时，后保存的人不会悄悄覆盖前一个。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)
    path: str = Field(min_length=1, max_length=400)
    content: str = Field(max_length=2 * 1024 * 1024)
    expected_blob: Sha | None = None


class CodeCommitRequest(CodeInput):
    message: str = Field(default="", max_length=10000)


class CodeReviewCreate(CodeInput):
    state: CodeReviewState
    comment: str = Field(default="", max_length=10000)


CodeResourceKind = Literal[
    "dataset",
    "model",
    "chart",
    "dashboard",
    "dataapp",
    "graphic",
    "perspective",
    "table",
    "workflow",
    "script",
]
CodeIssueSeverity = Literal["error", "warning"]


class CodeObjectRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: CodeResourceKind
    code: str = Field(min_length=1, max_length=200)


class CodeObjectsStatusRequest(BaseModel):
    """按（种类, 编码）批量问对象现在还在不在（AI 助手标失效的记忆绑定、对话里的旧图用）。"""

    model_config = ConfigDict(extra="forbid")

    objects: list[CodeObjectRef] = Field(min_length=1, max_length=50)


class CodeObjectStatus(BaseModel):
    """`ok` 在线；`retired` 已下线（模型在回收站里，可恢复）；`missing` 不存在 **或你看不到**
    （两者不区分，不泄露存在性）。只看生产环境：模型看生产投影，其余看生产已部署的提交。"""

    kind: CodeResourceKind
    code: str
    status: Literal["ok", "retired", "missing"]


class CodeIssue(BaseModel):
    path: str
    message: str
    severity: CodeIssueSeverity


class CodeCheck(BaseModel):
    issues: list[CodeIssue]


CodeReportKind = Literal["chart", "dashboard", "dataapp", "graphic", "perspective"]


class CodeApplyItem(BaseModel):
    """一次应用里的一份报表（版本管理 P2a）。

    `op`：save = 新建或修改（带 `definition`）；delete = 删除；
    move = 挪到别的目录（带 `parent`）；新建时 `directory` 是它的资源目录。
    `base` 是读到它时的文件（新建为空），和保存同一套基线检查。"""

    model_config = ConfigDict(extra="forbid")

    kind: (
        CodeReportKind
        | Literal["model", "dataset", "workflow", "table", "script", "doc", "metrics"]
    )
    code: str = Field(min_length=1, max_length=100)
    op: Literal["save", "delete", "move"] = "save"
    definition: dict[str, Any] | None = None
    name: str | None = Field(default=None, max_length=200)
    directory: str | None = Field(default=None, max_length=500)

    parent: str | None = Field(default=None, max_length=380)
    base: dict[str, str] = Field(default_factory=dict)

    recreated: list[str] = Field(default_factory=list, max_length=200)


class CodeApplyRequest(BaseModel):
    """报表应用（版本管理 P2a，`POST /spaces/{sid}/code/apply`）。

    `idempotency_key`：同一次点击的重试都带同一个，同一个人同一个键只会应用一次。
    `discard_draft`：我的草稿里改过其中的报表时，先把它们在草稿里恢复成线上的样子。"""

    model_config = ConfigDict(extra="forbid")
    idempotency_key: str = Field(min_length=1, max_length=64)
    note: str = Field(default="", max_length=500)
    items: list[CodeApplyItem] = Field(min_length=1, max_length=20)
    discard_draft: bool = False

    check_id: str | None = Field(default=None, max_length=64)

    confirm_recreated: bool = False

    followers: list[CodeApplyItem] = Field(default_factory=list, max_length=200)

    with_reports: list[CodeApplyItem] = Field(default_factory=list, max_length=20)

    with_datasets: list[str] = Field(default_factory=list, max_length=20)


class CodeStashSave(BaseModel):
    """写编辑暂存（P2b，`PUT /code/stash/{kind}/{code}`）。

    `expected_revision`：上次读到 / 写成的版本号；没有暂存时不带（为空）。和服务端那份对不上 →
    409 `STASH_CONFLICT`，服务端那份不变、随错误返回（`params.stash`）——另一个标签页写过了。"""

    model_config = ConfigDict(extra="forbid")
    definition: dict[str, Any]
    base: dict[str, str] = Field(default_factory=dict)
    expected_revision: int | None = None


class CodeStash(BaseModel):
    """我的一份编辑暂存：不进 Git，只有自己读得到。
    `base` 是开始编辑时的线上文件（应用时作为基线）。"""

    kind: CodeResourceKind
    code: str
    definition: dict[str, Any]
    base: dict[str, str]
    revision: int
    updated_at: datetime


class CodeRowPolicyCandidate(BaseModel):
    """编辑暂存里新建、还没上线过的模型（`GET /code/row-policy-candidates`）：
    部署页「模型的数据权限」据此给它先选好行权限。只有编码、名字和作者，不带定义（暂存是作者自己的）。"""

    code: str
    name: str
    user_id: str


class CodeApplyCheckRequest(BaseModel):
    """模型应用前的检查（P2b，`POST /spaces/{sid}/code/apply/check`）：只读，不写任何东西。"""

    model_config = ConfigDict(extra="forbid")
    items: list[CodeApplyItem] = Field(min_length=1, max_length=1)

    followers: list[CodeApplyItem] = Field(default_factory=list, max_length=200)

    with_reports: list[CodeApplyItem] = Field(default_factory=list, max_length=20)

    with_datasets: list[str] = Field(default_factory=list, max_length=20)


class CodeRename(BaseModel):
    """一条报表要跟着改的改名（P3，`renames.ModelRenames.report_renames`）：`view` = 视图改名
    （`old` / `new` 是视图名，`explore` 是旧 explore 名），`field` = 字段编号改名（带视图前缀，
    时间维度每个粒度一条）。浏览器按顺序套给上游 rename.ts。"""

    explore: str
    type: Literal["field", "view"]
    old: str
    new: str


class CodeFollow(BaseModel):
    """改名会影响、要跟着改的本空间资源（P3）。模型应用：用到这个模型的报表——浏览器读出来改写，
    改了的作为 followers 送回（`included` = 这次请求里带了它）；数据集应用：绑这张表的模型，
    由服务端改写 SQL（`auto`），`changes` 是改了哪些（“amt → amount”）；`removed` 是因为列没了、
    又没有任何地方在用而跟着删掉的成员（“表.成员”：语义层随数据集的列更新）。"""

    kind: str
    code: str
    name: str = ""
    included: bool = False
    auto: bool = False
    changes: list[str] = Field(default_factory=list)
    removed: list[str] = Field(default_factory=list)


class CodeImpactReport(BaseModel):
    """一份会被这次模型改动弄坏（或受“删了又建”影响）的报表，只出现调用者看得见的空间里的。

    本空间的 `id` 是资源编码，别的空间的是报表库条目编号；
    `problems` 是逐条原因，`fields` 是涉及的字段编号。"""

    space_id: str
    space_name: str
    same_space: bool
    kind: str
    id: str
    name: str
    problems: list[str]
    fields: list[str] = Field(default_factory=list)


class CodeFailureIssue(BaseModel):
    """失败的一条具体问题（界面按树展示：资源 → 资源里的位置 → 问题）。

    以前这些问题被拼成一串「；」隔开的文字塞进 `error`，几十处问题时整屏的 tooltip 没法读
    （比如数据集去掉几十列、上线时模型编译失败）。`error` 现在只留一句摘要。"""

    resource_kind: str
    resource_code: str
    resource_name: str = ""

    path: list[str] = Field(default_factory=list)
    code: str = ""
    message: str
    severity: Literal["error", "warning", "info"] = "error"

    views: list[str] = Field(default_factory=list)


class CodeApplyBlocker(BaseModel):
    """不能应用的原因。`recreated` 是唯一能确认后照样应用的一类（`confirm_recreated`）。"""

    kind: Literal[
        "row_policy", "needs_admin", "breaks_reports", "recreated", "invalid", "rename_unfollowed"
    ]
    message: str
    paths: list[str] = Field(default_factory=list)

    issues: list[CodeFailureIssue] = Field(default_factory=list)


class CodeDependentMetric(BaseModel):
    id: str
    code: str
    name: str
    status: str


class CodeDependentAccess(BaseModel):
    kind: Literal["group", "override"]
    id: str
    name: str
    view: str


class CodeModelUsage(BaseModel):
    """近 `days` 天经后端的取数（query_log，只出聚合：次数、人数、按渠道分；不出谁查了什么）。
    渠道 web 平台页面 / api 个人访问令牌 / mcp 外部 AI 客户端 / assistant 平台助手
    / unknown 老记录；
    PG 端口不经后端，不在这里。"""

    days: int
    total: int = 0
    actors: int = 0
    last_at: datetime | None = None
    by_channel: dict[str, int] = Field(default_factory=dict)


class CodeDependents(BaseModel):
    """一个模型被什么用着（设计 2026-12-11 §B2-1）：应用 / 删除前一次看全。

    报表只给份数（会坏的那几份另在 `broken` 里点名）；访问组、个人设置、行权限选择只算本空间的。"""

    reports: int = 0
    report_spaces: int = 0
    access: list[CodeDependentAccess] = Field(default_factory=list)
    row_policy_environments: list[str] = Field(default_factory=list)
    metrics: list[CodeDependentMetric] = Field(default_factory=list)
    usage: CodeModelUsage | None = None


class CodeAccessRef(BaseModel):
    """模型应用会影响到的访问组 / 个人设置（设计 2026-12-11 §B1-7、§B1-8，只提醒不阻断）。

    `reason`：`model_deleted` / `view_deleted` / `fields_deleted`（`fields` 列出删掉的）
    = 上线后这条授权失效；
    `renamed` = 视图或字段改了名，上线时跟着改（`to_view`、`to_fields` 旧名 → 新名）。
    `kind=override` 时 `name` 是这个人的名字。"""

    kind: Literal["group", "override"]
    id: str
    name: str
    view: str
    reason: Literal["model_deleted", "view_deleted", "fields_deleted", "renamed"]
    fields: list[str] = Field(default_factory=list)
    to_view: str | None = None
    to_fields: dict[str, str] = Field(default_factory=dict)


class CodeRetireDataset(BaseModel):
    """删模型时可以一起下线的数据集：本空间里只有这个模型用它（仓库里没有别的模型、数据集、报表引用）。
    `blocked` 非空 = 还有别的东西钉着它的数据版本（说出是谁），这次不能一起下线；
    `included` = 这次请求里勾上了。"""

    code: str
    name: str
    included: bool = False
    blocked: list[str] = Field(default_factory=list)


class CodeApplyCheck(BaseModel):
    """模型应用前的检查结果（确认框的数据）。

    `broken` / `hidden_broken`：会坏的报表——看得见的列出来，看不见的空间里的只给个数，
    不返回任何名字；`recreated` / `hidden_recreated` 同理（删了又建的同名成员有报表在用）。
    `using` 是全租户里用到这个模型的
    报表份数（含看不见的）。`check_id` 由基线提交、请求内容和结果算出：任何一样变了就变。"""

    check_id: str
    base_commit: Sha
    blockers: list[CodeApplyBlocker]
    broken: list[CodeImpactReport]
    hidden_broken: int = 0
    recreated: list[CodeImpactReport] = Field(default_factory=list)
    hidden_recreated: int = 0
    using: int = 0

    renames: list[CodeRename] = Field(default_factory=list)
    follow: list[CodeFollow] = Field(default_factory=list)

    access_refs: list[CodeAccessRef] = Field(default_factory=list)

    dependents: CodeDependents | None = None

    retire_datasets: list[CodeRetireDataset] = Field(default_factory=list)

    warnings: list[str] = Field(default_factory=list)


class CodeCopyRequest(BaseModel):
    """复制语义模型 / 数据集（版本管理 P5，`POST /code/copy/check` 与 `/code/copy`）。

    `to`：副本的编码（空 = `原编码_copy`，占用了顺延）；模型才看 `with_datasets`
    （它绑的本空间数据集一起复制、副本改绑副本）和 `with_reports`
    （本空间直接用到它的图表 / 看板一起复制、改指副本）。
    复制时带 `idempotency_key` 和检查拿到的 `check_id`。"""

    model_config = ConfigDict(extra="forbid")
    kind: Literal["model", "dataset"]
    code: str = Field(min_length=1, max_length=100)
    to: str | None = Field(default=None, max_length=100)
    with_datasets: bool = False
    with_reports: bool = False
    note: str = Field(default="", max_length=500)
    idempotency_key: str | None = Field(default=None, max_length=64)
    check_id: str | None = Field(default=None, max_length=64)


class CodeCopyItem(BaseModel):
    """会复制的一份：原来的（种类, 编码）→ 副本编码、副本目录。"""

    kind: str
    code: str
    to: str
    directory: str


class CodeCopyCheck(BaseModel):
    """复制前的检查（确认框）：会复制哪些、哪些表带首版数据（`数据集.表`）、副本模型仍共享的数据集、阻断项。"""

    check_id: str
    base_commit: Sha
    blockers: list[CodeApplyBlocker]
    copies: list[CodeCopyItem]
    shared_datasets: list[str] = Field(default_factory=list)
    copied_tables: list[str] = Field(default_factory=list)


class CodeCopySource(BaseModel):
    """副本的来源（编辑页“复制自…”横幅）：原编码、复制时主线的提交、那次应用。"""

    kind: str
    code: str
    source_code: str
    source_commit: str
    apply_id: str
    created_by: str
    created_at: datetime


class CodeApplyResource(BaseModel):
    kind: str
    code: str
    op: Literal["save", "delete", "move"]

    follow: bool = False

    copy_of: str | None = None

    name: str = ""


class CodeApplyAhead(BaseModel):
    """排在一次模型应用前面的：环境里正在跑的那单部署（`deployment`），或更早排队的模型应用（`apply`）。
    `title`：应用的说明 / 部署那个提交的说明首行。"""

    type: Literal["deployment", "apply"]
    id: str
    title: str
    created_by_name: str = ""


class CodeApplyProgress(BaseModel):
    """在途模型应用走到哪了（P2b）：`waiting` 排在别人后面（`ahead` 按先后，最多 5 项，
    `ahead_total` 是全部）；
    `compiling` 它那一单部署在编译 / 构建 / 准备模型；`switching` 在切换上线。"""

    stage: Literal["waiting", "compiling", "switching"]
    ahead: list[CodeApplyAhead] = []
    ahead_total: int = 0


class CodeApplyRecord(BaseModel):
    """一次应用的记录。

    `environment_commit` 为空 = 报表已经生效，但空间里还有一次发布在上线，
    环境整体还没到这个提交。
    模型应用（P2b）是异步的：`queued`（排队，`deployment_id` 为空 = 还在等环境空出来）→ `building`
    （它那一单部署在编译 / 切换）→ `applied` / `failed` / `stale`（上线前别人改了同一份内容）。
    排队期间主线不动，`candidate_commit` 是候选提交；生效时主线和环境在同一个事务里切到它。"""

    id: str

    state: Literal[
        "checked",
        "queued",
        "building",
        "applied",
        "failed",
        "stale",
        "pending_review",
        "approved",
        "returned",
        "withdrawn",
    ]
    base_commit: Sha
    candidate_commit: Sha | None = None
    environment_commit: Sha | None = None
    resources: list[CodeApplyResource]

    title: str = ""
    note: str = ""
    error: str = ""
    created_by: str
    created_by_name: str = ""
    created_at: datetime
    finished_at: datetime | None = None
    deployment_id: str | None = None

    progress: CodeApplyProgress | None = None

    issues: list[CodeFailureIssue] = Field(default_factory=list)

    approved_by: str | None = None
    result_id: str | None = None

    request: dict[str, Any] | None = None


class CodeApplyDecision(BaseModel):
    """审批人批准 / 退回一次提交审批（P2c-5 Task 1）。退回时 `comment` 是给申请人的原因。"""

    model_config = ConfigDict(extra="forbid")
    comment: str = Field(default="", max_length=500)

    check_id: str | None = Field(default=None, max_length=64)


class CodeDraftDiscard(BaseModel):
    """只放弃我的草稿里这几份报表的修改（报表编辑页的横幅，P2a）：恢复成草稿起点的样子，别的修改不动。"""

    model_config = ConfigDict(extra="forbid")
    resources: list[CodeApplyResource] = Field(min_length=1, max_length=20)


class CodeRevertRequest(BaseModel):
    """撤销这次应用。`discard_draft` 同应用：我的草稿里改过这些报表时，先在草稿里恢复它们。"""

    model_config = ConfigDict(extra="forbid")
    discard_draft: bool = False


class CodeRevertResult(BaseModel):
    """撤销的结果：`record` 是撤销本身这次应用；`skipped` 是之后又被改过、没有恢复的报表。"""

    record: CodeApplyRecord
    skipped: list[CodeApplyResource]


CodeProblemType = Literal[
    "model",
    "dimension",
    "metric",
    "custom_metric",
    "filter",
    "sorting",
    "chart",
    "binding",
    "definition",
    "duplicate_field",
]


class CodeProblem(BaseModel):
    """问题清单的一条（版本管理 spec §6.1）：哪个资源、哪一处、引用了什么找不到。

    `error_type` 照 Lightdash `ValidationErrorType` 取我们用得上的：model（模型 / 视图不在）、
    dimension / metric（维度 / 度量不在）、custom_metric（自定义指标的基础字段不在）、filter（筛选
    的字段不在）、sorting（排序的字段不在）、chart（看板引用的图表不在或本身有问题）、binding
    （模型 / 透视表绑的数据集表不在）、definition（定义本身解码出错）、duplicate_field（同一视图里
    两个字段拼出了同一个字段编号，报表引用它取到哪一个不确定）。

    `file` + `pointer` 是给程序定位的（P4 修复用）：资源目录里的哪个文件、文件内容里的 JSON Pointer
    （如 `chart.yaml` 的 `/config/metricQuery/filters/dimensions/and/1/target/fieldId`）；整份资源的
    问题两者可能为空。`problem_id` 由（种类、编码、文件、位置、类型、字段）算出，
    同一个问题每次检查都一样。"""

    kind: CodeResourceKind
    code: str
    name: str
    error_type: CodeProblemType

    location: str

    field: str | None = None
    table: str | None = None
    message: str
    severity: CodeIssueSeverity = "error"
    file: str = ""
    pointer: str = ""
    problem_id: str = ""

    explore: str | None = None

    suggestion: str | None = None
    suggestion_label: str = ""


class CodeAccessProblem(BaseModel):
    """数据权限里的失效引用（设计 2026-12-11 §B2-4、§B2-6）：访问组 / 个人设置（`id` 是账号编号、
    `name` 是他的名字）/
    生产环境行权限选择（`kind=row_policy`，`id` 是模型编码）指着下线 / 删除的模型、视图、字段。
    在空间设置的「数据权限」里移除。"""

    kind: Literal["group", "override", "row_policy"]
    id: str
    name: str
    model: str
    view: str = ""
    status: Literal["model_retired", "model_missing", "view_missing", "fields_missing"]
    missing_fields: list[str] = Field(default_factory=list)
    model_name: str = ""
    view_title: str = ""


class CodeProblems(BaseModel):
    """问题清单。检查的是 `environment` 环境**已部署的提交** `checked_commit`（线上的样子）；
    还没部署过时为 None、清单为空。`access` 不看提交：按现在的访问组和线上模型算。"""

    problems: list[CodeProblem]
    access: list[CodeAccessProblem] = Field(default_factory=list)
    checked_at: datetime
    checked_commit: str | None = None
    environment: str = "production"


class CodeResource(BaseModel):
    kind: CodeResourceKind
    code: str

    directory: str
    name: str
    errors: int
    warnings: int


class CodeResourceDocument(BaseModel):
    kind: CodeResourceKind
    code: str
    directory: str
    name: str

    files: dict[str, Sha]

    definition: dict[str, Any] | None
    issues: list[CodeIssue]


class CodeResourceSave(CodeInput):
    """`base` 是读到资源时的 `files`；新建资源传空。和服务器当前不一致即 409。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)
    definition: dict[str, Any]
    base: dict[str, Sha] = Field(default_factory=dict)

    name: str | None = Field(default=None, min_length=1, max_length=200)

    directory: str | None = Field(default=None, max_length=400)


class CodeResourceMove(CodeInput):
    """报表换目录（目录页里的「移动」）：资源目录挪到 `parent` 下，编码不变、引用不用改。
    `parent` 是相对仓库根的目录，空 = 根目录；部署后报表进对应的文件夹。"""

    parent: str = Field(default="", max_length=380)


class CodeResourceDelete(CodeInput):
    """删除整个资源目录。`base` 同保存：读到资源时的 `files`，和服务器当前不一致即 409。"""

    base: dict[str, Sha]


CodeDeploymentKind = Literal["deploy", "refresh"]

CodeDeploymentStatus = Literal["pending", "queued", "running", "succeeded", "failed", "cancelled"]


class CodeDeploymentSummary(BaseModel):
    id: str
    commit: Sha
    kind: CodeDeploymentKind
    status: CodeDeploymentStatus

    phase: str
    error: str
    created_by: str
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    approved_by: str | None = None

    issues: list[CodeFailureIssue] = Field(default_factory=list)

    error_hidden: bool = False


class CodePublication(BaseModel):
    """发布之后上没上线：生产环境部署的提交等于或包含这次合并的提交才算 `live`。"""

    merged: bool
    merge_commit: Sha | None
    live: bool
    deployment: CodeDeploymentSummary | None


class CodePublishRecord(BaseModel):
    """发布记录里的一条：已合并的变更。`id` 是变更编号（“撤销这次发布”用它）。

    `changes` 最多 8 项（资源级：种类、编码、名称、新增 / 修改 / 删除；
    整个资源被删的，名称取删除之前的），
    `changed_total` 是全部项数；`live` 与 `CodePublication.live` 同一个判断：
    部署成功了但上线状态没追上不算。"""

    id: str
    title: str
    created_by: str
    created_by_name: str
    merged_by: str
    merged_by_name: str
    merged_at: datetime
    merge_commit: Sha
    changes: list[CodeChangedResource]
    changed_total: int
    live: bool
    deployment: CodeDeploymentSummary | None = None


class CodeActivityItem(BaseModel):
    """活动记录里的一条（版本管理 spec §8：应用和发布一条时间线，可按资源筛选）。

    `type = "apply"` 时 `apply` 有值（报表应用，P2a 起；模型应用 P2b 起，含排队中 / 上线中的，
    所有人都看得到；`failed` / `stale` 只给发起人自己）；
    `type = "publish"` 时 `publish` 有值（草稿发布）。
    `changes` 最多 8 项，`changed_total` 是全部项数。"""

    type: Literal["apply", "publish"]
    id: str
    title: str
    created_by: str
    created_by_name: str
    at: datetime
    changes: list[CodeChangedResource]
    changed_total: int
    apply: CodeApplyRecord | None = None
    publish: CodePublishRecord | None = None


class CodeDeploymentLog(BaseModel):
    at: datetime
    message: str


class CodeDeploymentPhaseTiming(BaseModel):
    """部署一个阶段的耗时（版本管理 P2b 先量再改）。

    `work`：这一步实际干活的秒数（跨多轮推进累加）；`wall`：从进入这个阶段到离开的秒数，
    含“等下一轮推进”“等构建 / 副本”。还没离开的阶段 `wall` 为空。"""

    work: float
    wall: float | None = None


class CodeDeploymentDetail(CodeDeploymentSummary):
    log: list[CodeDeploymentLog]

    timings: dict[str, CodeDeploymentPhaseTiming] = {}

    model_compile: dict[str, float] = {}


class CodeEnvironmentOut(BaseModel):
    id: str
    name: str
    auto_deploy: bool

    connections: dict[str, str]

    uploads: dict[str, str]

    row_policies: dict[str, RowPolicyChoice]
    deployed_commit: Sha | None
    deployment: CodeDeploymentSummary | None
    active: CodeDeploymentSummary | None

    refresh_cron: str | None

    approvers: list[str] = Field(default_factory=list)
    separate_author: bool = False

    pending: CodeDeploymentSummary | None = None
    revision: int

    inherit: bool = True

    row_policy_production: list[str] | None = None

    row_policy_ineffective: list[str] | None = None


class CodeEnvironmentCreate(CodeInput):
    """按需加的命名环境（"测试"等，多租户方案 §4.4）：部署到它不碰生产的任何一行投影。"""

    name: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,31}$")
    inherit: bool = True


class CodeEnvironmentSave(CodeInput):
    auto_deploy: bool = True
    connections: dict[str, str] = Field(default_factory=dict, max_length=200)
    uploads: dict[str, str] = Field(default_factory=dict, max_length=2000)
    row_policies: dict[str, RowPolicyChoice] = Field(default_factory=dict, max_length=500)
    refresh_cron: str | None = Field(default=None, max_length=100)

    approvers: list[str] | None = Field(default=None, max_length=50)
    separate_author: bool | None = None
    expected_revision: int = Field(ge=1)


class CodeUploadMapping(CodeInput):
    """把一份上传登记成数据集表的来源（`PUT /environments/{name}/uploads`）。
    `key` 同环境上传映射的键。"""

    key: str = Field(min_length=1, max_length=300)
    upload_id: str = Field(min_length=1, max_length=64)


class CodeRowPolicyMapping(CodeInput):
    """只改模型的数据范围（`PUT /environments/{name}/row-policies`）：整份换掉环境里的
    `row_policies`，不碰连接映射、上传映射、审批人这些要仓库管理员的设置。
    模型编码 → 选的规则 + 被筛成员，或标不受限。"""

    row_policies: dict[str, RowPolicyChoice] = Field(default_factory=dict, max_length=500)
    expected_revision: int = Field(ge=1)

    deploy: bool = False


class CodeRowPolicySaved(CodeEnvironmentOut):
    """`PUT /environments/{name}/row-policies` 的回复：环境 + 这次保存排的部署。

    `deployment_id` 空 = 没排部署：没要求（`deploy` 为假），或 `deploy_skipped` 写明原因——
    `never_deployed` 环境还没上线过、没有已上线的提交可重放（第一次部署会带上这个选择）；
    `protected` 受保护环境上线要审批人批准，`rowpolicy.bind` 不能代替、也不能顶掉别人
    等批准的那一单，只保存、走原来的审批流程。"""

    deployment_id: str | None = None
    deploy_skipped: Literal["never_deployed", "protected"] | None = None


class CodeRefreshSchedule(CodeInput):
    """只改定时刷新（数据集执行下放到空间权限）：空 = 关掉。"""

    refresh_cron: str | None = Field(default=None, max_length=100)
    expected_revision: int = Field(ge=1)


class CodeDeploymentRequest(CodeInput):
    commit: Sha | None = Field(default=None, pattern=r"^[0-9a-f]{40}$")
    kind: CodeDeploymentKind = "deploy"


class CodePreviewModel(BaseModel):
    """变更里的模型编译成的预览产物：钉生产已上线的数据版本（变更里做过预览构建的数据集用
    预览构建的那一版），用环境的行权限选择。"""

    artifact_id: str
    model: str
    views: list[str]
    members: list[PublishedSemanticView]
    timezone: str
    snapshot_set_id: str


CodeRowCoverageStatus = Literal[
    "ok", "unreachable", "unrestricted", "unset", "error", "nothing_to_check"
]


class CodeRowCoverageView(BaseModel):
    view: str
    status: CodeRowCoverageStatus

    policy_name: str | None = None
    member: str | None = None

    unreachable_tables: list[str] = Field(default_factory=list)
    message: str | None = None

    ambiguous: dict[str, list[list[str]]] = Field(default_factory=dict)


class CodeRowCoverage(BaseModel):
    """`POST /changes/{change}/preview/models/{code}/row-coverage` 的回复：对正在编辑的定义
    （草稿 / 编辑暂存，同试查询用的那份）逐视图逐表跑部署用的同一个探针，
    只编译不取数、不因“连不到”抛错。行权限选择取生产环境的设置（同部署）。"""

    model: str
    views: list[CodeRowCoverageView]


class CodePreviewBuild(BaseModel):
    """变更里的一单预览构建（总纲 §3.2）。`usable`：构建成功、版本还在（变更没合并 / 关闭），
    变更内的模型预览会用它。"""

    dataset: str
    job_id: str
    status: Literal["queued", "running", "success", "failed", "cancelled"]
    usable: bool
    error: str = ""
    created_at: datetime
    finished_at: datetime | None = None


class CodeWorkflowRun(CodeInput):
    """在变更里试运行一条工作流（代码管理阶段 3c）：跑的是变更里这一刻的定义，
    脚本按变更里的内联。"""

    until: str | None = Field(default=None, max_length=64)

    node_id: str | None = Field(default=None, max_length=64)
    params: dict[str, str] = Field(default_factory=dict)


class CodePreviewQuery(NativeQueryRequest):
    """对预览产物发一次查询。产物必须是这个变更编译出来的，服务端核对后才用。"""

    artifact_id: str = Field(pattern=r"^[a-f0-9]{64}$")

    view_as: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{1,36}$")


CodeRemoteMode = Literal["mirror", "upstream"]


class CodeRemoteSave(CodeInput):
    """外部 Git 同步的绑定（代码管理阶段 4a：镜像，平台为主、单向推到外部）。

    令牌不出现在这里：`credential` 是凭证编号，按仓库所在空间解析（同工作流里的 `{{secret.x}}`）。
    地址只收 http/https，且不能内嵌账号口令——那等于把令牌明文写进配置。
    """

    mode: CodeRemoteMode = "mirror"
    url: str = Field(min_length=1, max_length=500)

    username: str = Field(default="oauth2", min_length=1, max_length=100)
    credential: str = Field(min_length=1, max_length=64)
    enabled: bool = True

    provider: Literal["gitlab", "github", "gitee"] = "gitlab"
    api_url: str = Field(default="", max_length=500)


class CodeRemote(CodeRemoteSave):
    pushed: dict[str, Sha] = Field(default_factory=dict)
    pending: bool = False
    synced_at: datetime | None = None

    error: str = ""
    next_attempt_at: datetime | None = None

    hook_token: str = ""
    fetched_sha: Sha | None = None
    broken_sha: Sha | None = None
    broken_issues: list[CodeIssue] = Field(default_factory=list)


class CodeKeyVersion(BaseModel):
    version: int
    created_at: datetime


class CodeKeyStatus(BaseModel):
    """本租户代码对象加密的状态（代码管理阶段 5a）。`source`：主密钥在哪（没开加密为空）；
    `versions` 只列已经建出来的数据密钥——第一次写对象时才建第一版。"""

    source: Literal["kms", "fernet"] | None
    versions: list[CodeKeyVersion]


class CodeSearchMatch(BaseModel):
    """搜到的一处：`line` 为 0 表示是文件路径本身对上了。"""

    path: str
    line: int
    text: str


class CodeSearch(BaseModel):
    """仓库内搜索（总纲 §3.1"编译索引供搜索"）：按路径和内容找，不区分大小写。"""

    matches: list[CodeSearchMatch]
    truncated: bool


class CodeQuotaUsage(BaseModel):
    """仓库用量与本租户配额（代码管理阶段 5b）：文件数、主线树的字节数、未关闭的变更数。"""

    files: int
    max_files: int
    bytes: int
    max_bytes: int
    open_changes: int
    max_open_changes: int


class CodeKeyRotation(BaseModel):
    """轮换租户代码对象数据密钥的结果（代码管理阶段 5a）：之后的新对象用这一版加密。"""

    version: int


class CodeResourceRef(BaseModel):
    kind: CodeResourceKind
    code: str
    name: str


class CodeReferences(BaseModel):
    """一个资源引用了谁、被谁引用（只看仓库里写着的引用）。"""

    uses: list[CodeResourceRef]
    used_by: list[CodeResourceRef]

    downstream: list[CodeResourceRef] = []


class CodeImpact(BaseModel):
    """一个变更的影响：改了哪些资源，以及因此要跟着重新验证、重建的下游。"""

    changed: list[CodeResourceRef]
    affected: list[CodeResourceRef]


class CodeResourceRename(CodeInput):
    """改编码：资源目录改名，仓库里引用它的地方在同一个变更里一起改（总纲 §2.1）。"""

    to: str = Field(min_length=1, max_length=128)


class CodePreflight(BaseModel):
    """发布前的预检（只读）：改了什么、影响哪些下游、能不能发、发了会发生什么。

    `approval`：`none` = 仓库没保护，发布即合并；`self` = 我能批准自己，发布即合并；
    `needed` = 要有人批准（申请发布）。`blockers` 和 `publish` 同源：
    预检说被拦，发布就一定 `blocked`。"""

    changes: list[CodeChangedResource]
    affected: list[CodeResourceRef]
    blockers: list[CodePublishBlocker]
    warnings: list[CodeIssue]
    approval: Literal["none", "self", "needed"]
