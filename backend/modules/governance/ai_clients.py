from __future__ import annotations

import io
import json
import zipfile

from contracts.ai_clients import (
    AiClientEntry,
    AiClientPackageKind,
    AiClientsInfo,
    AiClientSkill,
    AiClientSnippet,
)
from core.settings import get_settings
from modules.governance import agent_skills, mcp_oauth

PACKAGE_KINDS: tuple[AiClientPackageKind, ...] = ("doubao", "claude", "claude-code")
MCP_PATH = "/api/v1/mcp"
ASSISTANT_MCP_PATH = "/api/v1/assistant/mcp"
LOGO_PATH = "/api/v1/integrations/ai-clients/logo.png"
SERVER_NAME = "shuzi"


DOUBAO_PLUGIN_NAME = "comb-ai"
TITLE = "梳子 AI"
DESCRIPTION = "梳子 AI：按语义模型查数、两期对比归因、找报表、改模型和报表（权限按你本人）。"
PAT_PLACEHOLDER = "Bearer pat_…"


TOKEN_ADVICE = (
    "给 AI 客户端用的令牌请在平台「个人设置 → 个人访问令牌」新建一把「只给 AI 客户端（MCP）」的、"
    "设好有效期，不要和脚本共用——它只能连平台 MCP，按你勾选的权限组限定，在别的接口上不能用。"
)

LICENSE = "AGPL-3.0-only"


def version() -> str:

    release = get_settings().release_version.strip().removeprefix("v").split("+")[0] or "0.0.0"
    return f"{release}+{agent_skills.content_hash()[:8]}"


def resolve_base(fallback: str) -> tuple[str, bool]:

    configured = mcp_oauth.issuer()
    if configured:
        return configured, True
    return fallback.rstrip("/"), False


def server_identity() -> dict[str, object] | None:

    base = mcp_oauth.issuer()
    if not base:
        return None
    return {
        "title": TITLE,
        "websiteUrl": base,
        "icons": [{"src": base + LOGO_PATH, "mimeType": "image/png", "sizes": ["256x256"]}],
    }


def filename(client: AiClientPackageKind, ver: str | None = None) -> str:
    return f"shuzi-{client}-{ver or version()}.zip"


def _folder(client: AiClientPackageKind) -> str:

    return f"shuzi-{client}"


def _snippet(key: str, value: str, fmt: str = "text") -> AiClientSnippet:
    return AiClientSnippet.model_validate({"key": key, "format": fmt, "value": value})


def _stdio_args(mcp_url: str) -> str:
    return f"-y mcp-remote {mcp_url} --transport http-only --header Authorization:${{SHUZI_AUTH}}"


def _mcp_json(mcp_url: str) -> dict[str, object]:

    return {"mcpServers": {SERVER_NAME: {"type": "http", "url": mcp_url}}}


def info(base: str, *, configured: bool, oauth_enabled: bool) -> AiClientsInfo:
    ver = version()
    mcp_url = base + MCP_PATH
    folder = _folder("claude-code")
    return AiClientsInfo(
        version=ver,
        base_url=base,
        base_url_configured=configured,
        oauth_enabled=oauth_enabled,
        mcp_url=mcp_url,
        assistant_mcp_url=base + ASSISTANT_MCP_PATH,
        logo_url=base + LOGO_PATH,
        skills=[
            AiClientSkill(
                name=s.name, description=s.description, version=s.version, updated=s.updated
            )
            for s in agent_skills.skills()
        ],
        clients=[
            AiClientEntry(
                kind="doubao",
                package_filename=filename("doubao", ver),
                snippets=[
                    _snippet("server_name", SERVER_NAME),
                    _snippet("mcp_url", mcp_url),
                    _snippet("http_header", f"Authorization: {PAT_PLACEHOLDER}"),
                    _snippet("stdio_command", "npx", "shell"),
                    _snippet("stdio_args", _stdio_args(mcp_url), "shell"),
                    _snippet("stdio_env", f"SHUZI_AUTH={PAT_PLACEHOLDER}"),
                ],
            ),
            AiClientEntry(
                kind="claude",
                package_filename=filename("claude", ver),
                snippets=[_snippet("server_name", SERVER_NAME), _snippet("mcp_url", mcp_url)],
            ),
            AiClientEntry(
                kind="claude-code",
                package_filename=filename("claude-code", ver),
                snippets=[
                    _snippet("marketplace_add", f"/plugin marketplace add ./{folder}", "shell"),
                    _snippet("plugin_install", "/plugin install shuzi@shuzi", "shell"),
                    _snippet(
                        "mcp_add",
                        f"claude mcp add --transport http {SERVER_NAME} {mcp_url}",
                        "shell",
                    ),
                    _snippet("mcp_json", json.dumps(_mcp_json(mcp_url), indent=2), "json"),
                ],
            ),
            AiClientEntry(
                kind="chatgpt",
                snippets=[_snippet("server_name", SERVER_NAME), _snippet("mcp_url", mcp_url)],
            ),
        ],
    )


def _json(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def _skill_lines(skills: list[agent_skills.Skill]) -> str:
    return "\n".join(f"- `{s.name}`（版本 {s.version}）：{s.description}" for s in skills)


def _doubao_plugin(
    archive: zipfile.ZipFile, base: str, ver: str, skills: list[agent_skills.Skill]
) -> None:

    display = agent_skills.display()
    agent_skills.add(
        archive,
        "plugin.json",
        _json(
            {
                "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
                "name": DOUBAO_PLUGIN_NAME,
                "version": ver.split("+")[0],
                "description": DESCRIPTION,
                "extensions": {
                    "com.doubao": {
                        "icon": "./com.doubao/assets/icon.png",
                        "displayName": {"zh": "梳子 AI", "en": "Comb AI"},
                        "displayDescription": {
                            "zh": "用企业统一的指标口径查数、做对比与归因分析、查找已有图表和看板；"
                            "数据权限与你在梳子 AI 里的一致。"
                        },
                        "mcpServers": {
                            DOUBAO_PLUGIN_NAME: {
                                "displayName": {"zh": "梳子语义查询"},
                                "displayDescription": {
                                    "zh": "列出有权限的语义模型、取数、取值、"
                                    "两期对比与归因、查找报表。"
                                },
                            }
                        },
                    }
                },
            }
        ),
    )
    agent_skills.add(
        archive,
        "mcp.json",
        _json(
            {
                "mcpServers": {
                    DOUBAO_PLUGIN_NAME: {"type": "streamable-http", "url": base + MCP_PATH}
                }
            }
        ),
    )
    agent_skills.add(archive, "com.doubao/assets/icon.png", agent_skills.LOGO_512.read_bytes())
    for skill in skills:
        agent_skills.add_skill(archive, skill.path, "skills/", display[skill.name])


def _claude_readme(base: str, ver: str, skills: list[agent_skills.Skill]) -> str:
    mcp_url = base + MCP_PATH
    return f"""# Claude 网页 / 桌面版接入梳子 AI

版本：{ver}　平台地址：{base}

## 一、加连接器

「Customize → Connectors → Add custom connector」：名字填 `{SERVER_NAME}`，URL 填 `{mcp_url}`，
按提示用平台账号登录授权（OAuth）。平台要能从公网经 HTTPS 访问，
并由管理员打开「允许外部 AI 客户端接入」。

## 二、装技能

「Customize → Skills」逐个上传 `skills/` 下的 zip（每个 zip 顶层就是技能目录）：

{_skill_lines(skills)}

数据按你本人的权限返回，权限和行权限都由平台执行。
"""


def _claude_code_readme(base: str, ver: str, folder: str) -> str:
    mcp_url = base + MCP_PATH
    return f"""# Claude Code 插件：梳子 AI

版本：{ver}　平台地址：{base}

这个目录是一个本地插件市场，里面一个插件 `shuzi`：平台 MCP 连接（`{mcp_url}`）+ 五份技能。

## 安装

在这个目录的上一级打开 Claude Code，依次执行：

```
/plugin marketplace add ./{folder}
/plugin install shuzi@shuzi
```

第一次调用时 Claude Code 会打开浏览器让你登录平台授权
（OAuth，推荐；平台要由管理员打开「允许外部 AI 客户端接入」）。

## 改用个人访问令牌（连不上 OAuth 时才用）

平台没开 OAuth、或平台只在内网时，改用个人访问令牌。{TOKEN_ADVICE}
把 `plugins/shuzi/.mcp.json` 改成：

```json
{{
  "mcpServers": {{
    "{SERVER_NAME}": {{
      "type": "http",
      "url": "{mcp_url}",
      "headers": {{ "Authorization": "Bearer ${{SHUZI_TOKEN}}" }}
    }}
  }}
}}
```

再在启动 Claude Code 的环境里设 `SHUZI_TOKEN=pat_…`
（也可以直接把令牌写进去，但不要把这个文件提交到别处）。

## 更新

平台个人设置里显示当前版本；版本变了重新下载这个包，执行 `/plugin marketplace update shuzi`。
"""


def _skills_dir(archive: zipfile.ZipFile, prefix: str, skills: list[agent_skills.Skill]) -> None:
    for skill in skills:
        agent_skills.add(
            archive, f"{prefix}skills/{skill.name}.zip", agent_skills.skill_zip(skill.path)
        )


def package(client: AiClientPackageKind, base: str) -> tuple[str, bytes]:

    ver = version()
    folder = _folder(client)
    prefix = folder + "/"
    logo = agent_skills.LOGO.read_bytes()

    limit = (
        agent_skills.CLAUDE_MAX_DESCRIPTION if client == "claude" else agent_skills.MAX_DESCRIPTION
    )
    skills = agent_skills.skills(max_description=limit)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        if client == "doubao":
            _doubao_plugin(archive, base, ver, skills)
        elif client == "claude":
            agent_skills.add(
                archive, prefix + "README.md", _claude_readme(base, ver, skills).encode("utf-8")
            )
            agent_skills.add(archive, prefix + "logo.png", logo)
            _skills_dir(archive, prefix, skills)
        else:
            _claude_code(archive, prefix, base, ver, folder, skills, logo)
    return filename(client, ver), buffer.getvalue()


def _claude_code(
    archive: zipfile.ZipFile,
    prefix: str,
    base: str,
    ver: str,
    folder: str,
    skills: list[agent_skills.Skill],
    logo: bytes,
) -> None:
    plugin = prefix + "plugins/shuzi/"
    agent_skills.add(
        archive,
        prefix + ".claude-plugin/marketplace.json",
        _json(
            {
                "name": "shuzi",
                "owner": {"name": TITLE},
                "description": DESCRIPTION,
                "plugins": [
                    {
                        "name": "shuzi",
                        "source": "./plugins/shuzi",
                        "version": ver,
                        "description": DESCRIPTION,
                    }
                ],
            }
        ),
    )
    agent_skills.add(
        archive,
        plugin + ".claude-plugin/plugin.json",
        _json(
            {
                "name": "shuzi",
                "displayName": TITLE,
                "version": ver,
                "description": DESCRIPTION,
                "author": {"name": TITLE},
                "homepage": base,
                "license": LICENSE,
                "icon": "./logo.png",
            }
        ),
    )
    agent_skills.add(archive, plugin + ".mcp.json", _json(_mcp_json(base + MCP_PATH)))
    agent_skills.add(archive, plugin + "logo.png", logo)
    for skill in skills:
        agent_skills.add_skill(archive, skill.path, plugin + "skills/")
    agent_skills.add(
        archive, prefix + "README.md", _claude_code_readme(base, ver, folder).encode("utf-8")
    )
