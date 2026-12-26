from __future__ import annotations

import base64
import json
from collections.abc import Collection, Mapping
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from html import escape
from typing import Any, Protocol

from shuzi_assistant.contracts import ATTACHMENT_PART
from shuzi_assistant.types import CapturedQuery

TRUNCATION_MARKER = "…（结果过长，已截断；请加筛选或减少分组）"
CLEANED = "（历史查询结果已清理）"
QUERY_PARTS = frozenset({"tool-cube_query", "tool-cube_compare"})
COMPARE_PART = "tool-cube_compare"
_ENVIRONMENT_KEY = "_environment_id"


class _HasLlmText(Protocol):
    llm_text: str


def truncate_for_llm(text: str, limit: int, total_rows: int | None) -> tuple[str, bool]:

    if len(text) <= limit:
        return text, False
    rows = f"（共 {total_rows} 行）" if total_rows is not None else ""
    return text[:limit] + rows + TRUNCATION_MARKER, True


def columns_of(result: Mapping[str, Any]) -> list[str]:

    rows = result.get("data") or []
    if rows:
        return list(rows[0].keys())
    annotation = result.get("annotation") or {}
    names: list[str] = []
    for group in ("dimensions", "timeDimensions", "measures"):
        names.extend((annotation.get(group) or {}).keys())
    return names


_NOT_FOR_MODEL = frozenset({"data", "annotation", "release_id", "snapshot_set_id", "next_cursor"})


def _field_label(info: Any) -> str | None:

    if not isinstance(info, Mapping):
        return None
    name = info.get("shortTitle") or info.get("title") or ""
    granularity = info.get("granularity")
    kind = (granularity.get("name") if isinstance(granularity, Mapping) else None) or info.get(
        "format"
    )
    if not name and not kind:
        return None
    return f"{name}（{kind}）" if kind else str(name)


def compact_result(
    result: Mapping[str, Any], head: Mapping[str, Any], limit: int
) -> tuple[dict[str, Any], bool] | None:

    rows = result.get("data")
    if not isinstance(rows, list) or not all(isinstance(r, Mapping) for r in rows):
        return None
    columns = columns_of(result)
    for row in rows:
        columns += [key for key in row if key not in columns]
    table = [[row.get(c) for c in columns] for row in rows]
    out: dict[str, Any] = {**head, "columns": columns, "rows": table, "row_count": len(rows)}
    annotation = result.get("annotation")
    fields = (
        {
            member: label
            for group in ("dimensions", "timeDimensions", "measures")
            for member, info in ((annotation or {}).get(group) or {}).items()
            if (label := _field_label(info))
        }
        if isinstance(annotation, Mapping)
        else {}
    )
    if fields:
        out["fields"] = fields
    out.update({k: v for k, v in result.items() if k not in _NOT_FOR_MODEL})
    if result.get("next_cursor"):
        out.update({k: result.get(k) for k in ("next_cursor", "release_id", "snapshot_set_id")})

    def note(n: int) -> str:

        return (
            f"共 {len(table)} 行，只给了前 {n} 行{TRUNCATION_MARKER}"
            f"确实要后面的行：在这次的 query.offset 上加 {n} 再查一次（order 不变）"
        )

    def size(n: int, truncated: bool = True) -> int:
        shown = {**out, "rows": table[:n]} | ({"truncated": note(n)} if truncated else {})
        return len(json.dumps(shown, ensure_ascii=False))

    if size(len(table), truncated=False) <= limit:
        return out, False
    low, high = 0, len(table)
    while low < high:
        middle = (low + high + 1) // 2
        if size(middle) <= limit:
            low = middle
        else:
            high = middle - 1
    out["rows"] = table[:low]
    out["truncated"] = note(low)
    return out, True


def clean_request(request: Mapping[str, Any]) -> dict[str, Any]:

    return {k: v for k, v in request.items() if k != _ENVIRONMENT_KEY}


def _derive(query_id: str, request: dict[str, Any], output: Any) -> CapturedQuery:
    if isinstance(output, dict):
        rows = output.get("data")
        return CapturedQuery(
            query_id=query_id,
            request=request,
            columns=columns_of(output),
            row_count=len(rows) if isinstance(rows, list) else 0,
            truncated=False,
            llm_text=json.dumps(output, ensure_ascii=False),
        )
    text = output if isinstance(output, str) else json.dumps(output, ensure_ascii=False)
    return CapturedQuery(
        query_id=query_id,
        request=request,
        columns=[],
        row_count=0,
        truncated=TRUNCATION_MARKER in text,
        llm_text=text,
    )


def strip_for_storage(
    ui_messages: list[dict[str, Any]],
    captured: Mapping[str, CapturedQuery | list[CapturedQuery]] | None = None,
    taken: Collection[str] = (),
) -> tuple[list[dict[str, Any]], list[CapturedQuery]]:

    used = set(taken)
    pending = {k: list(v) if isinstance(v, list) else [v] for k, v in (captured or {}).items()}
    runs: list[CapturedQuery] = []
    for message in ui_messages:
        for part in message.get("parts", []):
            if part.get("type") not in QUERY_PARTS or part.get("state") != "output-available":
                continue
            original = part["toolCallId"]
            queue = pending.get(original)
            if queue:
                run = queue.pop(0)
                query_id = run.query_id
            else:
                output = part.get("output")
                request = part.get("input") or {}
                if part["type"] == COMPARE_PART:
                    compiled = output.get("request") if isinstance(output, dict) else None
                    request = compiled if isinstance(compiled, dict) else {}
                run = _derive(original, request, output)
                query_id, n = original, 1
                while query_id in used:
                    n += 1
                    query_id = f"{original}~{n}"
                run = replace(run, query_id=query_id)
            used.add(query_id)
            part["toolCallId"] = query_id
            runs.append(run)
            part["output"] = query_reference(run, with_request=part["type"] == COMPARE_PART)
    return ui_messages, runs


KIT_REPLAYED = "（page_kit 的结果只在当轮给出，之后的对话里不再重放；要用就再调用 page_kit）"
TOOLS_REPLAYED = "（这组工具的用法说明见系统提示词）"
OLD_PAGE = "（这一版的全文不再重放：同一份产物后面写过更新的版本，以最新的为准）"
SKILL_REPLAYED = (
    "（技能「{name}」的正文在之前的对话里读过，不再重放；要再看就再调 load_skill({name})）"
)
COMMANDS_REPLAYED = (
    "（office_commands 的结果只在当轮给出，之后的对话里不再重放；要用就再调用 office_commands）"
)
READ_REPLAYED = (
    "（这是第 {version} 版的内容，不再重放：这份文件之后有了更新的版本，以新版本为准；"
    "要看就再 office_read）"
)
READ_REPEATED = "（同样的位置后面又读过一次，以后面那次为准）"
MODELS_REPLAYED = (
    "之前列过的模型提纲（说明、成员个数不再重放）：字段明细用 cube_get_metadata，"
    "要按名字找模型再调 cube_list_models"
)
DECK_IMAGES_REPLAYED = (
    "（渲染图只在生成那一轮给你看过，之后不再附上；要再看就 office_read 这份演示）"
)

_PARAM_BRIEF = 300


REFUSAL_META: dict[str, dict[str, Any]] = {"shuzi": {"refusal": True}}


def is_refusal(part: dict[str, Any]) -> bool:
    return part.get("providerMetadata") == REFUSAL_META


def slim_for_replay(ui_messages: list[dict[str, Any]]) -> list[dict[str, Any]]:

    latest: dict[str, int] = {}
    writes: list[dict[str, Any]] = []
    reads: list[dict[str, Any]] = []
    newest: dict[str, int] = {}
    for message in ui_messages:
        if isinstance(message.get("parts"), list):
            message["parts"] = [
                p for p in message["parts"] if p.get("type") != "reasoning" and not is_refusal(p)
            ]
        for part in message.get("parts", []):
            kind = part.get("type")
            done = part.get("state") == "output-available"

            if part.get("state") == "output-error":
                part.pop("output", None)
                _slim_failed(part)
            elif done:
                part.pop("errorText", None)
            if kind == "tool-cube_list_models" and done:
                part["output"] = _model_outline(part.get("output"))
            elif kind == "tool-page_kit" and done:
                part["output"] = KIT_REPLAYED
            elif kind == "tool-load_tools" and isinstance(part.get("output"), dict):
                part["output"] = {**part["output"], "notes": TOOLS_REPLAYED}
            elif kind == "tool-write_artifact" and done:
                output = part.get("output")
                artifact = output.get("artifact_id") if isinstance(output, dict) else None
                if artifact and isinstance(part.get("input"), dict):
                    latest[str(artifact)] = len(writes)
                    writes.append(part)
            elif kind == "tool-load_skill" and done:
                args = part.get("input")
                name = args.get("name") if isinstance(args, dict) else None
                part["output"] = SKILL_REPLAYED.format(name=name or "")
            elif kind == "tool-office_commands" and done:
                part["output"] = COMMANDS_REPLAYED
            elif kind == "tool-deck_create" and done and isinstance(part.get("output"), dict):
                if "images" in part["output"]:
                    part["output"] = {**part["output"], "images": DECK_IMAGES_REPLAYED}
            elif kind == "tool-office_propose":
                _slim_proposal(part)
            elif kind == "tool-office_read" and done and isinstance(part.get("output"), dict):
                output = part["output"]
                artifact = str(output.get("artifact_id") or "")
                for key in ("version", "latest_version"):
                    if isinstance(output.get(key), int):
                        newest[artifact] = max(newest.get(artifact, 0), output[key])
                reads.append(part)
    for index, part in enumerate(writes):
        artifact = str(part["output"]["artifact_id"])
        if latest[artifact] != index and isinstance(part["input"].get("content"), str):
            part["input"] = {**part["input"], "content": OLD_PAGE}
    _slim_reads(reads, newest)
    return ui_messages


_FAILED_KEEP = 300


def _slim_failed(part: dict[str, Any]) -> None:

    args = part.get("input")
    raw = args.get("INVALID_JSON") if isinstance(args, dict) and len(args) == 1 else None
    if isinstance(raw, str) and len(raw) > _FAILED_KEEP:
        part["input"] = {
            "INVALID_JSON": raw[:_FAILED_KEEP] + f"…（共 {len(raw)} 字，后面不再重放）"
        }
    error = part.get("errorText")
    if isinstance(error, str) and len(error) > _FAILED_KEEP * 2:
        part["errorText"] = error[: _FAILED_KEEP * 2] + "…（报错后面不再重放）"

    meta = part.get("callProviderMetadata")
    ours = meta.get("pydantic_ai") if isinstance(meta, dict) else None
    if (
        isinstance(meta, dict)
        and isinstance(ours, dict)
        and len(json.dumps(ours.get("content"), ensure_ascii=False)) > _FAILED_KEEP * 2
    ):
        part["callProviderMetadata"] = {
            **meta,
            "pydantic_ai": {k: v for k, v in ours.items() if k != "content"},
        }


def _model_outline(output: Any) -> Any:

    value = output
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return output
    items = value.get("items") if isinstance(value, dict) else value
    if not isinstance(items, list) or not all(isinstance(m, dict) for m in items):
        return output
    outline = []
    for model in items:
        brief = {
            k: model[k]
            for k in ("id", "name", "space_name", "timezone", "matched")
            if model.get(k) not in (None, "", [])
        }
        views = model.get("views")
        if isinstance(views, list):
            brief["views"] = [
                {k: v[k] for k in ("name", "title") if v.get(k)}
                for v in views
                if isinstance(v, dict)
            ]
        outline.append(brief)
    return {"items": outline, "note": MODELS_REPLAYED}


def _brief_value(key: str, value: Any) -> Any:

    text = json.dumps(value, ensure_ascii=False)
    if len(text) <= _PARAM_BRIEF:
        return value
    if isinstance(value, list) and value and all(isinstance(r, list) for r in value):
        width = max(len(r) for r in value)
        return f"（{len(value)} 行 × {width} 列，值不再重放）"
    if isinstance(value, str):
        return value[:200] + f"…（共 {len(value)} 字，后面不再重放）"
    if isinstance(value, list):
        return f"（{len(value)} 项，不再重放）"
    return f"（{key} 共 {len(text)} 字符，不再重放）"


def _brief_changes(changes: Any) -> Any:
    if isinstance(changes, str):
        try:
            changes = json.loads(changes)
        except ValueError:
            return _brief_value("changes", changes)
    if not isinstance(changes, list):
        return changes
    out: list[Any] = []
    for change in changes:
        if not isinstance(change, dict):
            out.append(change)
            continue
        brief = {k: _brief_value(k, v) for k, v in change.items() if k != "params"}
        params = change.get("params")
        if isinstance(params, dict):
            brief["params"] = {k: _brief_value(k, v) for k, v in params.items()}
        elif params is not None:
            brief["params"] = _brief_value("params", params)
        out.append(brief)
    return out


def _slim_proposal(part: dict[str, Any]) -> None:

    args = part.get("input")
    if isinstance(args, str) and len(args) > _PARAM_BRIEF:
        part["input"] = args[:200] + f"…（共 {len(args)} 字，后面不再重放）"
    elif isinstance(args, dict) and "changes" in args:
        part["input"] = {**args, "changes": _brief_changes(args["changes"])}
    output = part.get("output")
    if isinstance(output, dict):
        slim = dict(output)
        if "changes" in slim:
            slim["changes"] = _brief_changes(slim["changes"])
        if isinstance(slim.get("sources"), dict):
            slim["sources"] = list(slim["sources"])
        part["output"] = slim


def _slim_reads(reads: list[dict[str, Any]], newest: dict[str, int]) -> None:

    later: set[tuple[Any, ...]] = set()
    for part in reversed(reads):
        output = part["output"]
        args = part.get("input") if isinstance(part.get("input"), dict) else {}
        artifact = str(output.get("artifact_id") or "")
        version = output.get("version")
        where = (artifact, version, *(args.get(k) for k in ("range", "slide", "offset")))
        head = {k: output[k] for k in ("artifact_id", "format", "name", "version") if k in output}
        if isinstance(version, int) and version < newest.get(artifact, 0):
            part["output"] = {**head, "replayed": READ_REPLAYED.format(version=version)}
        elif where in later:
            part["output"] = {**head, "replayed": READ_REPEATED}
        later.add(where)


STEER_PART = "data-steer"


def inline_steers(ui_messages: list[dict[str, Any]], steer_ids: list[str]) -> list[dict[str, Any]]:

    out: list[dict[str, Any]] = []
    ids = iter(steer_ids)
    for message in ui_messages:
        if message.get("role") == "user" and out and out[-1].get("role") == "assistant":
            parts = message.get("parts", [])
            texts = [p for p in parts if p.get("type") == "text"]
            target = out[-1].setdefault("parts", [])
            target.extend(p for p in parts if str(p.get("type", "")).startswith("data-"))
            if texts:
                text = "".join(str(p.get("text", "")) for p in texts)
                target.append({"type": STEER_PART, "data": {"id": next(ids, ""), "text": text}})
            continue
        out.append(message)
    return out


def split_steers(ui_messages: list[dict[str, Any]]) -> list[dict[str, Any]]:

    out: list[dict[str, Any]] = []
    for message in ui_messages:
        parts = message.get("parts", [])
        if message.get("role") != "assistant" or not any(
            p.get("type") == STEER_PART for p in parts
        ):
            out.append(message)
            continue
        chunk: list[dict[str, Any]] = []
        for n, part in enumerate(parts):
            if part.get("type") != STEER_PART:
                chunk.append(part)
                continue
            if chunk:
                out.append({**message, "id": f"{message.get('id')}~{n}a", "parts": chunk})
                chunk = []
            text = str((part.get("data") or {}).get("text", ""))
            out.append(
                {
                    "id": f"{message.get('id')}~{n}u",
                    "role": "user",
                    "parts": [{"type": "text", "text": text}],
                }
            )
        if chunk:
            out.append({**message, "parts": chunk})
    return out


def query_reference(run: CapturedQuery, *, with_request: bool = False) -> dict[str, Any]:

    reference: dict[str, Any] = {
        "queryId": run.query_id,
        "columns": run.columns,
        "rowCount": run.row_count,
        "truncated": run.truncated,
    }
    if (with_request or run.repaired) and run.request:
        reference["request"] = clean_request(run.request)
    return reference


def _expired(run: object, max_age: timedelta | None, now: datetime | None) -> bool:
    executed: datetime | None = getattr(run, "executed_at", None)
    if max_age is None or executed is None:
        return False
    return (now or datetime.now(timezone.utc)) - executed > max_age


def restore_for_replay(
    ui_messages: list[dict[str, Any]],
    runs: Mapping[str, _HasLlmText],
    *,
    max_age: timedelta | None = None,
    now: datetime | None = None,
    environment_id: str | None = None,
    limit: int | None = None,
) -> list[dict[str, Any]]:

    written = _written_queries(ui_messages) if limit else set()
    for message in ui_messages:
        for part in message.get("parts", []):
            output = part.get("output")
            if part.get("type") not in QUERY_PARTS or not (
                isinstance(output, dict) and "queryId" in output
            ):
                continue
            run = runs.get(output["queryId"])
            request = getattr(run, "request", {})
            previous_environment = (
                request.get("_environment_id") if isinstance(request, dict) else None
            )
            if run is None or previous_environment != environment_id or _expired(run, max_age, now):
                part["output"] = CLEANED
                continue
            try:
                restored: Any = json.loads(run.llm_text)
            except ValueError:
                restored = run.llm_text
            if limit and output["queryId"] in written:
                restored = replay_rows(restored, limit)
            part["output"] = restored
    return ui_messages


def _written_queries(ui_messages: list[dict[str, Any]]) -> set[str]:

    found: set[str] = set()
    for message in ui_messages:
        for part in message.get("parts", []):
            if part.get("type") != "tool-office_propose":
                continue
            for holder in (part.get("input"), part.get("output")):
                changes = holder.get("changes") if isinstance(holder, dict) else None
                for change in changes if isinstance(changes, list) else []:
                    source = change.get("source") if isinstance(change, dict) else None
                    if isinstance(source, dict) and isinstance(source.get("query_id"), str):
                        found.add(source["query_id"])
    return found


REPLAY_CUT = (
    "这份结果已经写进了表格，之前几轮只重放前 {kept} 行（共 {total} 行）；"
    "要看全部用 office_read 读表格，或重新查"
)


def replay_rows(output: Any, limit: int) -> Any:

    if len(json.dumps(output, ensure_ascii=False)) <= limit:
        return output
    if not isinstance(output, dict) or not isinstance(output.get("rows"), list):
        text = output if isinstance(output, str) else json.dumps(output, ensure_ascii=False)
        return text[:limit] + "…（之前几轮的查询结果只重放了开头；要用就重新查）"
    rows = output["rows"]
    total = output.get("row_count") if isinstance(output.get("row_count"), int) else len(rows)

    def shown(n: int) -> dict[str, Any]:
        return {**output, "rows": rows[:n], "truncated": REPLAY_CUT.format(kept=n, total=total)}

    low, high = 0, len(rows)
    while low < high:
        middle = (low + high + 1) // 2
        if len(json.dumps(shown(middle), ensure_ascii=False)) <= limit:
            low = middle
        else:
            high = middle - 1
    return shown(low)


IMAGE_TYPES = frozenset({"image/png", "image/jpeg", "image/gif", "image/webp"})


MAX_IMAGE_BYTES = 5 * 1024 * 1024
ATTACHMENT_MARK = "[附件："


ATTACHMENT_WINDOW_SHARE = 0.4
_MIN_EXCERPT = 500


def attachment_budget(context_window: int | None) -> int:
    return int((context_window or 64_000) * ATTACHMENT_WINDOW_SHARE)


def attachment_part(row: Any) -> dict[str, Any]:

    data = {
        "id": str(row.id),
        "name": row.name,
        "mediaType": row.media_type,
        "size": row.size,
        "kind": row.kind,
        "source": row.source,
    }
    if row.thumbnail:
        data["thumbnail"] = row.thumbnail
    return {"type": ATTACHMENT_PART, "data": data}


def attachment_summary(part: dict[str, Any]) -> dict[str, Any]:

    data = part.get("data") or {}
    return {
        "type": ATTACHMENT_PART,
        "data": {k: data.get(k) for k in ("name", "mediaType", "size")},
    }


def _refs(message: Mapping[str, Any]) -> list[dict[str, Any]]:
    return [
        p.get("data") or {} for p in message.get("parts", []) if p.get("type") == ATTACHMENT_PART
    ]


def attachment_ids(messages: list[dict[str, Any]]) -> set[str]:
    return {str(ref.get("id")) for m in messages for ref in _refs(m)}


def recent_images(messages: list[dict[str, Any]], keep_images: int = 2) -> set[str]:

    kept: set[str] = set()
    left = keep_images
    for message in reversed(messages):
        if left == 0:
            break
        if message.get("role") != "user":
            continue
        images = {
            str(ref.get("id"))
            for ref in _refs(message)
            if ref.get("kind") == "image" and int(ref.get("size") or 0) <= MAX_IMAGE_BYTES
        }
        if images:
            kept |= images
            left -= 1
    return kept


def _text(text: str) -> dict[str, Any]:
    return {"type": "text", "text": text}


def _budgeted(name: str, text: str, left: int) -> str:

    if len(text) <= left:
        return f"{ATTACHMENT_MARK}{name}]\n{text}"
    if left < _MIN_EXCERPT:
        return (
            f"（附件 {name} 的内容没有发给你：对话里的附件太多，放不进上下文。"
            "要用它请告诉用户重新发这个文件，不要猜它的内容）"
        )
    return (
        f"{ATTACHMENT_MARK}{name}]\n{text[:left]}\n"
        f"（附件内容已截断：以上是前 {left} 个字符，共 {len(text)} 个字符，后面的没有发给你；"
        "回答时说明只看到了一部分）"
    )


def _expand(
    ref: Mapping[str, Any], row: Any, recent: set[str] | None, budget: list[int] | None = None
) -> list[dict[str, Any]]:
    if row is None:
        return [_text(f"（附件 {ref.get('name', '')} 已不存在）")]
    if row.kind == "image" and row.media_type in IMAGE_TYPES:
        if recent is None:
            return [_text(f"（图片 {row.name} 已省略：当前大模型不能识图）")]
        if row.size > MAX_IMAGE_BYTES:
            size = f"{row.size / 1024 / 1024:.1f}MB"
            return [_text(f"（图片 {row.name} 太大（{size}），没有发给大模型）")]
        if str(row.id) not in recent or row.data is None:
            return [_text(f"（之前的图片 {row.name}）")]
        uri = f"data:{row.media_type};base64,{base64.b64encode(row.data).decode()}"
        return [
            _text(f"{ATTACHMENT_MARK}{row.name}]"),
            {"type": "file", "mediaType": row.media_type, "url": uri},
        ]
    if row.text:
        if budget is None:
            return [_text(f"{ATTACHMENT_MARK}{row.name}]\n{row.text}")]
        left = max(budget[0], 0)
        budget[0] = left - min(len(row.text), left)
        return [_text(_budgeted(row.name, row.text, left))]
    attrs = f'name="{escape(row.name)}" type="{escape(row.media_type)}" size="{row.size}"'
    return [_text(f"<file {attrs}>（不能读取内容）</file>")]


def expand_attachments(
    messages: list[dict[str, Any]],
    rows: Mapping[str, Any],
    *,
    vision: bool,
    keep_images: int = 2,
    text_budget: int | None = None,
) -> list[dict[str, Any]]:

    recent = recent_images(messages, keep_images) if vision else None
    budget = None if text_budget is None else [text_budget]
    out: list[dict[str, Any]] = []
    for message in reversed(messages):
        if message.get("role") != "user" or not _refs(message):
            out.append(message)
            continue
        groups: list[list[dict[str, Any]]] = []
        for part in reversed(message.get("parts", [])):
            if part.get("type") != ATTACHMENT_PART:
                groups.append([part])
                continue
            ref = part.get("data") or {}
            groups.append(_expand(ref, rows.get(str(ref.get("id"))), recent, budget))
        out.append({**message, "parts": [p for group in reversed(groups) for p in group]})
    out.reverse()
    return out
