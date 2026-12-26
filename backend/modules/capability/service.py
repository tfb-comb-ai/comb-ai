from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from contracts.capability import (
    PluginUpload,
    RefreshResult,
    SandboxHealth,
    ToolResult,
    ToolSpec,
)
from contracts.errors import AppError, ErrorCode, InvalidRequestError
from core.settings import get_settings
from modules.capability import mcp, openapi, package, plugin, repository
from modules.data_platform import outbound_policy


def plugin_root() -> Path:

    root = get_settings().plugin_root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def health() -> SandboxHealth:

    settings = get_settings()
    ok, reason = plugin.health(settings.plugin_python)
    version = ""
    if ok:
        try:
            version = package.find_python(settings.plugin_python)
        except AppError:
            version = ""
    return SandboxHealth(ok=ok, reason=reason, runtime_ready=ok, runtime_version=version)


def _installed(session: Session, provider_id: str) -> package.Installed:
    capability = repository.get(session, provider_id)
    digest = capability.source.package_digest
    if not digest:
        raise InvalidRequestError("这个能力还没有上传插件包", code=ErrorCode.INVALID_CONFIG)
    root = plugin_root() / digest
    if not (root / "manifest.yaml").exists():
        raise InvalidRequestError(
            f"插件包 {digest[:12]} 在磁盘上找不到了。重新上传一次。",
            code=ErrorCode.INVALID_CONFIG,
        )
    return package.unpack_installed(root, digest)


def discover(session: Session, provider_id: str) -> list[ToolSpec]:

    capability = repository.get(session, provider_id)
    credentials = repository.plain_credentials(session, provider_id)

    if capability.kind == "openapi":
        return openapi.discover(capability.source.schema_text, capability.source.base_url)
    if capability.kind == "mcp":
        return mcp.discover(
            capability.source.server_url,
            credentials=credentials,
            outbound_policy=outbound_policy.rules(session),
            timeout_s=capability.timeout_seconds,
        )
    return plugin.discover(_installed(session, provider_id))


def refresh(session: Session, provider_id: str, *, actor: str = "") -> RefreshResult:

    tools = discover(session, provider_id)
    version, created, diff = repository.save_version(session, provider_id, tools, actor=actor)
    return RefreshResult(
        provider_id=provider_id,
        version=version,
        created=created,
        diff=diff,
        tools=tools,
    )


def invoke(
    session: Session,
    provider_id: str,
    tool_name: str,
    parameters: dict[str, Any],
    *,
    version: int = 0,
) -> ToolResult:

    capability = repository.get(session, provider_id)
    if not capability.enabled:
        raise InvalidRequestError(
            f"能力「{capability.label}」被停用了", code=ErrorCode.INVALID_CONFIG
        )
    pinned = version or capability.latest_version
    if not pinned:
        raise InvalidRequestError(
            f"能力「{capability.label}」还没有发现过工具，先点一次「刷新」",
            code=ErrorCode.INVALID_CONFIG,
        )
    tool = repository.require_tool(session, provider_id, pinned, tool_name)
    credentials = repository.plain_credentials(session, provider_id)
    policy = outbound_policy.rules(session)

    started = time.monotonic()
    if capability.kind == "openapi":
        result = openapi.invoke(
            tool,
            parameters,
            credentials=credentials,
            outbound_policy=policy,
            timeout_s=capability.timeout_seconds,
        )
    elif capability.kind == "mcp":
        result = mcp.invoke(
            capability.source.server_url,
            tool_name,
            parameters,
            credentials=credentials,
            outbound_policy=policy,
            timeout_s=capability.timeout_seconds,
        )
    else:
        result = plugin.invoke(
            _installed(session, provider_id),
            tool,
            parameters,
            credentials=credentials,
            outbound_policy=policy,
            timeout_s=capability.timeout_seconds,
            memory_mb=capability.memory_mb,
        )
    if not result.duration_ms:
        result.duration_ms = int((time.monotonic() - started) * 1000)
    return result


def install_package(blob: bytes) -> PluginUpload:

    installed = package.unpack(blob, plugin_root())
    info = package.describe(installed)
    if not info.tool_providers:
        extra = ""
        if info.unsupported:
            extra = f"它提供的是：{'、'.join(info.unsupported)}，本期还不支持。"
        raise InvalidRequestError(
            f"这个包里没有 tool 类型的扩展。{extra}", code=ErrorCode.INVALID_CONFIG
        )
    settings = get_settings()
    package.build_venv(installed, python=settings.plugin_python)
    return info


__all__ = ["discover", "health", "install_package", "invoke", "plugin_root", "refresh"]
