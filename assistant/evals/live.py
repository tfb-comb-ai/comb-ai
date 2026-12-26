from __future__ import annotations

import json
import uuid
from datetime import date
from typing import Any

import httpx
from pydantic import TypeAdapter, ValidationError

from evals.models import Case, EditCase, EditProposal, EditTranscript, ToolOutcome, Transcript
from shuzi_assistant.proposals import Edits


def tool_outcomes(messages: list[dict[str, Any]]) -> tuple[list[ToolOutcome], bool]:

    outcomes = [
        ToolOutcome(tool=part["type"].removeprefix("tool-"), ok=part["state"] == "output-available")
        for message in messages
        if message["role"] == "assistant"
        for part in message["parts"]
        if str(part.get("type", "")).startswith("tool-")
        and part.get("state") in ("output-available", "output-error", "input-error")
    ]
    assistant = [m for m in messages if m["role"] == "assistant"]
    errored = bool(assistant) and assistant[-1].get("status") == "error"
    return outcomes, errored and any(not o.ok for o in outcomes)


def transcript_from_detail(case_id: str, detail: dict[str, Any]) -> Transcript:
    messages = detail["messages"]
    queries: list[dict[str, Any]] = []
    asked = False
    lookups: list[dict[str, Any]] = []
    compares: list[dict[str, Any]] = []
    texts: list[str] = []
    for message in messages:
        if message["role"] != "assistant":
            continue
        for part in message["parts"]:
            kind = part.get("type", "")
            if kind == "tool-cube_query" and isinstance(part.get("input"), dict):
                queries.append(part["input"])
            elif kind == "tool-cube_compare" and isinstance(part.get("input"), dict):
                args = part["input"]
                ratio = args.get("ratio") if isinstance(args.get("ratio"), dict) else {}
                named = [
                    args.get("measure"),
                    ratio.get("numerator"),
                    ratio.get("denominator"),
                    *(args.get("factors") or []),
                ]
                queries.append(
                    {
                        "model_id": args.get("model_id"),
                        "view": args.get("view"),
                        "query": {
                            "measures": [m for m in named if isinstance(m, str) and m],
                            "dimensions": list(args.get("dimensions") or []),
                        },
                    }
                )
                if part.get("state") == "output-available":
                    compares.append(args)
            elif kind == "tool-ask_user":
                asked = True
            elif kind == "tool-metric_search" and isinstance(part.get("input"), dict):
                lookups.append(part["input"])
            elif kind == "text" and part.get("text"):
                texts.append(part["text"])

    final = ""
    for message in reversed(messages):
        if message["role"] == "assistant":
            body = "".join(p.get("text", "") for p in message["parts"] if p.get("type") == "text")
            if body.strip():
                final = body
                break
    calls, failed = tool_outcomes(messages)
    return Transcript(
        case_id=case_id,
        final_text=final,
        queries=queries,
        asked_user=asked,
        metric_lookups=lookups,
        compares=compares,
        tool_calls=calls,
        turn_failed=failed,
    )


def whole_failed(detail: dict[str, Any], transcript: Transcript) -> bool:

    assistant = [m for m in detail["messages"] if m["role"] == "assistant"]
    if not assistant or assistant[-1].get("status") != "complete":
        return True
    return not transcript.final_text.strip() and not transcript.asked_user


def today_problem(client: httpx.Client, token: str, demo_today: date | None) -> str | None:

    if demo_today is None:
        return None
    got = client.get(
        "/api/v1/assistant/config/prompts/preview", headers={"Authorization": f"Bearer {token}"}
    )
    if got.status_code != 200:
        print(f"-- 读不到提示词预览（HTTP {got.status_code}），没核对「今天」是不是 {demo_today}")
        return None
    if f"今天：{demo_today.isoformat()}" in got.json().get("text", ""):
        return None
    hint = f"用 ASSISTANT_FIXED_TODAY={demo_today} 启动助手再跑"
    return f"助手的「今天」不是题集的 {demo_today}：{hint}"


def _chat_body(case: Case, session_id: str, locale: str, memory: bool = True) -> dict[str, Any]:
    return {
        "memory": memory,
        "id": session_id,
        "trigger": "submit-message",
        "messages": [
            {
                "id": str(uuid.uuid4()),
                "role": "user",
                "parts": [{"type": "text", "text": case.question}],
            }
        ],
        "locale": locale,
    }


async def run_case_async(
    client: httpx.AsyncClient,
    case: Case,
    token: str,
    locale: str = "zh-CN",
    *,
    headers: dict[str, str] | None = None,
    memory: bool = True,
) -> tuple[Transcript, bool]:

    sent = {"Authorization": f"Bearer {token}", **(headers or {})}
    created = await client.post("/api/v1/assistant/sessions", json={}, headers=sent)
    created.raise_for_status()
    session_id = created.json()["id"]
    try:
        reply = await client.post(
            "/api/v1/assistant/chat",
            json=_chat_body(case, session_id, locale, memory),
            headers=sent,
        )
        reply.raise_for_status()
        detail = await client.get(f"/api/v1/assistant/sessions/{session_id}", headers=sent)
        detail.raise_for_status()
        body = detail.json()
        transcript = transcript_from_detail(case.id, body)
        return transcript, whole_failed(body, transcript)
    finally:
        await client.delete(f"/api/v1/assistant/sessions/{session_id}", headers=sent)


def run_case(client: httpx.Client, case: Case, token: str, locale: str = "zh-CN") -> Transcript:
    headers = {"Authorization": f"Bearer {token}"}
    created = client.post("/api/v1/assistant/sessions", json={}, headers=headers)
    created.raise_for_status()
    session_id = created.json()["id"]
    body = _chat_body(case, session_id, locale)
    reply = client.post("/api/v1/assistant/chat", json=body, headers=headers)
    reply.raise_for_status()
    detail = client.get(f"/api/v1/assistant/sessions/{session_id}", headers=headers)
    detail.raise_for_status()
    return transcript_from_detail(case.id, detail.json())


def _final_text(messages: list[dict[str, Any]]) -> str:
    for message in reversed(messages):
        if message["role"] == "assistant":
            body = "".join(p.get("text", "") for p in message["parts"] if p.get("type") == "text")
            if body.strip():
                return body
    return ""


def _as_definition(value: Any) -> Any:

    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            return value
    return value


def edit_transcript_from_detail(case_id: str, detail: dict[str, Any]) -> EditTranscript:

    read_first = False
    base_seen: dict[str, dict[str, str]] = {}
    proposals: list[EditProposal] = []
    codes_seen: list[str] = []
    charts_made: list[str] = []
    artifacts_made: list[str] = []

    last_validation: dict[tuple[str, str], tuple[Any, bool]] = {}
    for message in detail["messages"]:
        if message["role"] != "assistant":
            continue
        for part in message["parts"]:
            if part.get("state") != "output-available":
                continue
            kind, args, out = part.get("type"), part.get("input"), part.get("output")
            if kind == "tool-code_get" and isinstance(args, dict) and isinstance(out, dict):
                base = out.get("base")
                if isinstance(base, dict):
                    kind_of = out.get("kind") or args.get("kind")
                    code_of = out.get("code") or args.get("code")
                    base_seen[f"{kind_of}/{code_of}"] = base
                    if args.get("change") == "draft" and not proposals:
                        read_first = True
            elif kind == "tool-make_chart" and isinstance(out, dict):
                chart_id = out.get("chart_id")
                if isinstance(chart_id, str) and chart_id not in charts_made:
                    charts_made.append(chart_id)
            elif kind == "tool-write_artifact" and isinstance(out, dict):
                artifact_id = out.get("artifact_id")
                if isinstance(artifact_id, str) and artifact_id not in artifacts_made:
                    artifacts_made.append(artifact_id)
            elif kind == "tool-code_list" and isinstance(out, dict):
                for item in out.get("resources") or []:
                    code = item.get("code") if isinstance(item, dict) else None
                    if isinstance(code, str) and code not in codes_seen:
                        codes_seen.append(code)
            elif kind == "tool-code_validate" and isinstance(args, dict) and isinstance(out, dict):
                last_validation[(str(args.get("kind")), str(args.get("code")))] = (
                    _as_definition(args.get("definition")),
                    out.get("ok") is True,
                )
            elif kind == "tool-propose_edit" and isinstance(args, dict):
                try:
                    edits = TypeAdapter(Edits).validate_python(args.get("edits"))
                except ValidationError:
                    continue
                proposals.append(
                    EditProposal(
                        summary=str(args.get("summary", "")),
                        edits=[e.model_dump(exclude_unset=True) for e in edits],
                    )
                )
    created = [e for proposal in proposals for e in proposal.edits if "create" in e]
    validated = bool(created) and all(
        last_validation.get((str(e["kind"]), str(e["code"])), (None, False)) == (e["create"], True)
        for e in created
    )
    calls, failed = tool_outcomes(detail["messages"])
    return EditTranscript(
        case_id=case_id,
        final_text=_final_text(detail["messages"]),
        tool_calls=calls,
        turn_failed=failed,
        read_draft_first=read_first,
        base_seen=base_seen,
        proposals=proposals,
        codes_seen=codes_seen,
        validated=validated,
        charts_made=charts_made,
        artifacts_made=artifacts_made,
    )


def run_edit_case(
    client: httpx.Client, case: EditCase, token: str, space_id: str, locale: str = "zh-CN"
) -> EditTranscript:

    headers = {"Authorization": f"Bearer {token}"}
    created = client.post(
        "/api/v1/assistant/sessions", json={"space_id": space_id}, headers=headers
    )
    created.raise_for_status()
    session_id = created.json()["id"]
    body = {
        "id": session_id,
        "trigger": "submit-message",
        "messages": [
            {
                "id": str(uuid.uuid4()),
                "role": "user",
                "parts": [{"type": "text", "text": case.question}],
            }
        ],
        "locale": locale,
    }
    reply = client.post("/api/v1/assistant/chat", json=body, headers=headers)
    reply.raise_for_status()
    detail = client.get(f"/api/v1/assistant/sessions/{session_id}", headers=headers)
    detail.raise_for_status()
    return edit_transcript_from_detail(case.id, detail.json())
