from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

ProviderKind = Literal["openapi", "mcp", "difypkg"]


ParamType = Literal["string", "number", "integer", "boolean", "select", "secret", "json"]


MAX_SCHEMA_CHARS = 400_000

MAX_PACKAGE_BYTES = 64 * 1024 * 1024


class ToolOption(BaseModel):
    """下拉框的一项。

    **值和显示名必须分开。** 合成一个字符串的话，Dify 插件那种
    `{value: allowed, label: {zh_Hans: 白名单内}}` 会把"白名单内"当成值传下去——
    插件收到一个它不认识的枚举，行为是什么都不做或者按默认分支走，
    **不报错**。这个坑是实测踩出来的。
    """

    model_config = ConfigDict(extra="forbid")

    value: str
    label: str = ""


class ToolParam(BaseModel):
    """一个 tool 的一个参数，三种 provider 归一之后的样子。"""

    model_config = ConfigDict(extra="forbid")

    name: str
    label: str = ""
    description: str = ""
    type: ParamType = "string"
    required: bool = False
    default: Any = None

    options: list[ToolOption] = Field(default_factory=list)

    raw: dict[str, Any] = Field(default_factory=dict)


class ToolSpec(BaseModel):
    """provider 里的一个 tool。"""

    model_config = ConfigDict(extra="forbid")

    name: str
    label: str = ""
    description: str = ""
    params: list[ToolParam] = Field(default_factory=list)

    output_shape: dict[str, Any] = Field(default_factory=dict)

    safe_to_repeat: bool = False

    raw: dict[str, Any] = Field(default_factory=dict)


class ProviderSource(BaseModel):
    """provider 的"从哪来"。三种 kind 各用其中一部分。

    分成三个字段而不是一个 `dict`，是为了让"这个 provider 缺什么"在契约层就能拦下来
    （见 `CapabilityDraft._check`），而不是等到发现阶段才报一个含糊的错。
    """

    model_config = ConfigDict(extra="forbid")

    schema_text: str = Field(default="", max_length=MAX_SCHEMA_CHARS)

    base_url: str = ""

    server_url: str = ""

    package_digest: str = ""
    package_name: str = ""


class CapabilityDraft(BaseModel):
    """新建或改一个 provider。"""

    model_config = ConfigDict(extra="forbid")

    kind: ProviderKind
    label: str = Field(min_length=1, max_length=100)
    description: str = ""
    icon: str = ""
    enabled: bool = True
    source: ProviderSource = Field(default_factory=ProviderSource)

    credentials: dict[str, str] = Field(default_factory=dict)

    timeout_seconds: float = Field(default=60, ge=1, le=600)
    memory_mb: int = Field(default=512, ge=64, le=4096)

    @field_validator("label")
    @classmethod
    def _trim(cls, value: str) -> str:
        return value.strip()

    def check(self) -> None:

        if self.kind == "openapi" and not self.source.schema_text.strip():
            raise ValueError("OpenAPI 能力必须贴一份 schema")
        if self.kind == "mcp" and not self.source.server_url.strip():
            raise ValueError("MCP 能力必须填服务器地址")
        if self.kind == "difypkg" and not self.source.package_digest:
            raise ValueError("插件能力必须上传一个 .difypkg 包")


class CapabilitySummary(BaseModel):
    """列表里的一条。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    kind: ProviderKind
    label: str
    description: str = ""
    icon: str = ""
    enabled: bool = True

    latest_version: int = 1
    tool_count: int = 0
    updated_at: datetime | None = None
    updated_by: str = ""


class Capability(CapabilitySummary):
    """一个 provider 的全部信息（不含各版本快照）。"""

    model_config = ConfigDict(extra="forbid")

    source: ProviderSource = Field(default_factory=ProviderSource)

    credentials: dict[str, str] = Field(default_factory=dict)
    timeout_seconds: float = 60
    memory_mb: int = 512
    tools: list[ToolSpec] = Field(default_factory=list)


class CapabilityVersion(BaseModel):
    """一次发现的结果，不可变。"""

    model_config = ConfigDict(extra="forbid")

    provider_id: str
    version: int
    tools: list[ToolSpec] = Field(default_factory=list)
    note: str = ""
    created_at: datetime | None = None
    created_by: str = ""


class VersionDiff(BaseModel):
    """两版之间差在哪。刷新之后给人看的。

    没有这个东西，"刷新了一下"和"把三条流程的出数结果改了"在界面上长得一模一样。
    """

    model_config = ConfigDict(extra="forbid")

    added: list[str] = Field(default_factory=list)
    removed: list[str] = Field(default_factory=list)
    changed: list[str] = Field(default_factory=list)

    @property
    def empty(self) -> bool:
        return not (self.added or self.removed or self.changed)


class RefreshResult(BaseModel):
    """点一次「刷新」的结果。"""

    model_config = ConfigDict(extra="forbid")

    provider_id: str
    version: int

    created: bool = False
    diff: VersionDiff = Field(default_factory=VersionDiff)
    tools: list[ToolSpec] = Field(default_factory=list)


class ToolTrial(BaseModel):
    """在平台页上试跑一次。"""

    model_config = ConfigDict(extra="forbid")

    tool_name: str
    parameters: dict[str, Any] = Field(default_factory=dict)

    version: int = 0


class ToolResult(BaseModel):
    """一次调用的结果。

    `rows` 和 `data` 并存是有意的：工作流要的是行，而很多 tool 返回的是一个
    对象。两个都给出来，节点按 `items_path` 取行，表达式编辑器按 `data` 建树。
    """

    model_config = ConfigDict(extra="forbid")

    ok: bool = True
    error: str = ""
    data: Any = None
    rows: list[dict[str, Any]] = Field(default_factory=list)

    logs: list[str] = Field(default_factory=list)
    duration_ms: int = 0


class PluginUpload(BaseModel):
    """上传一个 .difypkg 的结果。

    **这个包没有验签。** 我们没有 Dify 的签名公钥体系，"这确实是 langgenius 发的"
    这件事目前没有保证。所以上传权限限到管理员，并且这条信息要显示在页面上
    （19 号文 §5.4）。
    """

    model_config = ConfigDict(extra="forbid")

    digest: str
    name: str
    label: str = ""
    version: str = ""
    author: str = ""
    description: str = ""
    icon: str = ""

    tool_providers: list[str] = Field(default_factory=list)
    unsupported: list[str] = Field(default_factory=list)


class CapabilityUsage(BaseModel):
    """哪条流程、哪个节点在用这个能力，钉在哪一版。

    **这是能力页存在的主要理由。** 版本注册表让"升级不影响已有流程"在数据结构上
    成立了，但没有任何地方能看见影响面——看不见就等于没有。
    """

    model_config = ConfigDict(extra="forbid")

    workflow_id: str
    workflow_name: str

    flow_version: int
    node_id: str
    node_label: str
    tool_name: str
    pinned_version: int

    stale: bool = False


class SandboxHealth(BaseModel):
    """插件运行环境能不能用。部署后先看这个。"""

    model_config = ConfigDict(extra="forbid")

    ok: bool = False
    reason: str = ""

    runtime_ready: bool = False
    runtime_version: str = ""
