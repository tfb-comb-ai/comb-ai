from __future__ import annotations

import json
import re
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from shuzi_assistant.page_kit import ANALYSIS_IDS, STYLE_IDS

MAX_USER_TEXT = 50_000

ATTACHMENT_PART = "data-attachment"
MAX_ATTACHMENTS = 10


MAX_CONTEXT_QUERY_CHARS = 20_000
MAX_CONTEXT_QUERIES_CHARS = 60_000
MAX_CONTEXT_TILES = 12


def _json_size(value: object) -> int:

    return len(json.dumps(value, ensure_ascii=False, separators=(",", ":")))


class ContextQuery(BaseModel):
    """看板上一个图块眼下的查询（标签是别人起的名字，进提示词前要单行化）。"""

    model_config = ConfigDict(extra="forbid", title="ContextQuery")

    label: str = Field(max_length=200)
    query: dict[str, Any]


class ElementSource(BaseModel):
    """拾取到的元素在那一版源码里的起止（字符位置，`end` 是整个元素结束处）"""

    model_config = ConfigDict(extra="forbid", title="ElementSource")

    start: int = Field(ge=0)
    end: int = Field(ge=0)


class ContextElement(BaseModel):
    """用户在 HTML 页面上点选 / 框选到的一个元素（`ChatContextItem.kind == "element"`）。

    **只是定位的线索**：路径和文字是拾取那一刻的样子，页面在那之后可能被改过，助手按标签和文字自己在最新版本里找。
    不收整段 HTML 和数据行——浏览器那边只发图卡编号、路径、标签、可见文字前 200 字。"""

    model_config = ConfigDict(extra="forbid", title="ContextElement")

    artifact_id: uuid.UUID

    version: int = Field(ge=1)
    card: str | None = Field(default=None, max_length=64)
    path: str = Field(max_length=300)
    tag: str = Field(max_length=20)
    text: str = Field(max_length=200)

    selector: str | None = Field(default=None, max_length=700)
    component: str | None = Field(default=None, max_length=48)
    role: str | None = Field(default=None, max_length=32)
    name: str | None = Field(default=None, max_length=200)
    styles: (
        dict[
            Annotated[str, StringConstraints(max_length=32)],
            Annotated[str, StringConstraints(max_length=120)],
        ]
        | None
    ) = Field(default=None, max_length=16)
    source: ElementSource | None = None

    attachment: bool = False


class ContextOffice(BaseModel):
    """用户在 Office 页签里选中、「加进对话」的一处（`ChatContextItem.kind == "office"`，标准
    Office 第 3 阶段）。

    同页面元素：**只是定位的线索**（选的那一刻、那一版的样子），助手要看内容用 `office_read` 读。
    位置按格式各写一种：表格 `sheet` + `range`（A1）；文档 `paragraph`（段落号，从 1 数，到
    `paragraph_end`）；
    演示 `slide`（页编号）+ `page` + `elements`（元素编号）。`text` 是文字摘要（前 200 字）。
    **不带位置 = 整份文件**：右侧开着的 Office 页签这样把文件带进对话（文件不属于会话，
    带着它发消息这个对话才引用它，迁移 0024）。"""

    model_config = ConfigDict(extra="forbid", title="ContextOffice")

    artifact_id: uuid.UUID
    version: int = Field(ge=1)
    format: Literal["xlsx", "docx", "pptx", "md"]
    sheet: str | None = Field(default=None, max_length=31)
    range: str | None = Field(default=None, max_length=40)
    paragraph: int | None = Field(default=None, ge=1)
    paragraph_end: int | None = Field(default=None, ge=1)
    slide: str | None = Field(default=None, max_length=80)
    page: int | None = Field(default=None, ge=1)
    elements: list[Annotated[str, StringConstraints(max_length=120)]] = Field(
        default_factory=list, max_length=20
    )
    text: str = Field(default="", max_length=200)


MAX_SNIPPET_CHARS = 8_000
MAX_SNIPPETS_CHARS = 30_000


class ContextSnippet(BaseModel):
    """用户在文件 / 代码里选中、「加进对话」的一段（`ChatContextItem.kind == "snippet"`，
    代码阅读设计 §5.4）。

    **只带位置，正文由服务端取**（不信浏览器给的文字）：附件、产物在助手库里，助手服务按 `lines`
    自己切；仓库文件由助手服务用用户的令牌经平台 `code_get(kind="doc")` 读那几行，平台照同一道遮蔽
    疑似密钥。
    `preview` 只给界面显示。超上限的不收（422），不截断。"""

    model_config = ConfigDict(extra="forbid", title="ContextSnippet")

    source: Literal["repo", "attachment", "artifact"]

    path: str | None = Field(default=None, max_length=400)
    read: str | None = Field(default=None, max_length=80, pattern=r"^(live|change:[\w-]{1,64})$")
    attachment_id: uuid.UUID | None = None
    artifact_id: uuid.UUID | None = None
    version: int | None = Field(default=None, ge=1)

    lines: tuple[Annotated[int, Field(ge=1)], Annotated[int, Field(ge=1)]]

    side: Literal["before", "after"] | None = None
    preview: str = Field(default="", max_length=200)

    @model_validator(mode="after")
    def _ref(self) -> ContextSnippet:
        if self.lines[1] < self.lines[0]:
            raise ValueError("代码片段的行号要从小到大")
        need = {
            "repo": self.path is not None and self.read is not None,
            "attachment": self.attachment_id is not None,
            "artifact": self.artifact_id is not None and self.version is not None,
        }
        if not need[self.source]:
            raise ValueError(f"{self.source} 的代码片段缺少位置")
        return self


class ChatContextItem(BaseModel):
    """页面登记的「当前对象」（语义模型、视图、报表……）。只是提示，工具侧照常校验权限。

    `query` / `queries` 是用户**眼下看到的**查询（已叠加看板筛选与日期缩放的
    `NativeQueryRequest`），不是图上的数据：助手要看数得自己用 `cube_query` 经平台、
    按调用者授权重跑。太大就不接收（422），绝不截断成一个错的查询。"""

    model_config = ConfigDict(extra="forbid", title="ChatContextItem")

    kind: str = Field(max_length=32)
    id: str = Field(max_length=200)
    label: str = Field(max_length=200)

    report: str | None = Field(default=None, max_length=200)
    query: dict[str, Any] | None = None
    queries: list[ContextQuery] | None = Field(default=None, max_length=MAX_CONTEXT_TILES)

    element: ContextElement | None = None

    office: ContextOffice | None = None

    snippet: ContextSnippet | None = None

    @model_validator(mode="after")
    def _sizes(self) -> ChatContextItem:
        if self.kind == "element" and self.element is None:
            raise ValueError("页面元素项要带 element")
        if self.kind != "element" and self.element is not None:
            raise ValueError("只有页面元素项能带 element")
        if self.kind == "office" and self.office is None:
            raise ValueError("Office 选区项要带 office")
        if self.kind != "office" and self.office is not None:
            raise ValueError("只有 Office 选区项能带 office")
        if self.kind == "snippet" and self.snippet is None:
            raise ValueError("代码片段项要带 snippet")
        if self.kind != "snippet" and self.snippet is not None:
            raise ValueError("只有代码片段项能带 snippet")
        if self.query is not None and _json_size(self.query) > MAX_CONTEXT_QUERY_CHARS:
            raise ValueError(f"上下文里的查询太大（上限 {MAX_CONTEXT_QUERY_CHARS} 字符）")
        if self.queries is not None:
            total = sum(_json_size(q.query) for q in self.queries)
            if total > MAX_CONTEXT_QUERIES_CHARS:
                raise ValueError(f"上下文里的查询合计太大（上限 {MAX_CONTEXT_QUERIES_CHARS} 字符）")
            if any(_json_size(q.query) > MAX_CONTEXT_QUERY_CHARS for q in self.queries):
                raise ValueError(f"上下文里的一条查询太大（上限 {MAX_CONTEXT_QUERY_CHARS} 字符）")
        return self


class ChatRequest(BaseModel):
    """`POST /api/v1/assistant/chat`。

    历史由服务端持有：请求里**只能带这一条新的用户消息**，不接受客户端回传的历史
    （否则谁都能伪造一条「助手说过」的话塞进上下文）。

    三种用法：
    - 普通提交：`messages` 一条新用户消息，接在 `parent_message_id`（缺省 = 当前分支末端）后面；
    - 编辑：同上，再加 `edit_message_id`——新消息接在被编辑那条用户消息的父消息后面，成为它的兄弟；
    - 重新生成：`trigger = "regenerate-message"` 加 `message_id`（要从它重来的**用户消息**），
      不带 `messages`。
    新用户消息的 id 取 `messages[0].id`（是 UUID 就用它，前端据此引用到这条消息）。
    消息部件只认文字和附件引用 `{"type": "data-attachment", "data": {"id": …}}`（先上传到本会话），
    别的（如 `file` 部件）丢掉；有附件时可以没有文字。
    """

    model_config = ConfigDict(extra="forbid", title="ChatRequest")

    id: uuid.UUID = Field(description="会话 id；先 POST /sessions 取得")
    messages: list[dict[str, Any]] = Field(default_factory=list)
    trigger: Literal["submit-message", "regenerate-message"] = "submit-message"
    parent_message_id: uuid.UUID | None = None
    edit_message_id: uuid.UUID | None = None
    message_id: uuid.UUID | None = Field(
        default=None, description="重新生成时，要从它重来的用户消息"
    )
    context: list[ChatContextItem] = Field(default_factory=list, max_length=8)
    locale: str = Field(default="zh-CN", max_length=16)

    model: str | None = Field(default=None, max_length=32)

    mode: str | None = Field(default=None, max_length=40)

    memory: bool = True

    skills: list[str] = Field(default_factory=list, max_length=3)

    thinking: str | None = Field(default=None, max_length=20)

    plan: bool = False

    page_style: str | None = Field(default=None, max_length=40)

    style_tag: str | None = Field(default=None, max_length=40)

    analysis_tag: str | None = Field(default=None, max_length=40)

    page_template: uuid.UUID | None = None

    @field_validator("page_style", "style_tag")
    @classmethod
    def _known_style(cls, value: str | None) -> str | None:
        if value is not None and value not in STYLE_IDS:
            raise ValueError(f"没有这个页面风格：{value}")
        return value

    @field_validator("analysis_tag")
    @classmethod
    def _known_analysis(cls, value: str | None) -> str | None:
        if value is not None and value not in ANALYSIS_IDS:
            raise ValueError(f"没有这个分析模板：{value}")
        return value

    @model_validator(mode="after")
    def _shape(self) -> ChatRequest:
        if self.analysis_tag is not None and self.page_template is not None:
            raise ValueError("分析模板和我的模板一次只能插一个")
        if self.trigger == "regenerate-message":
            if self.message_id is None:
                raise ValueError("重新生成要给出 message_id")
            if self.messages or self.edit_message_id or self.parent_message_id:
                raise ValueError("重新生成不带消息、不指定父消息")
            return self
        if self.message_id is not None:
            raise ValueError("message_id 只用于重新生成")
        if self.edit_message_id is not None and self.parent_message_id is not None:
            raise ValueError("编辑与指定父消息不能同时给")
        if len(self.messages) != 1 or self.messages[0].get("role") != "user":
            raise ValueError("请求里只能带一条新的用户消息")
        parts = self.messages[0].get("parts", [])
        attachments = [p for p in parts if p.get("type") == ATTACHMENT_PART]
        if len(attachments) > MAX_ATTACHMENTS:
            raise ValueError(f"一条消息最多带 {MAX_ATTACHMENTS} 个附件")
        for part in attachments:
            data = part.get("data")
            try:
                uuid.UUID(str(data.get("id") if isinstance(data, dict) else None))
            except ValueError:
                raise ValueError("附件编号不对") from None
        text = "".join(str(p.get("text", "")) for p in parts if p.get("type") == "text")
        if not text.strip() and not attachments:
            raise ValueError("用户消息需要文字内容或附件")
        if len(text) > MAX_USER_TEXT:
            raise ValueError(f"消息太长（最多 {MAX_USER_TEXT} 字）")
        return self


class HeadSet(BaseModel):
    model_config = ConfigDict(extra="forbid", title="HeadSet")

    message_id: uuid.UUID


class SessionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", title="SessionCreate")

    space_id: str | None = Field(default=None, max_length=64)


class SessionOut(BaseModel):
    model_config = ConfigDict(title="SessionOut")

    id: uuid.UUID
    title: str
    title_source: Literal["auto", "user"]
    space_id: str | None
    archived: bool
    created_at: datetime
    updated_at: datetime
    last_message_at: datetime
    compacted_through: uuid.UUID | None = None

    generating: bool = False

    origin: Literal["office_mcp", "mcp"] | None = None


class SessionPatch(BaseModel):
    """改名和归档至少给一个。"""

    model_config = ConfigDict(extra="forbid", title="SessionPatch")

    title: str | None = Field(default=None, min_length=1, max_length=120)
    archived: bool | None = None

    @model_validator(mode="after")
    def _something(self) -> SessionPatch:
        if self.title is None and self.archived is None:
            raise ValueError("至少要改一项")
        return self


FeedbackReason = Literal["wrong_number", "wrong_definition", "misunderstood", "slow", "other"]


class FeedbackSave(BaseModel):
    """给一条助手回答点赞 / 点踩。原因只有踩的时候才有；再点同一个等于撤回（走 DELETE）。"""

    model_config = ConfigDict(extra="forbid", title="FeedbackSave")

    rating: Literal["up", "down"]
    reason: FeedbackReason | None = None
    comment: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def _reason_only_for_down(self) -> FeedbackSave:
        if self.rating == "up" and self.reason is not None:
            raise ValueError("点赞不需要原因")
        return self


class FeedbackOut(BaseModel):
    model_config = ConfigDict(title="FeedbackOut")

    rating: Literal["up", "down"]
    reason: FeedbackReason | None
    comment: str
    updated_at: datetime


class MemoryUse(BaseModel):
    """一条回复用到的一份工作说明：哪一份、哪一版、怎么带上的（按对象绑定 / 大模型自己读的）。"""

    model_config = ConfigDict(title="MemoryUse")

    id: uuid.UUID
    version: int
    title: str
    how: Literal["bound", "loaded"]


class MessageOut(BaseModel):
    """parts 是 AI SDK 的 UI 消息部件；cube_query 的输出是引用，不含数据行。"""

    model_config = ConfigDict(title="MessageOut")

    id: uuid.UUID
    parent_id: uuid.UUID | None
    role: Literal["user", "assistant"]
    parts: list[dict[str, Any]]
    status: Literal["complete", "interrupted", "error"]
    created_at: datetime

    siblings: list[uuid.UUID] = Field(default_factory=list)

    llm_model: str | None = None

    llm_model_id: str | None = None
    mode: str | None = None

    memories: list[MemoryUse] | None = None

    feedback: FeedbackOut | None = None

    usage: dict[str, Any] | None = None

    thinking: str | None = None


class CompactRequest(BaseModel):
    """手动压缩时可以写一句“要保留什么”，摘要一定会留着它。"""

    model_config = ConfigDict(extra="forbid", title="CompactRequest")

    keep: str | None = Field(default=None, max_length=500)


class UsageTotal(BaseModel):
    """会话里所有分支的用量合计（重新生成、编辑前的回答也花了）；`cost` 只在每一轮都有费用、
    且币种相同时给（十进制字符串），否则为 null。"""

    model_config = ConfigDict(title="UsageTotal")

    input_tokens: int = 0
    output_tokens: int = 0
    cost: str | None = None
    currency: str | None = None


class SteerRequest(BaseModel):
    """生成中插话：当前这一步之后送到大模型。`id` 由浏览器生成，用来对上送达通知和撤回。"""

    model_config = ConfigDict(extra="forbid", title="SteerRequest")

    id: str = Field(min_length=1, max_length=64)
    text: str = Field(min_length=1, max_length=MAX_USER_TEXT)


class ForkRequest(BaseModel):
    """从某条消息另开会话：新会话带上从开头到这条消息（当前分支）的摘要。"""

    model_config = ConfigDict(extra="forbid", title="ForkRequest")

    message_id: uuid.UUID

    model: str | None = Field(default=None, max_length=32)


class CarryRequest(BaseModel):
    """切分支时把离开的分支的要点带过去：摘要 `from` 那条分支从分叉点之后的部分，接在 `to` 后面。"""

    model_config = ConfigDict(extra="forbid", title="CarryRequest")

    from_message_id: uuid.UUID
    to_message_id: uuid.UUID
    model: str | None = Field(default=None, max_length=32)


class SessionContext(BaseModel):
    """上下文用了多少：`used_tokens` 是最近一次请求的整个输入（它就是当前上下文的大小）。"""

    model_config = ConfigDict(title="SessionContext")

    used_tokens: int
    window: int | None
    compacted: bool

    summary: str | None = None
    kept_from: uuid.UUID | None = None

    usage_total: UsageTotal = Field(default_factory=UsageTotal)


class SessionDetail(BaseModel):
    model_config = ConfigDict(title="SessionDetail")

    session: SessionOut

    summary: str | None = None
    messages: list[MessageOut]
    usage_total: UsageTotal = Field(default_factory=UsageTotal)


class PageOrigin(BaseModel):
    """副本取自哪个平台对象。只是“取自哪里”：读它、发布回去的权限照旧由平台判。"""

    model_config = ConfigDict(extra="forbid", title="PageOrigin")

    space_id: str = Field(min_length=1, max_length=64)
    kind: Literal["dataapp"]
    code: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=200)


class PageSaved(BaseModel):
    """一份 HTML 产物存到了平台的哪个数据应用（用户点「保存到平台」后浏览器回报）。
    只是界面上的记号：写进平台走浏览器里现成的报表应用 / 草稿那条路，权限照旧由平台判。"""

    model_config = ConfigDict(extra="forbid", title="PageSaved")

    space_id: str = Field(min_length=1, max_length=64)
    kind: Literal["dataapp"] = "dataapp"
    code: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=200)

    version: int = Field(ge=1)

    state: Literal["live", "draft", "request"] = "live"
    saved_at: datetime | None = None


class ArtifactSavedRequest(BaseModel):
    """「保存到平台」写成功之后记下：存成了哪个数据应用、存的是第几版。"""

    model_config = ConfigDict(extra="forbid", title="ArtifactSavedRequest")

    space_id: str = Field(min_length=1, max_length=64)
    code: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=200)
    version: int = Field(ge=1)
    state: Literal["live", "draft", "request"] = "live"


class ArtifactPublishCheck(BaseModel):
    """「保存到平台」之前的检查：页面里写死的、本会话查询结果里的数值（`hardcoded.py`，最多 5 个）。
    副本只算相对第 1 版新增的。它认“照抄”，认不出四舍五入 / 换算单位，所以界面另有提示。"""

    model_config = ConfigDict(title="ArtifactPublishCheck")

    hardcoded: list[str]

    space_id: str | None = None


class MyArtifact(BaseModel):
    """我在各个对话里的产物（不含 Office 文件——它们归人 + 空间，另有 `/files`），工作台左侧列它。"""

    model_config = ConfigDict(title="MyArtifact")

    id: uuid.UUID
    kind: Literal["report", "html", "svg", "mermaid"]
    title: str
    latest_version: int
    updated_at: datetime
    session_id: uuid.UUID
    session_title: str

    space_id: str | None = None
    origin: PageOrigin | None = None
    saved_to: PageSaved | None = None


class ArtifactImportRequest(BaseModel):
    """把平台数据应用的页面原样取进对话。`html` 是浏览器用查看者自己的令牌读到的那一份——
    助手服务不去平台读（`code_get` 会把疑似密钥遮成占位，拿它当副本会把页面写坏）。"""

    model_config = ConfigDict(extra="forbid", title="ArtifactImportRequest")

    title: str = Field(min_length=1, max_length=200)
    html: str = Field(min_length=1, max_length=100_000)
    origin: PageOrigin


class ArtifactFromAttachmentRequest(BaseModel):
    """把会话里上传的 html 附件（可能在附件页签里改过）另存为本会话的一份 HTML 产物
    （编辑模式设计 §8.3）。附件没有版本，改动不能写回原文件；另存之后照产物的编辑 / 版本来。
    `html` 是浏览器里那份工作副本。"""

    model_config = ConfigDict(extra="forbid", title="ArtifactFromAttachmentRequest")

    attachment_id: uuid.UUID
    title: str = Field(min_length=1, max_length=200)
    html: str = Field(min_length=1, max_length=100_000)


class ArtifactSummary(BaseModel):
    model_config = ConfigDict(title="ArtifactSummary")

    id: uuid.UUID

    kind: Literal["report", "html", "svg", "mermaid", "office"]
    title: str
    latest_version: int
    created_at: datetime
    updated_at: datetime

    origin: PageOrigin | None = None

    space_id: str | None = None

    saved_to: PageSaved | None = None


class AttachmentMeta(BaseModel):
    """会话附件的元信息。原件在 `/raw`、解析文字在 `/text`，这里从不带。"""

    model_config = ConfigDict(title="AttachmentMeta")

    id: uuid.UUID
    name: str
    media_type: str
    size: int
    kind: Literal["image", "document", "binary"]
    source: Literal["upload", "generated"]
    thumbnail: str | None = None
    has_text: bool


class ArtifactVersionOut(BaseModel):
    model_config = ConfigDict(title="ArtifactVersionOut")

    version: int
    content: str
    created_at: datetime

    source: str = "assistant"
    message_id: uuid.UUID | None = None
    note: str = ""
    marked: bool = False

    name: str | None = None
    remark: str = ""

    request: str | None = None

    actor_id: str | None = None

    actor_name: str | None = None
    present: list[OfficePresentUser] = Field(default_factory=list)


class OfficePresentUser(BaseModel):
    """存某一版时还开着这份文件的人（存的人自己不算；AI 执行时 `kind = assistant`）。"""

    model_config = ConfigDict(title="OfficePresentUser")

    id: str
    name: str = ""
    kind: Literal["user", "assistant"] = "user"


class OfficePosition(BaseModel):
    """在场的人正在看哪里（粗粒度，设计 §2）：表格 = 表 + 区域，文档 = 段落，演示 = 页，
    Markdown = 行。
    只是线索：浏览器报的，别的页签据此“跳过去”，不当作任何判断的依据。"""

    model_config = ConfigDict(extra="forbid", title="OfficePosition")

    sheet: str | None = Field(default=None, max_length=100)
    range: str | None = Field(default=None, pattern=r"^[A-Za-z0-9:$]{1,40}$")
    paragraph: int | None = Field(default=None, ge=1, le=1_000_000)
    page: int | None = Field(default=None, ge=1, le=10_000)
    line: int | None = Field(default=None, ge=1, le=1_000_000)


class OfficePresenceIn(BaseModel):
    """`PUT /files/{id}/presence`：这个页签现在在看哪里（`null` = 没选中东西）。"""

    model_config = ConfigDict(extra="forbid", title="OfficePresenceIn")

    client_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,64}$")
    position: OfficePosition | None = None


class OfficePerson(BaseModel):
    """推送里的一个在场者（一个页签一个；同一个人开着两个页签是两条）。"""

    model_config = ConfigDict(title="OfficePerson")

    client_id: str
    actor_id: str
    name: str
    kind: Literal["user", "assistant"]
    position: OfficePosition | None = None

    mine: bool = False


class OfficeFileEvent(BaseModel):
    """`GET /files/{id}/events` 的一条（SSE `data:`）。`type`：
    `hello` 连上时的现状、`version` 存了新的一版（或同一版被改写：`updated_at` 变了）、
    `presence` 在场的人变了。`version` 类带 `version` / `actor_*` / `source` / `note` / `at`。"""

    model_config = ConfigDict(title="OfficeFileEvent")

    type: Literal["hello", "version", "presence"]
    version: int | None = None
    updated_at: datetime | None = None
    actor_id: str | None = None
    actor_name: str | None = None
    source: str | None = None
    note: str | None = None
    people: list[OfficePerson] | None = None


class ArtifactPropsRequest(BaseModel):
    """属性面板：改一张组件图卡的参数。键是参数名（外加 `card-title` 标题、`col` 占几栏），
    值是 `null` / 空 = 去掉这个参数（回到默认值）。值对不对由服务端照保存前的检查核。"""

    model_config = ConfigDict(extra="forbid", title="ArtifactPropsRequest")

    card: str = Field(min_length=1, max_length=64)
    props: dict[
        Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9-]{0,39}$")],
        Annotated[str, StringConstraints(max_length=2000)] | None,
    ] = Field(min_length=1, max_length=40)


class ArtifactContentRequest(BaseModel):
    """编辑模式的自动保存：整份页面源码（浏览器只改了选中的那一个标签 / 那一段文字，别处逐字不动）。
    `base_version` 是浏览器以为的最新一版——不是就 409（助手或别处先写了一版）；
    `edit_id` 是这一次编辑的编号，
    同一个编号再存 = 改写它上一次存出来的那一版，不叠新版本。"""

    model_config = ConfigDict(extra="forbid", title="ArtifactContentRequest")

    content: str = Field(min_length=1, max_length=100_000)
    base_version: int = Field(ge=1)
    edit_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,64}$")

    note: str = Field(default="", max_length=200)


class PageStatusCard(BaseModel):
    model_config = ConfigDict(extra="forbid", title="PageStatusCard")

    card: str = Field(max_length=64)
    component: str = Field(default="", max_length=40)
    title: str = Field(default="", max_length=200)
    state: Literal["loading", "ready", "empty", "error"]
    message: str = Field(default="", max_length=400)
    query: str = Field(default="", max_length=64)


class PageStatusQuery(BaseModel):
    model_config = ConfigDict(extra="forbid", title="PageStatusQuery")

    name: str = Field(max_length=64)
    state: Literal["loading", "ok", "error"]
    rows: int | None = Field(default=None, ge=0)
    ms: float | None = Field(default=None, ge=0)
    error: str = Field(default="", max_length=400)


class PageStatusReport(BaseModel):
    """`PUT …/artifacts/{id}/status`：浏览器把页面运行层报的运行情况
    （`shuzi:status`，宿主已严格校验过）交给助手，`page_status` 工具读它。
    只有状态、原因、行数和耗时，**没有数据行**；原因是页面里来的文字，给大模型时当数据。
    `sha256` 是浏览器渲染的那份内容的摘要：同一版在一轮里会被改写，只认对得上的那份。"""

    model_config = ConfigDict(extra="forbid", title="PageStatusReport")

    version: int = Field(ge=1)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    cards: list[PageStatusCard] = Field(default_factory=list, max_length=100)
    queries: list[PageStatusQuery] = Field(default_factory=list, max_length=100)


class ArtifactStyleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", title="ArtifactStyleRequest")

    style: str = Field(max_length=40)

    @field_validator("style")
    @classmethod
    def _known_style(cls, value: str) -> str:
        if value not in STYLE_IDS:
            raise ValueError(f"没有这个页面风格：{value}")
        return value


class ArtifactRollbackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", title="ArtifactRollbackRequest")

    version: int = Field(ge=1, description="要回到的版本号；内容存成新的一版，不删任何版本")


class ArtifactMarkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", title="ArtifactMarkRequest")

    marked: bool

    name: str | None = Field(default=None, min_length=1, max_length=80)
    remark: str | None = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def _named_is_marked(self) -> ArtifactMarkRequest:
        if self.name is not None and not self.marked:
            raise ValueError("起名字的版本要同时标记（marked 为 true）")
        if self.name is not None:
            self.name = self.name.strip()
            if not self.name:
                raise ValueError("版本名字不能是空白")
        return self


OFFICE_FORMATS = ("xlsx", "docx", "pptx")
OFFICE_MAX_BYTES = 50 * 1024 * 1024


class OfficeLossy(BaseModel):
    """打开时扫出来的、标准 Office 留不住的东西（宏、SmartArt、嵌入对象……）：保存会丢掉它们。
    扫描在浏览器里做（我们自己的扫描，不靠转换器的报告），这里只存形状。"""

    model_config = ConfigDict(extra="forbid", title="OfficeLossy")

    feature: str = Field(min_length=1, max_length=60)
    parts: list[Annotated[str, StringConstraints(max_length=200)]] = Field(
        default_factory=list, max_length=20
    )


class OfficeFidelityItem(BaseModel):
    """转换器的还原度报告里的一条：什么东西、在哪（工作表 / 段落）、几处。"""

    model_config = ConfigDict(extra="forbid", title="OfficeFidelityItem")

    feature: str = Field(min_length=1, max_length=200)
    where: str | None = Field(default=None, max_length=200)
    count: int | None = Field(default=None, ge=0)


class OfficeReport(BaseModel):
    model_config = ConfigDict(extra="forbid", title="OfficeReport")

    dropped: list[OfficeFidelityItem] = Field(default_factory=list, max_length=100)
    warnings: list[OfficeFidelityItem] = Field(default_factory=list, max_length=100)


OfficeSavedAs = Literal["original", "patch", "rewrite", "new"]


class OfficeContent(BaseModel):
    """Office 产物每一版的 `content`（JSON 文本）。字节不在这里：
    `sha256` 指 `office_blob` 里那一份。

    - `saved_as`：这份字节是怎么来的——`original` 原样取进来的文件；
    `patch` 在原文件包上只改了动过的部分；
      `rewrite` 整份重写（改了结构，只能整份写出）；`new` 新建的空白文件。
    - `from_attachment`：取自会话里哪份附件（只有第 1 版有；同一会话同一附件只取一份）。"""

    model_config = ConfigDict(extra="forbid", title="OfficeContent")

    format: Literal["xlsx", "docx", "pptx", "md"]
    name: str = Field(min_length=1, max_length=255)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    size: int = Field(ge=0)
    lossy: list[OfficeLossy] = Field(default_factory=list, max_length=20)
    report: OfficeReport = Field(default_factory=OfficeReport)
    saved_as: OfficeSavedAs = "original"
    from_attachment: uuid.UUID | None = None


class OfficeCreateMeta(BaseModel):
    """新建一份 Office 产物（`POST …/office`，multipart 的 `meta` 字段）：取自附件、导入的文件、
    新建的空白文件。
    字节在 `file` 字段里（浏览器已经转成 xlsx / docx / pptx：csv、ods、xls 导入时先转成 xlsx）。"""

    model_config = ConfigDict(extra="forbid", title="OfficeCreateMeta")

    format: Literal["xlsx", "docx", "pptx", "md"]
    name: str = Field(min_length=1, max_length=255)
    title: str = Field(min_length=1, max_length=200)
    lossy: list[OfficeLossy] = Field(default_factory=list, max_length=20)
    report: OfficeReport = Field(default_factory=OfficeReport)
    saved_as: OfficeSavedAs = "original"
    attachment_id: uuid.UUID | None = None
    note: str = Field(default="", max_length=200)


class OfficeSaveMeta(BaseModel):
    """保存一版（`PUT …/office/{id}`，multipart 的 `meta` 字段），同 HTML 编辑模式的规矩：
    `base_version` 不是最新一版 409；同一个 `edit_id` 再存 = 改写它上一次存出来的那一版，
    不叠新版本。"""

    model_config = ConfigDict(extra="forbid", title="OfficeSaveMeta")

    base_version: int = Field(ge=1)
    edit_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,64}$")
    name: str | None = Field(default=None, min_length=1, max_length=255)
    lossy: list[OfficeLossy] = Field(default_factory=list, max_length=20)
    report: OfficeReport = Field(default_factory=OfficeReport)
    saved_as: OfficeSavedAs = "patch"
    note: str = Field(default="", max_length=200)

    base_sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class OfficeExecRequest(BaseModel):
    """用户在卡片上批准了助手的一次 `office_propose`，
    交给**服务端**执行（`POST …/office/{id}/assistant/execute`，
    设计 §4.4）：只传是哪次提议（消息 + 调用编号），改法和文件都由服务端从库里取，浏览器不经手字节。
    `locale` 是回执文字（读回、问题清单）用的界面语言。"""

    model_config = ConfigDict(extra="forbid", title="OfficeExecRequest")

    message_id: uuid.UUID
    call_id: str = Field(min_length=1, max_length=200)
    locale: str = Field(default="zh-CN", max_length=20)


OfficeExecStatus = Literal["running", "applied", "already", "conflict", "invalid", "failed"]


OfficeFidelity = Literal["clean", "lossy", "unchecked"]

OFFICE_MAX_WARNINGS = 20
OFFICE_WARNING_LEN = 300
OFFICE_MAX_LOST = 50


class OfficeLost(BaseModel):
    """Something present before that is gone (or reduced) in the new version after a dry run /
    execution, although the proposal did not ask to delete it. `kind` is a stable kind name
    (chart, conditional_format_x14, tracked_change…), `where` is the location (a sheet, slide 2,
    the body, the whole file), `text` is one sentence for the user."""

    model_config = ConfigDict(extra="forbid", title="OfficeLost")

    kind: str = Field(min_length=1, max_length=60)
    where: str = Field(max_length=200)
    before: int = Field(ge=0)
    after: int = Field(ge=0)
    text: str = Field(max_length=300)


class OfficeExecOut(BaseModel):
    """Result of server-side execution (also the execution record, `GET …/assistant/execution`).
    Checked in the order already → conflict → invalid; `applied` carries the saved version and
    the values read back after execution; `failed` = the executor itself failed (timeout, crash),
    `message` says why. `running` = another request is executing it; fetch again later."""

    model_config = ConfigDict(extra="forbid", title="OfficeExecOut")

    status: OfficeExecStatus
    version: int | None = None
    latest_version: int | None = None
    readback: str = ""
    problems: list[str] = Field(default_factory=list)
    message: str = ""

    refreshable: list[str] = Field(default_factory=list)

    warnings: list[str] = Field(default_factory=list, max_length=OFFICE_MAX_WARNINGS)
    lost: list[OfficeLost] = Field(default_factory=list, max_length=OFFICE_MAX_LOST)
    fidelity: OfficeFidelity | None = None


class OfficeDryRunOut(BaseModel):
    """A proposal **dry-run on the file's latest version, not saved** (the card preview,
    `POST …/office/{id}/assistant/dry-run`). `ready` carries each command's output (for Markdown
    the changed lines); `invalid`: `message` says which item and why (old-format proposals are
    invalid too); `conflict` = the latest version is not the one the proposal read; `already` =
    applying it changes nothing (only detectable for Markdown); `failed` = the executor itself
    failed. `ready` also carries `fidelity` / `lost` / `warnings`: what a full rewrite by the
    command line would drop. `lossy` can still be approved (the user decides); say what will be
    lost. `ready`'s `problems` match the execution result's (`OfficeExecOut.problems`): new
    formula errors (#DIV/0!, #REF!…), lost content, command-line warnings — shown before
    approval, not blocking it. Executor unavailable = HTTP 503."""

    model_config = ConfigDict(extra="forbid", title="OfficeDryRunOut")

    status: Literal["ready", "conflict", "invalid", "already", "failed"]
    latest_version: int
    output: list[str] = Field(default_factory=list)
    message: str = ""
    problems: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list, max_length=OFFICE_MAX_WARNINGS)
    lost: list[OfficeLost] = Field(default_factory=list, max_length=OFFICE_MAX_LOST)
    fidelity: OfficeFidelity | None = None


OfficeViewAction = Literal["select", "scroll_to"]


class OfficeBridgePoll(BaseModel):
    """开着这份 Office 文件的页签来领命令（长轮询）：`tab_id` 是这个页签自己起的编号。"""

    model_config = ConfigDict(extra="forbid", title="OfficeBridgePoll")

    tab_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class OfficeBridgeCommand(BaseModel):
    """一条界面命令：`target` 是位置（表格 `{range}`、文档 `{paragraph}`、
    演示 `{slide, element?}`），
    `expires_at` 之前没领取 / 没回执就算超时。"""

    model_config = ConfigDict(extra="forbid", title="OfficeBridgeCommand")

    id: str
    action: OfficeViewAction
    target: dict[str, str | int]
    expires_at: datetime


class OfficeBridgePollOut(BaseModel):
    model_config = ConfigDict(extra="forbid", title="OfficeBridgePollOut")

    commands: list[OfficeBridgeCommand]

    latest_version: int


class OfficeBridgeClaim(BaseModel):
    model_config = ConfigDict(extra="forbid", title="OfficeBridgeClaim")

    tab_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class OfficeBridgeResult(BaseModel):
    model_config = ConfigDict(extra="forbid", title="OfficeBridgeResult")

    tab_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    ok: bool
    message: str = Field(default="", max_length=300)


class ArtifactDetail(ArtifactSummary):
    model_config = ConfigDict(title="ArtifactDetail")

    versions: list[ArtifactVersionOut]

    secret_warning: str | None = None


class FileSummary(ArtifactSummary):
    """资产库里的一份 Office 文件（`GET /files`）：归“人 + 空间”，不属于哪个对话（迁移 0024）。
    `space_id` 为空 = 老对话里建的、没有空间，在哪个空间都列出。后三项取自最新一版。"""

    model_config = ConfigDict(title="FileSummary")

    format: Literal["xlsx", "docx", "pptx", "md"]
    name: str
    size: int

    pinned: bool = False


class FilePatch(BaseModel):
    """改我的一份 Office 文件的名字 / 置顶（`PATCH /files/{id}`）。不加版本，只给的那几项才改。"""

    model_config = ConfigDict(extra="forbid", title="FilePatch")

    title: str | None = Field(default=None, min_length=1, max_length=200)
    pinned: bool | None = None


class FileCreateMeta(OfficeCreateMeta):
    """新建一份 Office 文件（`POST /files`，multipart 的 `meta`）。不需要对话。

    - `session_id`：在某个对话里建的（在线编辑附件、图存成表格）——文件随**对话的空间**
      （忽略 `space_id`），建完这个对话就引用它；
    - `attachment_id` 要和 `session_id` 一起给（附件在那个会话里）；我已经有取自这份附件的文件
      就返回那一份（以先到的为准）。"""

    model_config = ConfigDict(extra="forbid", title="FileCreateMeta")

    space_id: str | None = Field(default=None, max_length=64)
    session_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _attachment_needs_session(self) -> FileCreateMeta:
        if self.attachment_id is not None and self.session_id is None:
            raise ValueError("attachment_id 要和 session_id 一起给")
        return self


PROMPT_TENANT_LIMIT = 8000
PROMPT_USER_LIMIT = 4000


class PromptState(BaseModel):
    """某一层提示词的当前版本。`version = 0` 表示还没保存过（正文为空）。"""

    model_config = ConfigDict(title="PromptState")

    version: int
    body: str
    note: str
    created_by: str
    created_at: datetime | None
    limit: int = Field(description="正文的字符上限（服务端强制）")


class PromptSave(BaseModel):
    """租户层保存必须写变更说明；个人层不需要。"""

    model_config = ConfigDict(extra="forbid", title="PromptSave")

    body: str
    note: str = Field(default="", max_length=200)


class PromptRollback(BaseModel):
    """回滚 = 把旧版的正文存成新的一版，历史不丢。"""

    model_config = ConfigDict(extra="forbid", title="PromptRollback")

    version: int = Field(ge=1)
    note: str = Field(min_length=1, max_length=200)


class PromptBuiltin(BaseModel):
    model_config = ConfigDict(title="PromptBuiltin")

    version: str
    text: str


class PromptPreview(BaseModel):
    """有效提示词预览：内置层 + 租户层 + 运行时层（不含个人层，那是每个人自己的）。"""

    model_config = ConfigDict(title="PromptPreview")

    text: str


class CapabilityOut(BaseModel):
    """能力注册表里的一项。一期只有内置工具；`risk` 为二期的审批规则预留。"""

    model_config = ConfigDict(title="CapabilityOut")

    kind: Literal["tool"]
    key: str
    risk: Literal["read", "write", "egress"]
    enabled: bool


class CapabilityPut(BaseModel):
    model_config = ConfigDict(extra="forbid", title="CapabilityPut")

    enabled: bool


PAGE_SOURCE = re.compile(r"(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}")


class TenantSettings(BaseModel):
    """租户级设置。`retention_days` 为空 = 永久保留。"""

    model_config = ConfigDict(title="TenantSettings")

    max_tool_rounds: int = Field(
        ge=1, le=100, description="一轮回答里大模型最多请求几次（兜底上限，防失控）"
    )
    retention_days: int | None = Field(ge=1)
    compliance_hold: bool = Field(
        description="打开后用户“删除”会话只是对本人隐藏，仍保留到保留期结束"
    )
    auto_apply: bool = Field(
        description=(
            "允许用户打开“自动执行”：助手提议的改动一到就自动批准、写进用户自己的草稿。"
            "这只是界面上的开关，不是安全边界——写入永远是用户的浏览器用用户自己的令牌做的"
        )
    )
    memory_enabled: bool = Field(
        default=True,
        description="个人记忆：关了不装载、不提议，已有的记忆保留（用户仍能在设置页看、改、删）",
    )
    page_sources: list[str] = Field(
        default_factory=list,
        description=(
            "HTML 页面的可信来源：页面可以从这些主机加载脚本、样式、字体"
            "（流量走用户自己的浏览器）。"
            "名单里的主机能收到页面发出的请求，只放静态资源 CDN；空 = 只用平台托管的库"
        ),
    )


class TenantSettingsPatch(BaseModel):
    """只改给出的字段；`retention_days` 显式给 null = 永久保留。"""

    model_config = ConfigDict(extra="forbid", title="TenantSettingsPatch")

    max_tool_rounds: int | None = Field(default=None, ge=1, le=100)
    retention_days: int | None = Field(default=None, ge=1)
    compliance_hold: bool | None = None
    auto_apply: bool | None = None
    memory_enabled: bool | None = None
    page_sources: list[str] | None = Field(default=None, max_length=20)

    @field_validator("page_sources")
    @classmethod
    def _hostnames_only(cls, value: list[str] | None) -> list[str] | None:

        if value is None:
            return None
        hosts = [item.strip().lower() for item in value]
        bad = [item for item in hosts if not PAGE_SOURCE.fullmatch(item)]
        if bad:
            raise ValueError(
                f"只能填主机名（如 cdn.jsdelivr.net），不要带协议、路径、端口或通配符：{bad}"
            )
        return list(dict.fromkeys(hosts))

    @model_validator(mode="after")
    def _no_null_for_required(self) -> TenantSettingsPatch:
        for name in (
            "max_tool_rounds",
            "compliance_hold",
            "auto_apply",
            "memory_enabled",
            "page_sources",
        ):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} 不能是 null")
        return self


MemoryBindingKind = Literal[
    "dataset",
    "model",
    "chart",
    "dashboard",
    "dataapp",
    "graphic",
    "perspective",
    "table",
    "workflow",
]


class MemoryBinding(BaseModel):
    """工作说明绑定的对象：空间 + 种类 + 编码（绑编码，对象改名不影响）。"""

    model_config = ConfigDict(extra="forbid", title="MemoryBinding")

    space_id: str = Field(min_length=1, max_length=64)
    kind: MemoryBindingKind
    code: str = Field(min_length=1, max_length=200)


class MemorySource(BaseModel):
    """这一版是从哪来的：设置页、对话（哪个会话的哪条消息）、管理员、迁移、回滚（从第几版）。"""

    model_config = ConfigDict(title="MemorySource")

    via: Literal["settings", "chat", "admin", "migration", "rollback"]
    actor_id: str
    session_id: uuid.UUID | None = None
    message_id: uuid.UUID | None = None
    from_version: int | None = None


class MemoryStaleBinding(BaseModel):
    """绑定的对象现在用不上了（agent#5）：`retired` 模型已下线（在平台回收站里，恢复后
    自动回到正常）；`missing` 已删除或你看不到（平台不区分，不泄露存在性）。
    按**查看者**的令牌问平台，读的时候算、不存库。"""

    model_config = ConfigDict(title="MemoryStaleBinding")

    space_id: str
    kind: MemoryBindingKind
    code: str
    status: Literal["retired", "missing"]


class MemoryOut(BaseModel):
    model_config = ConfigDict(title="MemoryOut")

    id: uuid.UUID
    kind: Literal["general", "work"]
    title: str
    description: str
    body: str
    enabled: bool
    version: int
    bindings: list[MemoryBinding]

    stale_bindings: list[MemoryStaleBinding] = Field(default_factory=list)
    use_count: int
    last_used_at: datetime | None
    updated_at: datetime
    source: MemorySource


class MemoryVersionOut(BaseModel):
    model_config = ConfigDict(title="MemoryVersionOut")

    version: int
    title: str
    description: str
    body: str
    note: str
    source: MemorySource
    created_by: str
    created_at: datetime


class MemoryNotice(BaseModel):
    """管理员改过你的记忆、你还没看到。"""

    model_config = ConfigDict(title="MemoryNotice")

    admin_id: str
    at: datetime


class MemoryList(BaseModel):
    """`GET /memories`：我的通用说明、工作说明；`enabled` 是租户有没有开着个人记忆。"""

    model_config = ConfigDict(title="MemoryList")

    general: MemoryOut | None
    work: list[MemoryOut]
    enabled: bool
    notice: MemoryNotice | None = None


class GeneralSave(BaseModel):
    model_config = ConfigDict(extra="forbid", title="GeneralSave")

    body: str
    note: str = Field(default="", max_length=200)


class WorkSave(BaseModel):
    model_config = ConfigDict(extra="forbid", title="WorkSave")

    title: str
    description: str = ""
    body: str
    bindings: list[MemoryBinding] = Field(default_factory=list)
    note: str = Field(default="", max_length=200)


class MemoryEnabledPut(BaseModel):
    model_config = ConfigDict(extra="forbid", title="MemoryEnabledPut")

    enabled: bool


class MemoryRollback(BaseModel):
    model_config = ConfigDict(extra="forbid", title="MemoryRollback")

    version: int = Field(ge=1)


class MemoryApply(BaseModel):
    """批准对话里的一次 `propose_memory`：只认会话 + 消息 + 调用编号（服务端按库里存的入参写）；
    `body` 是用户“先改再批”改成的最终正文（删除不收）。"""

    model_config = ConfigDict(extra="forbid", title="MemoryApply")

    session_id: uuid.UUID
    message_id: uuid.UUID
    call_id: str = Field(min_length=1, max_length=200)
    body: str | None = None


class MemoryApplied(BaseModel):
    """`already`：这个提议写过了；
    `conflict`：提议之后那份说明被改过 / 删掉了（或新建的标题被占了）；
    `invalid`：提议本身套不上。只有 `applied` 写了东西。"""

    model_config = ConfigDict(title="MemoryApplied")

    status: Literal["applied", "already", "conflict", "invalid"]
    message: str
    memory: MemoryOut | None = None


class ComponentApply(BaseModel):
    """批准 / 预览对话里的一次 `propose_component`：只认会话 + 消息 + 调用编号
    （服务端按库里存的入参）。"""

    model_config = ConfigDict(extra="forbid", title="ComponentApply")

    session_id: uuid.UUID
    message_id: uuid.UUID
    call_id: str = Field(min_length=1, max_length=200)


class ComponentOut(BaseModel):
    """用户组件库里的一版（不含运行脚本）。"""

    model_config = ConfigDict(title="ComponentOut")

    id: uuid.UUID
    key: str
    code: str
    version: int
    name: str
    description: str
    scope: Literal["tenant", "user"]
    enabled: bool
    created_at: datetime


class ComponentApplied(BaseModel):
    """`already`：这个提议存过了；`conflict`：提议之后这个版本被占了 / 团队里有了同名的；
    `invalid`：提议本身过不了检查。只有 `applied` 写了东西。"""

    model_config = ConfigDict(title="ComponentApplied")

    status: Literal["applied", "already", "conflict", "invalid"]
    message: str
    component: ComponentOut | None = None


class ComponentPreview(BaseModel):
    """卡片上的预览：例子 + 这个组件的定义拼成的整页（和保存页面时同一条注入），由浏览器放进页面沙箱
    用查看者自己的令牌取数画出来。`problems` 非空时 `html` 是空的（提议过不了检查）。"""

    model_config = ConfigDict(title="ComponentPreview")

    key: str
    html: str
    problems: list[str]


class ConfigAuditOut(BaseModel):
    model_config = ConfigDict(title="ConfigAuditOut")

    id: uuid.UUID
    actor_id: str
    action: str
    target: str
    detail: dict[str, Any]
    at: datetime


SkillKind = Literal["skill", "template"]


class SkillCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", title="SkillCreate")

    scope: Literal["tenant", "user"]

    kind: SkillKind = "skill"
    markdown: str = Field(max_length=60_000, description="SKILL.md 全文")
    note: str = Field(default="", max_length=200)


class SkillUpdate(BaseModel):
    """存成新的一版；名称不能改。"""

    model_config = ConfigDict(extra="forbid", title="SkillUpdate")

    markdown: str = Field(max_length=60_000)
    note: str = Field(default="", max_length=200)


class SkillEnable(BaseModel):
    model_config = ConfigDict(extra="forbid", title="SkillEnable")

    enabled: bool


class SkillRollback(BaseModel):
    model_config = ConfigDict(extra="forbid", title="SkillRollback")

    version: int = Field(ge=1)
    note: str = Field(default="", max_length=200)


class SkillSummary(BaseModel):
    model_config = ConfigDict(title="SkillSummary")

    id: uuid.UUID
    scope: Literal["tenant", "user"]
    kind: SkillKind = "skill"
    name: str
    description: str
    enabled: bool
    version: int
    updated_at: datetime


class MenuItem(BaseModel):
    """输入框 `/` 菜单的一项：启用的租户 + 本人的技能和模板。模板带正文（浏览器要展开），技能不带
    （技能正文只经 load_skill 的工具结果进对话）。"""

    model_config = ConfigDict(title="MenuItem")

    name: str
    description: str
    kind: SkillKind
    scope: Literal["tenant", "user"]
    body: str | None = None


class SkillDetail(SkillSummary):
    model_config = ConfigDict(title="SkillDetail")

    body: str
    markdown: str = Field(description="导出同一格式的 SKILL.md 全文")
    note: str
    created_by: str


class SkillVersionOut(BaseModel):
    model_config = ConfigDict(title="SkillVersionOut")

    version: int
    description: str
    note: str
    created_by: str
    created_at: datetime


class SkillVersionDetail(SkillVersionOut):
    model_config = ConfigDict(title="SkillVersionDetail")

    body: str
    markdown: str


class AdminSessionOut(BaseModel):
    model_config = ConfigDict(title="AdminSessionOut")

    id: uuid.UUID
    owner_id: str
    title: str
    created_at: datetime
    last_message_at: datetime
    message_count: int
    archived: bool
    hidden: bool = Field(description="用户删除过（合规保留下只是对本人隐藏）")
    failed_steps: int = Field(
        default=0, description="助手回复里出错的工具步数（含被拦下的重复调用）"
    )


class AdminSessionDetail(SessionDetail):
    """审阅看到的会话：和用户自己看到的同形，外加所有者；**不含**工具结果原文。"""

    model_config = ConfigDict(title="AdminSessionDetail")

    owner_id: str
    hidden: bool


class AccessLogOut(BaseModel):
    """`memory_view`（管理员打开了某人的记忆）没有会话，`session_id` 是 null。"""

    model_config = ConfigDict(title="AccessLogOut")

    id: uuid.UUID
    admin_id: str
    owner_id: str
    session_id: uuid.UUID | None
    action: Literal["view", "export", "memory_view"]
    at: datetime


class MemberMemorySummary(BaseModel):
    """管理员「成员记忆」的列表一行：不含正文（打开才看得到，打开会留访问记录）。"""

    model_config = ConfigDict(title="MemberMemorySummary")

    owner_id: str
    general_version: int = Field(description="通用说明的版本；没有通用说明是 0")
    work_count: int
    updated_at: datetime


MODEL_INSTRUCTIONS_LIMIT = 2000


class ModelSettingPut(BaseModel):
    model_config = ConfigDict(extra="forbid", title="ModelSettingPut")

    instructions: str = Field(max_length=MODEL_INSTRUCTIONS_LIMIT)


class ModelSettingOut(BaseModel):
    model_config = ConfigDict(title="ModelSettingOut")

    model_id: str
    instructions: str


class ThinkingOption(BaseModel):
    model_config = ConfigDict(title="ThinkingOption")

    id: str
    label: str


class ModelChoice(BaseModel):
    """对话里可选的大模型（来自平台，已按当前用户的可见范围过滤）。"""

    model_config = ConfigDict(title="ModelChoice")

    id: str
    label: str
    provider: str
    context_window: int
    max_output_tokens: int
    is_default: bool = False

    thinking: list[ThinkingOption] = Field(default_factory=list)
    thinking_default: str | None = None

    input_modalities: list[str] = Field(default_factory=lambda: ["text"])


class ToolStat(BaseModel):
    """一个工具在一段时间里的调用与失败（管理员用量页的「工具调用」）。只有计数，没有会话内容。"""

    model_config = ConfigDict(title="ToolStat")

    tool: str
    calls: int
    failures: int

    classes: dict[str, int]


class ChatOptions(BaseModel):
    """`GET /api/v1/assistant/options`：输入框旁的大模型选择器和空状态的示例问题。"""

    model_config = ConfigDict(title="ChatOptions")

    models: list[ModelChoice]
    default_model: str | None

    examples: list[str]

    auto_apply_allowed: bool = True

    page_sources: list[str] = Field(default_factory=list)


class DatabaseTable(BaseModel):
    model_config = ConfigDict(title="DatabaseTable")

    name: str
    rows: int


class DatabaseStatus(BaseModel):
    """当前助手连的库。`label` 是脱敏后的地址（不含口令）。"""

    model_config = ConfigDict(title="DatabaseStatus")

    kind: Literal["system", "external"]
    label: str
    schema_version: str | None
    tables: list[DatabaseTable]
    migrated_at: datetime | None
    last_error: str | None

    secret_key_configured: bool
    migrating: bool


class DatabaseTestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", title="DatabaseTestRequest")

    url: str = Field(min_length=1, max_length=2000)


class DatabaseTestOut(BaseModel):
    """目标库能不能连、里面有没有助手的数据。错误信息是脱敏的固定文案，不回显地址和口令。"""

    model_config = ConfigDict(title="DatabaseTestOut")

    ok: bool
    server_version: str
    schema_state: Literal["absent", "empty", "has_data"]
    tables: list[DatabaseTable]
    message: str


class DatabaseMigrateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", title="DatabaseMigrateRequest")

    url: str = Field(min_length=1, max_length=2000)

    overwrite: bool = False


class DatabaseResetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", title="DatabaseResetRequest")

    overwrite: bool = False


class DatabaseMigrateOut(BaseModel):
    model_config = ConfigDict(title="DatabaseMigrateOut")

    kind: Literal["system", "external"]
    label: str
    tables: list[DatabaseTable]
    migrated_at: datetime


_EXCERPT = 80


class AdminFeedbackRow(BaseModel):
    model_config = ConfigDict(title="AdminFeedbackRow")

    session_id: uuid.UUID
    message_id: uuid.UUID
    user_id: str
    rating: Literal["up", "down"]
    reason: FeedbackReason | None
    comment: str
    llm_model: str | None
    prompt_version: str | None
    question: str
    created_at: datetime

    @field_validator("question", "comment")
    @classmethod
    def _excerpt(cls, value: str) -> str:
        return value[:_EXCERPT]


MAX_EVAL_QUERY_CHARS = 20_000
MAX_EVAL_PHRASES = 20
MAX_EVAL_PHRASE_CHARS = 200


class EvalCaseSave(BaseModel):
    """评测题。`expects="answer"` 存的是助手当时执行的那份查询（`NativeQueryRequest`），
    **不存数字**：期望值每次运行时用运行者的令牌现算。`ask` / `missing` 题存回答里必须出现的话。"""

    model_config = ConfigDict(extra="forbid", title="EvalCaseSave")

    question: str = Field(min_length=1, max_length=2000)
    expects: Literal["answer", "ask", "missing"]
    query: dict[str, Any] | None = None
    phrases: list[str] = Field(default_factory=list, max_length=MAX_EVAL_PHRASES)

    enabled: bool = False

    @field_validator("question")
    @classmethod
    def _question(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("题面不能为空")
        return value

    @field_validator("phrases")
    @classmethod
    def _phrases(cls, value: list[str]) -> list[str]:
        if any(not p.strip() or len(p) > MAX_EVAL_PHRASE_CHARS for p in value):
            raise ValueError(f"短语不能为空，也不能超过 {MAX_EVAL_PHRASE_CHARS} 个字符")
        return value

    @model_validator(mode="after")
    def _shape(self) -> EvalCaseSave:
        if self.expects == "answer":
            query = self.query
            inner = query.get("query") if isinstance(query, dict) else None
            measures = inner.get("measures") if isinstance(inner, dict) else None
            if not (
                isinstance(query, dict)
                and isinstance(query.get("model_id"), str)
                and query["model_id"]
                and isinstance(query.get("view"), str)
                and query["view"]
                and isinstance(measures, list)
                and measures
            ):
                raise ValueError("查数题需要一份查询：model_id、view 和至少一个度量")
        elif not self.phrases:
            raise ValueError("这类题至少要写一条回答里必须出现的话")
        if self.query is not None and (
            len(json.dumps(self.query, ensure_ascii=False, separators=(",", ":")))
            > MAX_EVAL_QUERY_CHARS
        ):
            raise ValueError(f"查询太大（上限 {MAX_EVAL_QUERY_CHARS} 字符）")
        return self


class EvalCaseOut(EvalCaseSave):
    model_config = ConfigDict(title="EvalCaseOut")

    id: uuid.UUID
    source_message_id: uuid.UUID | None

    expected_preview: list[str]
    expected_at: datetime | None
    expected_by: str | None
    warnings: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class EvalCaseResult(BaseModel):
    model_config = ConfigDict(title="EvalCaseResult")

    case_id: str
    outcome: Literal["passed", "failed", "not_scored"]

    stale: Literal["model_unavailable"] | None = None
    failures: list[str]

    expected: list[str]


class EvalRunStart(BaseModel):
    """`memory` = 带不带运行者自己的个人记忆和项目说明
    （衡量“越用越聪明”：两种各跑一遍比通过率）。"""

    model_config = ConfigDict(extra="forbid", title="EvalRunStart")

    memory: bool = True


class EvalRunOut(BaseModel):
    model_config = ConfigDict(title="EvalRunOut")

    id: uuid.UUID
    status: Literal["running", "done", "failed"]

    memory: bool = True
    started_by: str
    started_at: datetime
    finished_at: datetime | None
    prompt_version: str | None
    total: int
    passed: int
    not_scored: int
    results: list[EvalCaseResult]
    error: str | None


class ShareCreate(BaseModel):
    """分享一段对话（截至 `message_id`，缺省 = 当前分支的最后一条）或一份产物的某个版本。"""

    model_config = ConfigDict(extra="forbid", title="ShareCreate")

    kind: Literal["conversation", "artifact"]
    message_id: uuid.UUID | None = None
    artifact_id: uuid.UUID | None = None
    artifact_version: int | None = Field(default=None, ge=1)

    hide_author: bool = False

    @model_validator(mode="after")
    def _shape(self) -> ShareCreate:
        if self.kind == "artifact":
            if self.artifact_id is None or self.artifact_version is None:
                raise ValueError("分享产物要给 artifact_id 和 artifact_version")
            if self.message_id is not None:
                raise ValueError("分享产物不能再指定 message_id：截止点是产出这一版的那条消息")
        elif self.artifact_id is not None or self.artifact_version is not None:
            raise ValueError("分享对话不带产物")
        return self


class ShareCreated(BaseModel):
    """令牌只在创建时返回这一次，库里只存它的 sha256。"""

    model_config = ConfigDict(title="ShareCreated")

    id: uuid.UUID
    token: str
    created_at: datetime


class ShareOut(BaseModel):
    model_config = ConfigDict(title="ShareOut")

    id: uuid.UUID
    kind: Literal["conversation", "artifact"]
    created_at: datetime
    revoked_at: datetime | None
    artifact_id: uuid.UUID | None
    artifact_version: int | None
    open_count: int
    last_opened_at: datetime | None
    hide_author: bool = False


class ShareOpen(BaseModel):
    """令牌放请求体里，不进路径：免得进反向代理的访问日志。"""

    model_config = ConfigDict(extra="forbid", title="ShareOpen")

    token: str = Field(min_length=1, max_length=200)


class ShareArtifactRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", title="ShareArtifactRequest")

    token: str = Field(min_length=1, max_length=200)
    artifact_id: uuid.UUID
    version: int | None = Field(default=None, ge=1)


class SharedArtifact(BaseModel):
    """产物分享打开时的摘要；内容要另用 `POST /shares/artifact` 取。"""

    model_config = ConfigDict(title="SharedArtifact")

    id: uuid.UUID
    kind: Literal["report", "html", "svg", "mermaid"]
    title: str
    version: int


class SharedView(BaseModel):
    """打开分享看到的东西。`show_text` 为假时，所有文字部件和产物正文都已经在服务端去掉。"""

    model_config = ConfigDict(title="SharedView")

    kind: Literal["conversation", "artifact"]
    title: str

    author_name: str
    created_at: datetime

    text_written_at: datetime | None
    show_text: bool
    messages: list[MessageOut]
    artifact: SharedArtifact | None = None


class SharedArtifactContent(BaseModel):
    model_config = ConfigDict(title="SharedArtifactContent")

    id: uuid.UUID
    kind: Literal["report", "html", "svg", "mermaid"]
    title: str
    version: int
    content: str

    text_removed: bool


class ErrorLogEntry(BaseModel):
    """助手的一条报错，形状和平台 `/admin/error-logs` 的一样，前端合在一起显示
    （来源 assistant）。"""

    id: str
    occurred_at: datetime
    source: Literal["assistant"] = "assistant"
    level: str
    event: str
    logger: str = ""
    message: str = ""
    request_id: str = ""
    traceback: str = ""


class PageGalleryTemplate(BaseModel):
    """模板库里的一个内置分析模板：方法、步骤、组件，加整页骨架
    （预览用，根元素风格是占位 STYLE_ID）。"""

    model_config = ConfigDict(title="PageGalleryTemplate")

    id: str
    name: str
    description: str
    method: str
    steps: list[str]
    components: list[str]
    html: str


class PageGalleryExample(BaseModel):
    """一个内置组件的例子（查询声明 + 组件标签的片段），模板库的组件页签拿它预览。"""

    model_config = ConfigDict(title="PageGalleryExample")

    key: str
    example: str


class PageGallery(BaseModel):
    """模板库的预览素材：内置分析模板的骨架、内置组件的例子。都是平台写的数据，不含任何查询结果。"""

    model_config = ConfigDict(title="PageGallery")

    templates: list[PageGalleryTemplate]
    examples: list[PageGalleryExample]


class PageTemplateCreate(BaseModel):
    """把对话里一份 HTML 页面另存成我的模板：只认会话 + 产物，
    内容按库里最新一版（不信浏览器传来的页面）。"""

    model_config = ConfigDict(title="PageTemplateCreate")

    session_id: uuid.UUID
    artifact_id: uuid.UUID
    name: str = Field(min_length=1, max_length=40)
    description: str = Field(default="", max_length=200)


class PageTemplateOut(BaseModel):
    """我的模板：骨架（版式 + 组件标签 + 查询结构，风格是占位 STYLE_ID），没有任何查询结果。"""

    model_config = ConfigDict(title="PageTemplateOut")

    id: uuid.UUID
    name: str
    description: str
    html: str
    created_at: datetime
