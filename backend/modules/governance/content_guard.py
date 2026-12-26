from __future__ import annotations

import asyncio
import hashlib
import hmac
import ipaddress
import json
import logging
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.ai_agent import AiContentGuard, AiContentGuardBase, AiContentGuardSave
from contracts.errors import InvalidRequestError
from core.crypto import get_cipher
from db.models import AppUser, SystemAiProvider, UserIdentity
from modules.data_platform import outbound_policy
from modules.data_platform.guard import check_outbound_url
from modules.governance.tokens import Principal

log = logging.getLogger(__name__)

HOST = "waf.tencentcloudapi.com"
ENDPOINT = f"https://{HOST}"
SERVICE = "waf"
ACTION = "DescribeLLMContentSecCheck"
VERSION = "2018-01-25"

TRANSPORT: httpx.AsyncBaseTransport | None = None

INBOUND, OUTBOUND = 1, 2
MAX_CHARS = 6000
HISTORY = 9


TAIL_CHARS = 2000
APP_KEY = "shuzi"
BLOCKED_REPLY = "回答未通过安全检查，已拦截"
STOPPED_REPLY = "回答未通过安全检查，已中止"
_SENTENCE_END = "。！？；.!?;\n"


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def _hmac(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()


def canonical_request(payload: str, headers: dict[str, str]) -> tuple[str, str]:

    pairs = sorted((k.lower(), v.strip().lower()) for k, v in headers.items())
    signed = ";".join(k for k, _ in pairs)
    lines = "".join(f"{k}:{v}\n" for k, v in pairs)
    return f"POST\n/\n\n{lines}\n{signed}\n{_sha256(payload)}", signed


def tc3_authorization(
    secret_id: str,
    secret_key: str,
    *,
    payload: str,
    timestamp: int,
    headers: dict[str, str],
    service: str = SERVICE,
) -> str:
    date = datetime.fromtimestamp(timestamp, timezone.utc).strftime("%Y-%m-%d")
    request, signed = canonical_request(payload, headers)
    scope = f"{date}/{service}/tc3_request"
    to_sign = f"TC3-HMAC-SHA256\n{timestamp}\n{scope}\n{_sha256(request)}"
    key = _hmac(_hmac(_hmac(f"TC3{secret_key}".encode(), date), service), "tc3_request")
    signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    return (
        f"TC3-HMAC-SHA256 Credential={secret_id}/{scope}, "
        f"SignedHeaders={signed}, Signature={signature}"
    )


@dataclass(frozen=True)
class Config:
    secret_id: str
    secret_key: str
    region: str
    service_id: str
    instance_id: str
    inbound: bool
    outbound: bool
    block_on_error: bool
    timeout: float
    stream_step: int = 1000


def _stored(session: Session) -> dict[str, Any]:
    row = session.get(SystemAiProvider, 1)
    return dict(row.content_guard or {}) if row is not None else {}


def public(raw: dict[str, Any]) -> AiContentGuard:

    fields = {k: v for k, v in raw.items() if k in AiContentGuardBase.model_fields}
    return AiContentGuard(**fields, secret_key_set=bool(raw.get("secret_key_enc")))


def _config(raw: dict[str, Any]) -> Config:
    base = AiContentGuardBase(
        **{k: v for k, v in raw.items() if k in AiContentGuardBase.model_fields}
    )
    secret = get_cipher().decrypt(raw["secret_key_enc"]) if raw.get("secret_key_enc") else ""
    return Config(
        secret_id=base.secret_id,
        secret_key=secret,
        region=base.region,
        service_id=base.service_id,
        instance_id=base.instance_id,
        inbound=base.inbound,
        outbound=base.outbound,
        block_on_error=base.on_error == "block",
        timeout=base.timeout_seconds,
        stream_step=base.stream_step,
    )


def _require_complete(session: Session, cfg: Config) -> None:
    missing = [
        name
        for name, value in (
            ("SecretId", cfg.secret_id),
            ("SecretKey", cfg.secret_key),
            ("ServiceId", cfg.service_id),
            ("InstanceId", cfg.instance_id),
        )
        if not value.strip()
    ]
    if missing:
        raise InvalidRequestError(f"内容安全护栏还缺：{'、'.join(missing)}")
    check_outbound_url(ENDPOINT, outbound_policy.rules(session))


def merged(session: Session, stored: dict[str, Any], payload: AiContentGuardSave) -> dict[str, Any]:

    raw = {**stored, **payload.model_dump(exclude={"secret_key"})}
    if payload.secret_key:
        raw["secret_key_enc"] = get_cipher().encrypt(payload.secret_key.strip())
    if payload.enabled:
        _require_complete(session, _config(raw))
    return raw


def for_test(session: Session, payload: AiContentGuardSave) -> Config:

    raw = {**_stored(session), **payload.model_dump(exclude={"secret_key"})}
    if payload.secret_key:
        raw["secret_key_enc"] = get_cipher().encrypt(payload.secret_key.strip())
    cfg = _config(raw)
    _require_complete(session, cfg)
    return cfg


def active(session: Session) -> Config | None:

    raw = _stored(session)
    if not raw.get("enabled"):
        return None
    cfg = _config(raw)
    _require_complete(session, cfg)
    return cfg


_SESSION = re.compile(r"[A-Za-z0-9-]{1,64}")


@dataclass(frozen=True)
class Caller:
    session: str
    client_ip: str | None = None


def clean_session(value: str | None) -> str | None:
    return value if value and _SESSION.fullmatch(value) else None


def clean_ip(value: str | None) -> str | None:
    try:
        return str(ipaddress.ip_address((value or "").strip()))
    except ValueError:
        return None


@dataclass(frozen=True)
class Ids:
    chat_id: str
    session_id: str
    user_id: str
    client_ip: str | None = None


def ids_for(session: Session, principal: Principal, caller: Caller) -> Ids:

    latest = (
        select(UserIdentity.subject)
        .where(UserIdentity.user_id == AppUser.id)
        .order_by(UserIdentity.linked_at.desc())
        .limit(1)
        .scalar_subquery()
    )
    row = session.execute(
        select(AppUser.email, AppUser.code, AppUser.external_id, latest).where(
            AppUser.id == principal.actor_id
        )
    ).first()
    email, code, external, subject = row if row is not None else (None, None, None, None)
    account = (email or "").split("@")[0] or code or principal.actor_id
    sso = external or subject or principal.actor_id
    return Ids(
        chat_id=f"chat_{APP_KEY}__{account}__{caller.session}",
        session_id=caller.session,
        user_id=f"{account}_{sso}",
        client_ip=caller.client_ip,
    )


@dataclass(frozen=True)
class Verdict:
    action: str
    masked: str | None = None
    rule_id: str = ""
    rule_name: str = ""
    request_id: str = ""
    sha256: str = ""
    failed: bool = False
    risk: str = ""


def _risk(data: dict[str, Any]) -> str:

    out: list[str] = []
    for item in data.get("SensitiveResult") or []:
        if isinstance(item, dict) and item.get("Label"):
            out.append(f"{item['Label']}:{item.get('Level', '')}")
    prompt = data.get("PromptInjectionResult")
    if isinstance(prompt, dict) and (prompt.get("Result") or prompt.get("Category")):
        kind = prompt.get("Result") or "/".join(map(str, prompt.get("Category") or []))
        out.append(f"{kind}:{prompt.get('Confidence', '')}")
    for item in data.get("KeyWordsResult") or []:
        if isinstance(item, dict) and (item.get("Name") or item.get("Id")):
            out.append(f"keyword:{item.get('Name') or item.get('Id')}")
    tool = data.get("ToolCallResult")
    if isinstance(tool, dict) and tool.get("Severity"):
        out.append(f"tool:{tool['Severity']}")
    return ", ".join(out)[:200]


async def check(
    cfg: Config,
    *,
    direction: int,
    content: str,
    ids: Ids,
    history: list[str] | None = None,
    token_usage: int | None = None,
) -> Verdict:
    params: dict[str, Any] = {
        "ServiceId": cfg.service_id,
        "InstanceId": cfg.instance_id,
        "Type": direction,
        "Content": content,
        "UserId": ids.user_id,
        "ChatId": ids.chat_id,
        "SessionId": ids.session_id,
    }
    if ids.client_ip:
        params["ClientIP"] = ids.client_ip
    if history:
        params["History"] = history
    if token_usage:
        params["TokenUsage"] = token_usage
    digest = _sha256(content)
    payload = json.dumps(params, ensure_ascii=False)
    timestamp = int(time.time())
    signed = {
        "Content-Type": "application/json; charset=utf-8",
        "Host": HOST,
        "X-TC-Action": ACTION,
    }
    headers = {
        **signed,
        "X-TC-Timestamp": str(timestamp),
        "X-TC-Version": VERSION,
        "X-TC-Region": cfg.region,
        "Authorization": tc3_authorization(
            cfg.secret_id, cfg.secret_key, payload=payload, timestamp=timestamp, headers=signed
        ),
    }

    async def post() -> httpx.Response:
        async with httpx.AsyncClient(
            timeout=cfg.timeout, follow_redirects=False, transport=TRANSPORT
        ) as http:
            return await http.post(ENDPOINT, content=payload.encode(), headers=headers)

    try:
        response = await asyncio.wait_for(post(), cfg.timeout)
        body = response.json()["Response"]
        if response.status_code >= 400 or "Error" in body:
            error = body.get("Error") or {}
            raise ValueError(f"HTTP {response.status_code} {error.get('Code', '')}")
        data = body.get("Data") or {}
    except (
        asyncio.TimeoutError,
        httpx.HTTPError,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
    ) as exc:
        log.warning(
            "内容安全护栏：检查失败（方向 %s）：%s", direction, type(exc).__name__ + f" {exc}"
        )
        return Verdict(action="deny" if cfg.block_on_error else "", sha256=digest, failed=True)
    return Verdict(
        action=str(data.get("Action") or "").lower(),
        masked=data.get("Desensitization")
        if isinstance(data.get("Desensitization"), str)
        else None,
        rule_id=str(data.get("RuleId") or ""),
        rule_name=str(data.get("RuleName") or ""),
        request_id=str(body.get("RequestId") or ""),
        sha256=digest,
        risk=_risk(data),
    )


def _text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            p["text"]
            for p in content
            if isinstance(p, dict) and p.get("type") == "text" and isinstance(p.get("text"), str)
        )
    return ""


def inbound(messages: Any) -> tuple[int, str, list[str]] | None:

    if not isinstance(messages, list):
        return None
    turns = [
        (i, text)
        for i, m in enumerate(messages)
        if isinstance(m, dict)
        and m.get("role") == "user"
        and (text := _text(m.get("content"))).strip()
    ]
    if not turns:
        return None
    index, content = turns[-1]
    history: list[str] = []
    room = MAX_CHARS - len(content)
    for _, text in reversed(turns[:-1][-HISTORY:]):
        if len(text) > room:
            break
        history.insert(0, text)
        room -= len(text)
    return index, content, history


def tool_results(messages: Any) -> list[str]:

    if not isinstance(messages, list):
        return []
    start = 0
    for i, m in enumerate(messages):
        if isinstance(m, dict) and m.get("role") == "assistant":
            start = i + 1
    out: list[str] = []
    for m in messages[start:]:
        if not isinstance(m, dict):
            continue
        if m.get("role") == "tool":
            out.append(_text(m.get("content")))
        elif m.get("role") == "user" and isinstance(m.get("content"), list):
            out.extend(
                _text(b.get("content"))
                for b in m["content"]
                if isinstance(b, dict) and b.get("type") == "tool_result"
            )
    return [t for t in out if t.strip()]


def pieces(text: str) -> list[str]:

    if len(text) <= MAX_CHARS:
        return [text]
    return [text[:MAX_CHARS], text[-TAIL_CHARS:]]


def replace_user_text(messages: list[Any], index: int, text: str) -> list[Any]:

    message = messages[index]
    content = message.get("content")
    if isinstance(content, list):
        out, done = [], False
        for part in content:
            if isinstance(part, dict) and part.get("type") == "text":
                if not done:
                    out.append({**part, "text": text})
                    done = True
                continue
            out.append(part)
        new = {**message, "content": out}
    else:
        new = {**message, "content": text}
    return [*messages[:index], new, *messages[index + 1 :]]


def answer_text(obj: dict[str, Any], anthropic: bool) -> str:
    if anthropic:
        return _text(obj.get("content"))
    choices = obj.get("choices") or []
    message = (choices[0].get("message") or {}) if choices and isinstance(choices[0], dict) else {}
    content = message.get("content")
    return content if isinstance(content, str) else ""


def replace_answer(
    obj: dict[str, Any], anthropic: bool, text: str, *, blocked: bool
) -> dict[str, Any]:

    if anthropic:
        if blocked:
            return {**obj, "content": [{"type": "text", "text": text}], "stop_reason": "refusal"}
        content = obj.get("content") or []
        out, done = [], False
        for block in content:
            if isinstance(block, dict) and block.get("type") == "text":
                if not done:
                    out.append({**block, "text": text})
                    done = True
                continue
            out.append(block)
        return {**obj, "content": out}
    choice = dict(obj["choices"][0])
    message = {**(choice.get("message") or {}), "content": text}
    if blocked:
        message.pop("tool_calls", None)
        choice["finish_reason"] = "content_filter"
    choice["message"] = message
    return {**obj, "choices": [choice, *obj["choices"][1:]]}


def _sse(event: str, data: dict[str, Any]) -> bytes:
    payload = json.dumps({"type": event, **data}, ensure_ascii=False)
    return f"event: {event}\ndata: {payload}\n\n".encode()


class StreamGuard:
    def __init__(self, cfg: Config, *, anthropic: bool, ids: Ids) -> None:
        self.cfg = cfg
        self.anthropic = anthropic
        self.ids = ids
        self._buffer = b""
        self._held: list[bytes] = []
        self._holding = False
        self._text = ""
        self._checked = 0
        self._tasks: list[asyncio.Task[Verdict]] = []

        self._meta: dict[str, Any] = {}
        self._open: set[int] = set()
        self._next = 0
        self._output_tokens = 0

    def feed(self, data: bytes) -> list[bytes]:
        self._buffer += data.replace(b"\r\n", b"\n")
        *frames, self._buffer = self._buffer.split(b"\n\n")
        out = [frame for raw in frames if (frame := self._frame(raw))]
        self._launch(final=False)
        return out

    def denied(self) -> bool:
        return any(v.action == "deny" for v in self._done())

    def verdicts(self) -> list[Verdict]:
        return self._done()

    async def finish(self) -> list[bytes]:
        if not self.denied():
            if frame := self._frame(self._buffer):
                self._held.insert(0, frame)
            self._buffer = b""
            self._launch(final=True)
            if self._tasks:
                await asyncio.wait(self._tasks)
        if self.denied():
            return self._closing()
        return self._held

    def cancel(self) -> None:
        for task in self._tasks:
            task.cancel()

    def _done(self) -> list[Verdict]:
        return [t.result() for t in self._tasks if t.done() and not t.cancelled()]

    def _frame(self, raw: bytes) -> bytes | None:

        if not raw.strip():
            return None
        data = None
        for line in raw.decode("utf-8", errors="ignore").split("\n"):
            if line.startswith("data:"):
                data = line.removeprefix("data:").strip()
        if data == "[DONE]":
            self._holding = True
        elif data:
            try:
                obj = json.loads(data)
            except ValueError:
                obj = None
            if isinstance(obj, dict):
                self._observe(obj)
        frame = raw + b"\n\n"
        if self._holding:
            self._held.append(frame)
            return None
        return frame

    def _observe(self, obj: dict[str, Any]) -> None:
        if self.anthropic:
            kind = obj.get("type")
            index = obj.get("index")
            if kind == "content_block_start" and isinstance(index, int):
                self._open.add(index)
                self._next = max(self._next, index + 1)
            elif kind == "content_block_stop" and isinstance(index, int):
                self._open.discard(index)
            elif kind == "content_block_delta":
                delta = obj.get("delta") or {}
                if delta.get("type") == "text_delta" and isinstance(delta.get("text"), str):
                    self._text += delta["text"]
            elif kind in ("message_delta", "message_stop"):
                usage = obj.get("usage") or {}
                if isinstance(usage.get("output_tokens"), int):
                    self._output_tokens = usage["output_tokens"]
                self._holding = True
            return
        for key in ("id", "model", "created"):
            if key in obj:
                self._meta[key] = obj[key]
        choices = obj.get("choices") or []
        for choice in choices:
            if not isinstance(choice, dict):
                continue
            content = (choice.get("delta") or {}).get("content")
            if isinstance(content, str):
                self._text += content
            if choice.get("finish_reason"):
                self._holding = True
        if not choices and obj.get("usage"):
            self._holding = True

    def _launch(self, *, final: bool) -> None:
        step = self.cfg.stream_step
        while len(self._text) - self._checked >= (1 if final else step):
            pending = self._text[self._checked :]
            end = len(self._text)
            if not final:
                cut = max(pending.rfind(mark) for mark in _SENTENCE_END) + 1
                if cut >= step // 2:
                    end = self._checked + cut
            content = self._text[max(0, end - MAX_CHARS) : end]
            self._checked = end
            self._tasks.append(
                asyncio.create_task(
                    check(self.cfg, direction=OUTBOUND, content=content, ids=self.ids)
                )
            )

    def _closing(self) -> list[bytes]:
        notice = f"\n\n{STOPPED_REPLY}" if self._text else STOPPED_REPLY
        if self.anthropic:
            frames = [_sse("content_block_stop", {"index": i}) for i in sorted(self._open)]
            index = self._next
            return [
                *frames,
                _sse(
                    "content_block_start",
                    {"index": index, "content_block": {"type": "text", "text": ""}},
                ),
                _sse(
                    "content_block_delta",
                    {"index": index, "delta": {"type": "text_delta", "text": notice}},
                ),
                _sse("content_block_stop", {"index": index}),
                _sse(
                    "message_delta",
                    {
                        "delta": {"stop_reason": "refusal", "stop_sequence": None},
                        "usage": {"output_tokens": self._output_tokens},
                    },
                ),
                _sse("message_stop", {}),
            ]
        chunk = {
            "id": self._meta.get("id", "chatcmpl-guard"),
            "object": "chat.completion.chunk",
            "created": self._meta.get("created", int(time.time())),
            "model": self._meta.get("model", ""),
            "choices": [
                {"index": 0, "delta": {"content": notice}, "finish_reason": "content_filter"}
            ],
        }
        return [f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n".encode(), b"data: [DONE]\n\n"]
