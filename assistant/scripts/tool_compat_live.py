#!/usr/bin/env python


from __future__ import annotations

import os
import sys
import uuid
from pathlib import Path
from typing import Any

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pydantic_ai.models import ModelRequestParameters  # noqa: E402
from pydantic_ai.tools import ToolDefinition  # noqa: E402

from shuzi_assistant.agent import make_model  # noqa: E402
from shuzi_assistant.auth import Principal  # noqa: E402
from shuzi_assistant.local_tools import SkillAccess, build_local_toolset  # noqa: E402
from shuzi_assistant.platform import MCP_META, mcp_headers  # noqa: E402


async def _nothing(_query_id: str | None) -> None:
    return None


def _local_definitions() -> list[ToolDefinition]:
    toolset = build_local_toolset(
        lookup=_nothing,
        chart_versions={},
        db=None,  # type: ignore[arg-type]
        session_id=uuid.uuid4(),
        skills=SkillAccess({"demo": "正文"}),
    )
    return [tool.tool_def for tool in toolset.tools.values()]


def _platform_definitions(client: httpx.Client, platform: str) -> list[ToolDefinition]:
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {"_meta": MCP_META}}
    response = client.post(f"{platform}/api/v1/mcp", json=body, headers=mcp_headers("tools/list"))
    response.raise_for_status()
    return [
        ToolDefinition(
            name=t["name"],
            description=t.get("description"),
            parameters_json_schema=t["inputSchema"],
        )
        for t in response.json()["result"]["tools"]
    ]


def main() -> int:
    token = os.environ.get("ASSISTANT_COMPAT_TOKEN", "")
    platform = os.environ.get("ASSISTANT_COMPAT_PLATFORM", "http://127.0.0.1:8000").rstrip("/")
    if not token:
        print("缺 ASSISTANT_COMPAT_TOKEN（用户的个人访问令牌或登录令牌）", file=sys.stderr)
        return 2
    principal = Principal("default", "compat", "viewer", "compat", token)
    mapper: Any = make_model(platform, principal)
    with httpx.Client(headers={"Authorization": f"Bearer {token}"}, timeout=120) as client:
        definitions = _platform_definitions(client, platform) + _local_definitions()

        prepared = mapper.customize_request_parameters(
            ModelRequestParameters(function_tools=definitions)
        )
        tools = [mapper._map_tool_definition(d, {}) for d in prepared.function_tools]
        models = client.get(f"{platform}/api/v1/ai/llm/models").json()
        failed = 0
        for model in models:
            body = {
                "model": model["id"],
                "messages": [{"role": "user", "content": "回一个字：好"}],
                "tools": tools,
                "tool_choice": "auto",
                "max_tokens": 32,
            }
            got = client.post(f"{platform}/api/v1/ai/llm/v1/chat/completions", json=body)
            ok = got.status_code == 200
            failed += not ok
            verdict = "通过" if ok else "不通过"
            print(f"{verdict}  {model['label']}（{len(tools)} 个工具）  HTTP {got.status_code}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
