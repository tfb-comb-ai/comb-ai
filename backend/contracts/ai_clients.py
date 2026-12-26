from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict

AiClientKind = Literal["doubao", "claude", "claude-code", "chatgpt"]

AiClientPackageKind = Literal["doubao", "claude", "claude-code"]


AiClientSnippetKey = Literal[
    "mcp_url",
    "http_header",
    "stdio_command",
    "stdio_args",
    "stdio_env",
    "server_name",
    "marketplace_add",
    "plugin_install",
    "mcp_add",
    "mcp_json",
]


class AiClientSnippet(BaseModel):
    """一段可复制的值。`format` 只管界面怎么显示（单行文字 / 命令 / JSON 代码块）。"""

    model_config = ConfigDict(extra="forbid")

    key: AiClientSnippetKey
    format: Literal["text", "shell", "json"]
    value: str


class AiClientSkill(BaseModel):
    """一份技能：名字（= 目录名）、frontmatter 里的描述、版本和更新日期。"""

    model_config = ConfigDict(extra="forbid")

    name: str
    description: str

    version: str

    updated: str | None = None


class AiClientEntry(BaseModel):
    """一个客户端的接入信息。"""

    model_config = ConfigDict(extra="forbid")

    kind: AiClientKind

    package_filename: str | None = None
    snippets: list[AiClientSnippet]


class AiClientsInfo(BaseModel):
    """「接入 AI 客户端」整块的数据。"""

    model_config = ConfigDict(extra="forbid")

    version: str

    base_url: str

    base_url_configured: bool

    oauth_enabled: bool

    mcp_url: str

    assistant_mcp_url: str

    logo_url: str
    skills: list[AiClientSkill]
    clients: list[AiClientEntry]
