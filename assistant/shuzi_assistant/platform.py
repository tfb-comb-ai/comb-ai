from __future__ import annotations

import hashlib
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import httpx

from shuzi_assistant.auth import Principal, bearer
from shuzi_assistant.errors import AUTH_EXPIRED_TEXT, LEGAL_RECONSENT_TEXT, AssistantError

_CACHE_LIMIT = 1024


MCP_PROTOCOL = "2026-07-28"
MCP_META: dict[str, Any] = {
    "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL,
    "io.modelcontextprotocol/clientCapabilities": {},
}


VIA_ASSISTANT = {"X-Shuzi-Via": "assistant", "X-Shuzi-Assistant-Tools": "source_query"}

PLATFORM_WRITE_TOOLS = frozenset(
    {"code_save", "code_apply_check", "code_apply", "code_apply_status"}
)


def mcp_headers(method: str, name: str | None = None) -> dict[str, str]:

    headers = {**VIA_ASSISTANT, "MCP-Protocol-Version": MCP_PROTOCOL, "Mcp-Method": method}
    return {**headers, "Mcp-Name": name} if name is not None else headers


@dataclass(frozen=True)
class LlmInfo:
    model: str
    context_window: int | None


@dataclass(frozen=True)
class ModelChoice:
    id: str
    label: str
    provider: str
    context_window: int
    max_output_tokens: int
    is_default: bool

    price: dict[str, Any] | None = None

    thinking: tuple[dict[str, str], ...] = ()
    thinking_default: str | None = None

    input_modalities: tuple[str, ...] = ("text",)

    def thinking_label(self, level_id: str) -> str | None:
        return next((t["label"] for t in self.thinking if t["id"] == level_id), None)


class PlatformClient:
    def __init__(
        self,
        base_url: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        ttl: float = 5.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._http = httpx.AsyncClient(base_url=base_url, transport=transport, timeout=10.0)
        self._ttl = ttl
        self._clock = clock
        self._cache: dict[str, tuple[float, Principal]] = {}
        self._info: dict[str, tuple[float, LlmInfo | None]] = {}
        self._models: dict[str, tuple[float, list[ModelChoice]]] = {}
        self._oauth: dict[str, tuple[float, bool]] = {}

    async def aclose(self) -> None:
        await self._http.aclose()

    async def whoami(
        self,
        token: str,
        *,
        fresh: bool = False,
        environment_id: str | None = None,
        audience: str | None = None,
    ) -> Principal:

        key = ":".join(
            (hashlib.sha256(token.encode()).hexdigest(), environment_id or "", audience or "")
        )
        now = self._clock()
        hit = self._cache.get(key)
        if hit and now < hit[0] and not fresh:
            return hit[1]
        try:
            headers = bearer(token)
            if environment_id is not None:
                headers["X-Shuzi-Environment"] = environment_id
            params = {"audience": audience} if audience is not None else None
            response = await self._http.get("/api/v1/auth/me", headers=headers, params=params)
        except httpx.HTTPError as exc:
            raise AssistantError("PLATFORM_UNAVAILABLE", "平台暂时不可用", 502) from exc
        if environment_id is not None and response.status_code in (403, 404):
            self._cache.pop(key, None)
            if response.status_code == 403:
                raise AssistantError(
                    "FORBIDDEN", "无权查看当前环境，请返回生产或选择有权限的环境。", 403
                )
            raise AssistantError(
                "NOT_FOUND", "当前查看的环境不存在，请返回生产或重新选择环境。", 404
            )
        if response.status_code in (401, 403):
            self._cache.pop(key, None)
            raise AssistantError("UNAUTHENTICATED", AUTH_EXPIRED_TEXT, 401)
        if response.status_code != 200:
            raise AssistantError("PLATFORM_UNAVAILABLE", "平台暂时不可用", 502)
        who = response.json()
        if who.get("legal_reconsent"):
            self._cache.pop(key, None)
            raise AssistantError("LEGAL_RECONSENT_REQUIRED", LEGAL_RECONSENT_TEXT, 403)
        granted = who.get("audience")

        if granted is not None and (
            audience is None or granted.rstrip("/") != audience.rstrip("/")
        ):
            self._cache.pop(key, None)
            raise AssistantError("UNAUTHENTICATED", "这个令牌只能用于它授权的 MCP 接口", 401)
        scopes = who.get("scopes")
        principal = Principal(
            tenant_id=who["tenant_id"],
            actor_id=who["actor_id"],
            role=who["role"],
            display_name=who.get("display_name") or "",
            token=token,
            environment_id=environment_id,
            audience=granted,
            scopes=tuple(str(x) for x in scopes) if isinstance(scopes, list) else None,
            client_id=str(who["client_id"]) if who.get("client_id") else None,
        )
        if len(self._cache) >= _CACHE_LIMIT:
            self._cache.clear()
        self._cache[key] = (now + self._ttl, principal)
        return principal

    async def oauth_enabled(self, path: str) -> bool:

        now = self._clock()
        hit = self._oauth.get(path)
        if hit and now < hit[0]:
            return hit[1]
        try:
            response = await self._http.get(
                f"/.well-known/oauth-protected-resource{path}", timeout=5.0
            )
            value = response.status_code == 200
        except httpx.HTTPError:
            value = False
        self._oauth[path] = (now + 10.0, value)
        return value

    async def check_db_host(self, token: str, host: str, port: int) -> None:

        try:
            response = await self._http.post(
                "/api/v1/admin/ai/outbound-check",
                json={"host": host, "port": port},
                headers=bearer(token),
            )
        except httpx.HTTPError as exc:
            raise AssistantError("PLATFORM_UNAVAILABLE", "平台暂时不可用", 502) from exc
        if response.status_code == 204:
            return
        if response.status_code in (400, 403):
            try:
                message = str(response.json()["error"]["message"])
            except (ValueError, KeyError, TypeError):
                message = "这个数据库主机不在出站访问的允许范围内"
            raise AssistantError("OUTBOUND_HOST_DENIED", message, 400)
        raise AssistantError("PLATFORM_UNAVAILABLE", "平台暂时不可用", 502)

    async def list_models(self, token: str, *, ttl: float = 30.0) -> list[ModelChoice]:

        key = hashlib.sha256(token.encode()).hexdigest()
        now = self._clock()
        hit = self._models.get(key)
        if hit and now < hit[0]:
            return hit[1]
        try:
            response = await self._http.get("/api/v1/ai/llm/models", headers=bearer(token))
        except httpx.HTTPError:
            return []
        if response.status_code != 200:
            return []
        models = [
            ModelChoice(
                id=str(item["id"]),
                label=str(item.get("label") or item["id"]),
                provider=str(item.get("provider", "")),
                context_window=int(item.get("context_window") or 0),
                max_output_tokens=int(item.get("max_output_tokens") or 0),
                is_default=bool(item.get("is_default")),
                price=item.get("price") or None,
                thinking=tuple(
                    {"id": str(t["id"]), "label": str(t["label"])}
                    for t in item.get("thinking") or []
                ),
                thinking_default=item.get("thinking_default"),
                input_modalities=tuple(str(m) for m in item.get("input_modalities") or ["text"]),
            )
            for item in response.json()
        ]
        if len(self._models) >= _CACHE_LIMIT:
            self._models.clear()
        self._models[key] = (now + ttl, models)
        return models

    async def run_query(self, principal: Principal, body: dict[str, Any]) -> dict[str, Any]:

        try:
            response = await self._http.post(
                "/api/v1/query", json=body, headers=principal.platform_headers, timeout=120.0
            )
        except httpx.HTTPError as exc:
            raise AssistantError("PLATFORM_UNAVAILABLE", "平台暂时不可用", 502) from exc
        if response.status_code >= 400:
            try:
                message = str(response.json()["error"]["message"])
            except (ValueError, KeyError, TypeError):
                message = f"平台返回 HTTP {response.status_code}"
            raise AssistantError("QUERY_FAILED", message, response.status_code)
        result: dict[str, Any] = response.json()
        return result

    async def data_scope(
        self,
        principal: Principal,
        space_id: str,
        model_ids: list[str],
        table_ids: list[str] | None = None,
    ) -> tuple[dict[str, str | None], dict[str, str | None]]:

        scopes: dict[str, str | None] = {}
        tables: dict[str, str | None] = {}
        models = list(dict.fromkeys(model_ids))
        table_list = list(dict.fromkeys(table_ids or []))
        for start in range(0, max(len(models), len(table_list)), 50):
            body: dict[str, Any] = {"model_ids": models[start : start + 50]}
            if chunk := table_list[start : start + 50]:
                body["table_ids"] = chunk
            try:
                response = await self._http.post(
                    f"/api/v1/spaces/{space_id}/data-scope",
                    json=body,
                    headers=principal.platform_headers,
                    timeout=30.0,
                )
            except httpx.HTTPError as exc:
                raise AssistantError("PLATFORM_UNAVAILABLE", "平台暂时不可用", 502) from exc
            if response.status_code >= 400:
                raise AssistantError(
                    "NOT_FOUND" if response.status_code == 404 else "PLATFORM_ERROR",
                    "空间不存在或没有权限"
                    if response.status_code == 404
                    else "平台拒绝了数据范围查询",
                    response.status_code,
                )
            payload = response.json()
            scopes.update(payload.get("scopes") or {})
            tables.update(payload.get("tables") or {})
        return scopes, tables

    async def agents_chain(
        self, principal: Principal, space_id: str, objects: list[tuple[str, str]]
    ) -> dict[str, Any] | None:

        try:
            response = await self._http.post(
                f"/api/v1/spaces/{space_id}/code/agents",
                json={
                    "objects": [{"kind": k, "code": c} for k, c in objects[:50]],
                    "directories": [],
                },
                headers=principal.platform_headers,
                timeout=15.0,
            )
        except httpx.HTTPError:
            return None
        if response.status_code != 200:
            return None
        return dict(response.json())

    async def objects_status(
        self, principal: Principal, space_id: str, objects: list[tuple[str, str]]
    ) -> dict[tuple[str, str], str]:

        out: dict[tuple[str, str], str] = {}
        wanted = list(dict.fromkeys(objects))
        for start in range(0, len(wanted), 50):
            chunk = wanted[start : start + 50]
            try:
                response = await self._http.post(
                    f"/api/v1/spaces/{space_id}/code/objects/status",
                    json={"objects": [{"kind": k, "code": c} for k, c in chunk]},
                    headers=principal.platform_headers,
                    timeout=15.0,
                )
            except httpx.HTTPError:
                return {}
            if response.status_code == 404 and _space_unreachable(response):
                out.update({key: "missing" for key in chunk})
                continue
            if response.status_code != 200:
                return {}
            try:
                out.update(
                    {(str(o["kind"]), str(o["code"])): str(o["status"]) for o in response.json()}
                )
            except (ValueError, KeyError, TypeError):
                return {}
        return out

    async def require_space(self, principal: Principal, space_id: str) -> None:

        try:
            response = await self._http.get(
                "/api/v1/spaces", headers=principal.platform_headers, timeout=15.0
            )
        except httpx.HTTPError as exc:
            raise AssistantError("PLATFORM_UNAVAILABLE", "平台暂时不可用", 502) from exc
        if response.status_code != 200:
            raise AssistantError("PLATFORM_UNAVAILABLE", "平台暂时不可用", 502)
        try:
            spaces = response.json()
        except ValueError as exc:
            raise AssistantError("PLATFORM_UNAVAILABLE", "平台暂时不可用", 502) from exc
        if not any(isinstance(x, dict) and x.get("id") == space_id for x in spaces or []):
            raise AssistantError("NOT_FOUND", "空间不存在或没有权限", 404)

    async def space_skills(self, principal: Principal, space_id: str) -> dict[str, Any] | None:

        try:
            response = await self._http.post(
                f"/api/v1/spaces/{space_id}/code/skills",
                json={},
                headers=principal.platform_headers,
                timeout=15.0,
            )
        except httpx.HTTPError:
            return None
        if response.status_code != 200:
            return None
        try:
            return dict(response.json())
        except (ValueError, TypeError):
            return None

    async def repo_lines(
        self, principal: Principal, space_id: str, path: str, read: str, lines: tuple[int, int]
    ) -> str:

        part = f"L{lines[0]}-L{lines[1]}"
        arguments: dict[str, Any] = {"kind": "doc", "code": path, "part": part}
        if read.startswith("change:"):
            arguments["change"] = read.removeprefix("change:")
        try:
            response = await self._http.post(
                "/api/v1/mcp",
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {"name": "code_get", "arguments": arguments, "_meta": MCP_META},
                },
                headers={
                    **principal.platform_headers,
                    **mcp_headers("tools/call", "code_get"),
                    "X-Shuzi-Space": space_id,
                },
                timeout=15.0,
            )
        except httpx.HTTPError as exc:
            raise AssistantError("PLATFORM_UNAVAILABLE", "平台暂时不可用", 502) from exc
        if response.status_code >= 400:
            raise AssistantError("PLATFORM_ERROR", "平台拒绝了读取仓库文件", response.status_code)
        body = response.json()
        result = body.get("result") if isinstance(body, dict) else None
        if not isinstance(result, dict) or result.get("isError"):
            error = (body.get("error") or {}) if isinstance(body, dict) else {}
            content = (result or {}).get("content") or [{}]
            message = str(error.get("message") or content[0].get("text") or "读不了这个文件")
            raise AssistantError("INVALID_SNIPPET", f"代码片段读不到：{message[:200]}", 422)
        structured = result.get("structuredContent")
        definition = structured.get("definition") if isinstance(structured, dict) else None
        if not isinstance(definition, dict) or not isinstance(definition.get("text"), str):
            raise AssistantError("PLATFORM_ERROR", "平台没有返回文件内容", 502)
        return str(definition["text"])

    async def access_denied(self, token: str) -> str | None:

        try:
            response = await self._http.get("/api/v1/ai/llm/info", headers=bearer(token))
        except httpx.HTTPError:
            return None
        if response.status_code != 403:
            return None
        try:
            return str(response.json()["error"]["message"])
        except (ValueError, KeyError, TypeError):
            return "本租户尚未开通 AI 助手，请联系平台运营方"

    async def llm_info(
        self, token: str, model_id: str | None = None, *, ttl: float = 60.0
    ) -> LlmInfo | None:

        key = model_id or "default:" + hashlib.sha256(token.encode()).hexdigest()
        now = self._clock()
        hit = self._info.get(key)
        if hit and now < hit[0]:
            return hit[1]
        try:
            response = await self._http.get(
                "/api/v1/ai/llm/info",
                params={"model": model_id} if model_id else None,
                headers=bearer(token),
            )
        except httpx.HTTPError:
            return None
        info = None
        if response.status_code == 200:
            body = response.json()
            window = body.get("context_window")
            info = LlmInfo(str(body.get("model", "")), int(window) if window else None)
        if len(self._info) >= _CACHE_LIMIT:
            self._info.clear()
        self._info[key] = (now + ttl, info)
        return info


def _space_unreachable(response: httpx.Response) -> bool:

    try:
        return "error" in response.json()
    except ValueError:
        return False
