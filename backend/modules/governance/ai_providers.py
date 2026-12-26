from dataclasses import dataclass
from typing import Literal

from contracts.ai_agent import AiProviderPreset, ApiFormat
from contracts.errors import InvalidRequestError
from db.models import AiProvider


@dataclass(frozen=True)
class PresetModel:
    id: str
    context_window: int
    max_output_tokens: int
    label: str = ""


@dataclass(frozen=True)
class Preset:
    id: str
    name: str
    base_url: str
    catalog_provider: str = ""
    usage: str = ""
    usage_path: str = ""
    kind: Literal["openai", "newapi"] = "openai"
    description: str = ""
    docs_url: str = ""
    api_format: ApiFormat = "openai_chat"

    anthropic_base_url: str = ""

    models: tuple[PresetModel, ...] = ()

    def url_for(self, api_format: str) -> str:

        if api_format == self.api_format:
            return self.base_url
        return self.anthropic_base_url if api_format == "anthropic" else ""


PRESETS = (
    Preset(
        "newapi",
        "New API",
        "",
        kind="newapi",
        description="自建网关；自动读取型号、供应商和当前密钥额度。",
    ),
    Preset(
        "deepseek",
        "DeepSeek",
        "https://api.deepseek.com/v1",
        "deepseek",
        "deepseek",
        "/user/balance",
        docs_url="https://api-docs.deepseek.com",
        anthropic_base_url="https://api.deepseek.com/anthropic",
    ),
    Preset(
        "moonshot-cn",
        "Kimi / Moonshot · 中国",
        "https://api.moonshot.cn/v1",
        "moonshotai-cn",
        "moonshot",
        "/v1/users/me/balance",
        docs_url="https://platform.moonshot.cn/docs",
        anthropic_base_url="https://api.moonshot.cn/anthropic",
    ),
    Preset(
        "moonshot-global",
        "Kimi / Moonshot · Global",
        "https://api.moonshot.ai/v1",
        "moonshotai",
        "moonshot",
        "/v1/users/me/balance",
        anthropic_base_url="https://api.moonshot.ai/anthropic",
    ),
    Preset(
        "kimi-code-cn",
        "Kimi Code · 中国",
        "https://api.kimi.com/coding/v1",
        "kimi-code-plan-cn",
        "kimi",
        "/coding/v1/usages",
        description="Coding Plan 专用密钥；与普通 Moonshot API 区分。",
        anthropic_base_url="https://api.kimi.com/coding",
    ),
    Preset(
        "kimi-code-global",
        "Kimi Code · Global",
        "https://api.kimi.ai/coding/v1",
        "kimi-code-plan-global",
        "kimi",
        "/coding/v1/usages",
        anthropic_base_url="https://api.kimi.ai/coding",
    ),
    Preset(
        "volcengine",
        "字节 / 火山方舟 · 按量付费",
        "https://ark.cn-beijing.volces.com/api/v3",
        "volcengine",
        description="使用方舟 API Key；账户额度查询另需 AK/SK，目前未配置。",
        docs_url="https://www.volcengine.com/docs/82379",
        anthropic_base_url="https://ark.cn-beijing.volces.com/api/compatible",
    ),
    Preset(
        "volcengine-coding",
        "字节 / 火山方舟 · Coding Plan",
        "https://ark.cn-beijing.volces.com/api/coding/v3",
        "volcengine-coding-plan",
        description="Coding Plan 专用密钥；额度查询另需账户级 AK/SK，目前未配置。",
        anthropic_base_url="https://ark.cn-beijing.volces.com/api/coding",
    ),
    Preset(
        "volcengine-agent",
        "字节 / 火山方舟 · Agent Plan",
        "https://ark.cn-beijing.volces.com/api/plan/v3",
        "volcengine-coding-plan",
        description="Agent Plan 专用地址；额度查询另需账户级 AK/SK，目前未配置。",
        anthropic_base_url="https://ark.cn-beijing.volces.com/api/plan",
        models=(PresetModel("ark-code-latest", 256_000, 256_000, "Ark Code Latest"),),
    ),
    Preset(
        "zhipu-cn",
        "智谱 GLM · 按量付费",
        "https://open.bigmodel.cn/api/paas/v4",
        "zhipuai",
        docs_url="https://docs.bigmodel.cn",
        anthropic_base_url="https://open.bigmodel.cn/api/anthropic",
    ),
    Preset(
        "zhipu-code-cn",
        "智谱 GLM · Coding Plan",
        "https://open.bigmodel.cn/api/coding/paas/v4",
        "zhipuai-coding-plan",
        "zhipu",
        "/api/monitor/usage/quota/limit",
        description="Coding Plan 专用地址；读取套餐窗口额度。",
    ),
    Preset(
        "zai",
        "Z.AI GLM · 按量付费",
        "https://api.z.ai/api/paas/v4",
        "zai",
        anthropic_base_url="https://api.z.ai/api/anthropic",
    ),
    Preset(
        "zai-code",
        "Z.AI GLM · Coding Plan",
        "https://api.z.ai/api/coding/paas/v4",
        "zai-coding-plan",
        "zhipu",
        "/api/monitor/usage/quota/limit",
    ),
    Preset(
        "alibaba-cn",
        "通义千问 / 百炼 · 中国",
        "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "alibaba-cn",
        docs_url="https://help.aliyun.com/zh/model-studio",
        anthropic_base_url="https://dashscope.aliyuncs.com/apps/anthropic",
    ),
    Preset(
        "alibaba-global",
        "通义千问 / 百炼 · Global",
        "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
        "alibaba",
    ),
    Preset(
        "alibaba-code-cn",
        "百炼 · Coding Plan 中国",
        "https://coding.dashscope.aliyuncs.com/v1",
        "alibaba-coding-plan-cn",
        anthropic_base_url="https://coding.dashscope.aliyuncs.com/apps/anthropic",
    ),
    Preset(
        "alibaba-code-global",
        "百炼 · Coding Plan Global",
        "https://coding-intl.dashscope.aliyuncs.com/v1",
        "alibaba-coding-plan",
        anthropic_base_url="https://coding-intl.dashscope.aliyuncs.com/apps/anthropic",
    ),
    Preset(
        "minimax-cn",
        "MiniMax · 中国",
        "https://api.minimax.cn/v1",
        "minimax-cn",
        docs_url="https://platform.minimax.cn/docs",
        anthropic_base_url="https://api.minimax.cn/anthropic",
    ),
    Preset(
        "minimax-global",
        "MiniMax · Global",
        "https://api.minimax.io/v1",
        "minimax",
        "minimax",
        "/v1/api/openplatform/coding_plan/remains",
        anthropic_base_url="https://api.minimax.io/anthropic",
    ),
    Preset(
        "siliconflow-cn",
        "硅基流动 · 中国",
        "https://api.siliconflow.cn/v1",
        "siliconflow-cn",
        "siliconflow",
        "/v1/user/info",
        anthropic_base_url="https://api.siliconflow.cn",
    ),
    Preset(
        "siliconflow-global",
        "SiliconFlow · Global",
        "https://api.siliconflow.com/v1",
        "siliconflow",
        "siliconflow",
        "/v1/user/info",
        anthropic_base_url="https://api.siliconflow.com",
    ),
    Preset(
        "openrouter",
        "OpenRouter",
        "https://openrouter.ai/api/v1",
        "openrouter",
        "openrouter",
        "/api/v1/credits",
        docs_url="https://openrouter.ai/docs",
        anthropic_base_url="https://openrouter.ai/api",
    ),
    Preset(
        "stepfun",
        "阶跃星辰 / StepFun",
        "https://api.stepfun.com/v1",
        "stepfun",
        "stepfun",
        "/v1/accounts",
    ),
    Preset(
        "novita",
        "Novita AI",
        "https://api.novita.ai/openai/v1",
        "novita-ai",
        anthropic_base_url="https://api.novita.ai/anthropic",
    ),
    Preset("openai", "OpenAI", "https://api.openai.com/v1", "openai"),
    Preset(
        "anthropic",
        "Anthropic（Claude 官方）",
        "https://api.anthropic.com",
        "anthropic",
        api_format="anthropic",
        docs_url="https://docs.anthropic.com",
    ),
    Preset(
        "custom",
        "其他 OpenAI 兼容服务",
        "",
        description="自定义地址；仍从当前服务商获取型号并匹配规格。",
    ),
)


def require(preset_id: str) -> Preset:
    preset = next((p for p in PRESETS if p.id == preset_id), None)
    if preset is None:
        raise InvalidRequestError("未知的 AI 服务商预设")
    return preset


def for_provider(provider: AiProvider) -> Preset | None:
    requested = getattr(provider, "preset_id", None)
    candidates = [require(requested)] if requested else PRESETS
    api_format = getattr(provider, "api_format", "openai_chat")
    return next(
        (
            p
            for p in candidates
            if p.kind == provider.kind
            and (url := p.url_for(api_format))
            and url.rstrip("/") == provider.base_url.rstrip("/")
        ),
        None,
    )


def public_presets() -> list[AiProviderPreset]:
    return [
        AiProviderPreset(
            id=p.id,
            name=p.name,
            base_url=p.base_url,
            kind=p.kind,
            api_format=p.api_format,
            anthropic_base_url=p.anthropic_base_url,
            description=p.description,
            docs_url=p.docs_url,
        )
        for p in PRESETS
    ]
