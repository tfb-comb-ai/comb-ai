from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from shuzi_assistant import config_store
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import ChatOptions, ModelChoice

router = APIRouter(prefix="/api/v1/assistant", tags=["assistant"])


EXAMPLES = [
    "上个月各区域的营收是多少？",
    "按月看今年的营收趋势",
    "写一份上个月的营收分析报告，包含区域对比和趋势",
    "把这个模型的收入口径改成不含税，需要改哪些地方？",
]


@router.get("/options", response_model=ChatOptions)
async def chat_options(
    request: Request, principal: Principal = Depends(current_principal)
) -> ChatOptions:
    state = request.app.state
    choices = await state.platform.list_models(principal.token)
    async with state.db.session() as s:
        settings = await config_store.tenant_settings(
            s, principal.tenant_id, state.settings.max_tool_rounds
        )
    return ChatOptions(
        models=[
            ModelChoice(
                id=c.id,
                label=c.label,
                provider=c.provider,
                context_window=c.context_window,
                max_output_tokens=c.max_output_tokens,
                is_default=c.is_default,
                thinking=list(c.thinking),
                thinking_default=c.thinking_default,
                input_modalities=list(c.input_modalities),
            )
            for c in choices
        ],
        default_model=next((c.id for c in choices if c.is_default), None),
        examples=EXAMPLES,
        auto_apply_allowed=settings.auto_apply,
        page_sources=settings.page_sources,
    )
