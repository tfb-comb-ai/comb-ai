from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class AiVisibility(BaseModel):
    """模型的可见范围：两者都空 = 所有登录用户；否则角色命中或用户命中即可用。管理员永远可用。"""

    model_config = ConfigDict(extra="forbid")
    roles: list[Literal["admin", "viewer"]] = Field(default_factory=list)
    user_ids: list[str] = Field(default_factory=list, max_length=500)


class AiModelCompat(BaseModel):
    """各家 OpenAI 兼容服务的差异：网关按这些替每个请求改好（AI 助手第二部分）。
    缺省值 = 大多数服务的样子。"""

    model_config = ConfigDict(extra="forbid")

    strict: bool = False

    parallel_tool_calls: bool = True

    tool_choice_required: bool = True

    max_tokens_field: Literal["max_tokens", "max_completion_tokens"] | None = None


class AiModelPrice(BaseModel):
    """单价（每百万 token）。助手按它算每轮费用给用户看；十进制，不过 float。"""

    model_config = ConfigDict(extra="forbid")
    input: Decimal = Field(ge=0, max_digits=18, decimal_places=6)
    output: Decimal = Field(ge=0, max_digits=18, decimal_places=6)
    currency: str = Field(default="CNY", min_length=1, max_length=8)


_RESERVED_PARAMS = frozenset(
    {
        "model",
        "messages",
        "tools",
        "tool_choice",
        "stream",
        "stream_options",
        "max_tokens",
        "max_completion_tokens",
        "temperature",
        "thinking",
    }
)


class AiThinkingLevel(BaseModel):
    """思考强度的一档：`params` 是网关并进请求体的服务商参数（如 `{"reasoning_effort": "high"}`、
    `{"enable_thinking": false}`）。"""

    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-z0-9_-]{1,20}$")
    label: str = Field(min_length=1, max_length=40)
    params: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def no_reserved(self) -> AiThinkingLevel:
        clash = sorted(_RESERVED_PARAMS & set(self.params))
        if clash:
            raise ValueError(f"档位参数不能改 {'、'.join(clash)}")
        return self


class AiModelThinking(BaseModel):
    """这个大模型支持的思考强度档位（AI 助手第三部分）：对话里可切，网关按档位改请求。"""

    model_config = ConfigDict(extra="forbid")
    levels: list[AiThinkingLevel] = Field(min_length=1, max_length=6)

    default: str | None = None

    @model_validator(mode="after")
    def consistent(self) -> AiModelThinking:
        ids = [level.id for level in self.levels]
        if len(set(ids)) != len(ids):
            raise ValueError("档位编号不能重复")
        if self.default is not None and self.default not in ids:
            raise ValueError("缺省档位要是其中一档")
        return self

    def level(self, level_id: str) -> AiThinkingLevel | None:
        return next((level for level in self.levels if level.id == level_id), None)


class AiThinkingOption(BaseModel):
    id: str
    label: str


class AiModelSave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model: str = Field(min_length=1, max_length=200)

    label: str = Field(default="", max_length=200)
    enabled: bool = True

    context_window: int = Field(default=128_000, ge=1, le=2_147_483_647, strict=True)
    max_output_tokens: int = Field(default=8192, ge=1, le=2_147_483_647, strict=True)
    limits_mode: Literal["auto", "manual"] = "manual"

    temperature: float | None = Field(default=None, ge=0, le=2)
    visibility: AiVisibility = Field(default_factory=AiVisibility)
    sort_order: int = 0
    compat: AiModelCompat = Field(default_factory=AiModelCompat)

    price: AiModelPrice | None = None

    thinking: AiModelThinking | None = None

    input_modalities: list[Literal["text", "image"]] = Field(default=["text"])

    @model_validator(mode="after")
    def valid_limits(self) -> AiModelSave:
        if self.limits_mode == "manual" and self.max_output_tokens > self.context_window:
            raise ValueError("最大输出不能超过上下文长度")
        return self


class AiModelOut(AiModelSave):
    id: int
    provider_id: int
    updated_at: datetime | None = None
    limits_source: str = ""

    @model_validator(mode="after")
    def valid_limits(self) -> AiModelOut:

        return self


ApiFormat = Literal["openai_chat", "anthropic"]


class AiProviderSave(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=100)
    base_url: str = Field(min_length=1, max_length=500)

    api_key: str | None = Field(default=None, max_length=1000)
    enabled: bool = True
    sort_order: int = 0
    kind: Literal["openai", "newapi"] = "openai"
    preset_id: str | None = Field(default=None, max_length=64)

    api_format: ApiFormat = "openai_chat"


class AiProviderOut(BaseModel):
    id: int
    name: str
    base_url: str
    has_key: bool
    enabled: bool
    sort_order: int
    models: list[AiModelOut]
    updated_by: str = ""
    updated_at: datetime | None = None
    kind: Literal["openai", "newapi"] = "openai"
    preset_id: str | None = None
    api_format: ApiFormat = "openai_chat"


class AiProviderPreset(BaseModel):
    id: str
    name: str
    base_url: str
    kind: Literal["openai", "newapi"] = "openai"
    api_format: ApiFormat = "openai_chat"

    anthropic_base_url: str = ""
    description: str = ""
    docs_url: str = ""


class AiModelMetadata(BaseModel):
    model: str
    label: str = ""
    provider: str = ""
    context_window: int | None = None
    max_output_tokens: int | None = None
    source: str = ""
    reasoning: bool | None = None
    tool_call: bool | None = None
    temperature: bool | None = None
    input_modalities: list[str] = Field(default_factory=list)
    output_modalities: list[str] = Field(default_factory=list)


class AiProviderUsage(BaseModel):
    """余额或额度；没有返回的金额保持空，数值不经过浮点或汇率换算。"""

    total_granted: str | None = None
    total_used: str | None = None
    total_available: str | None = None
    unlimited: bool = False
    unit: str = Field(default="quota", max_length=16)


class AiProviderQuota(BaseModel):
    label: str
    used: str | None = None
    remaining: str | None = None
    total: str | None = None
    unit: str = "quota"
    reset_at: datetime | None = None


class AiProviderDiscovery(BaseModel):
    models: list[AiModelMetadata]
    usage: AiProviderUsage | None = None
    balances: list[AiProviderUsage] = Field(default_factory=list)
    quotas: list[AiProviderQuota] = Field(default_factory=list)
    models_source: Literal["provider", "catalog"] = "provider"
    warnings: list[str] = Field(default_factory=list)
    catalog_updated_at: str


GuardRegion = Literal[
    "ap-beijing", "ap-chengdu", "ap-chongqing", "ap-guangzhou", "ap-hongkong",
    "ap-jakarta", "ap-nanjing", "ap-shanghai", "ap-singapore", "eu-frankfurt",
]  # fmt: skip


class AiContentGuardBase(BaseModel):
    """大模型网关的内容安全护栏（腾讯云 WAF 大模型内容审核）。开着时每次大模型调用都过它。"""

    enabled: bool = False
    secret_id: str = Field(default="", max_length=128)

    region: GuardRegion = "ap-guangzhou"
    service_id: str = Field(default="", max_length=128)
    instance_id: str = Field(default="", max_length=128)
    inbound: bool = True
    outbound: bool = True
    on_error: Literal["allow", "block"] = "allow"
    timeout_seconds: float = Field(default=3.0, ge=0.5, le=30)

    stream_step: int = Field(default=1000, ge=200, le=6000)


class AiContentGuard(AiContentGuardBase):
    """读出来的样子：密钥只说有没有，不回明文。"""

    secret_key_set: bool = False


class AiContentGuardSave(AiContentGuardBase):
    """整组保存；`secret_key` 留空 = 不改已存的。"""

    model_config = ConfigDict(extra="forbid")
    secret_key: str | None = Field(default=None, max_length=256)


class AiContentGuardTestItem(BaseModel):
    sample: Literal["normal", "jailbreak"]
    ok: bool
    action: str = ""
    rule_name: str = ""
    message: str = ""


class AiContentGuardEvent(BaseModel):
    """一条内容安全事件（网关的 `ai.content_guard` 审计）。不含原文。"""

    id: int
    occurred_at: datetime
    actor_id: str = ""
    actor_name: str = ""
    actor_email: str = ""
    direction: str = ""
    action: str = ""
    rule_id: str = ""
    rule_name: str = ""
    risk: str = ""
    model: str = ""
    request_id: str = ""


class AiContentGuardEvents(BaseModel):
    total: int
    items: list[AiContentGuardEvent]


class AiGatewaySettingsSave(BaseModel):
    """没带的字段保持原值；两项显式给 null = 清掉（额度 null = 不限）。"""

    model_config = ConfigDict(extra="forbid")
    default_model_id: int | None = None
    daily_token_quota: int | None = Field(default=None, ge=1)

    mcp_disabled_tools: list[str] | None = Field(default=None, max_length=100)

    mcp_people_info: bool | None = None
    content_guard: AiContentGuardSave | None = None


class AiGatewaySettings(BaseModel):
    default_model_id: int | None = None
    daily_token_quota: int | None = None
    mcp_disabled_tools: list[str] = Field(default_factory=list)

    mcp_people_info: bool = False
    content_guard: AiContentGuard = Field(default_factory=AiContentGuard)
    updated_by: str = ""
    updated_at: datetime | None = None


class AiModelChoice(BaseModel):
    """给登录用户看的模型选项：不含服务商地址与密钥。`id` 是 `ai_model.id` 的十进制字符串。"""

    id: str
    label: str
    provider: str
    context_window: int
    max_output_tokens: int
    is_default: bool = False
    price: AiModelPrice | None = None

    thinking: list[AiThinkingOption] = Field(default_factory=list)
    thinking_default: str | None = None

    input_modalities: list[Literal["text", "image"]] = Field(default=["text"])


class McpToolInfo(BaseModel):
    """平台 MCP 接口的一个工具（管理员开关用）：名字、说明、现在是否开着。"""

    name: str
    description: str
    enabled: bool


class McpCatalogTool(BaseModel):
    """平台 MCP 的一个工具（「模型调用」页的工具清单用，登录就能读）：清单由服务端按工具定义和
    `TOOL_SCOPES` 现出，新加的工具自动出现。说明是工具定义原文（给大模型写的，可能是英文），
    界面按工具名优先用自己的中文标题，没有才取说明的第一句。"""

    name: str

    group: str
    description: str

    read_only: bool

    enabled: bool


class AiOutboundCheck(BaseModel):
    """助手服务要连一个独立数据库：问平台这个主机过不过全局出站策略（判断只在平台一处）。"""

    model_config = ConfigDict(extra="forbid")
    host: str = Field(min_length=1, max_length=253)
    port: int = Field(ge=1, le=65535)


class AiModelCheck(BaseModel):
    """体检的一项：最小请求、带工具的请求、流式请求。"""

    name: Literal["basic", "tools", "stream"]
    ok: bool
    message: str


class AiModelTestOut(BaseModel):
    ok: bool
    latency_ms: int
    message: str
    checks: list[AiModelCheck] = Field(default_factory=list)


class AiUsageRow(BaseModel):
    """某个分组（用户 / 日 / 大模型）的区间用量合计；`estimated_requests` 是按字符数估算的次数。"""

    key: str
    label: str
    input_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    output_tokens: int = 0
    requests: int = 0
    estimated_requests: int = 0


class AiUsageReport(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    group_by: Literal["user", "day", "model", "tenant"]
    since: date = Field(alias="from")
    until: date = Field(alias="to")

    daily_token_quota: int | None = None

    tenant_daily_token_quota: int | None = None
    tenant_used_today: int = 0
    rows: list[AiUsageRow]


class AiTenantPolicySave(BaseModel):
    """运营方给一个非默认租户开通 / 调整 AI 助手。

    `daily_token_quota` **没有缺省值**：必须有人明确选“多少”或“不限（null）”，免得忘了填就成了不限。
    开通（`enabled=true`）时 `model_ids` 至少要有一个存在的大模型。"""

    model_config = ConfigDict(extra="forbid")
    enabled: bool
    model_ids: list[int] = Field(default_factory=list, max_length=200)
    daily_token_quota: int | None = Field(ge=1)


class AiTenantPolicyOut(BaseModel):
    tenant_id: str
    enabled: bool

    model_ids: list[int]

    daily_token_quota: int | None
    used_today: int = 0

    has_users: bool = False

    query_replica_ready: bool = False
    updated_by: str = ""
    updated_at: datetime | None = None
