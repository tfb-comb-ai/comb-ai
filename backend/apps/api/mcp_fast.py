from __future__ import annotations

import time
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from apps.api.runtime import get_query_service
from contracts.errors import AppError, InvalidRequestError
from contracts.semantic_model import PublishedSemanticModel
from db.models import AppUser
from modules.cube_gateway.mcp import in_space, view_latest
from modules.governance import mcp_spaces, metric_search, model_access
from modules.governance.tokens import Principal
from modules.tasks import freshness

OVERVIEW = "shuzi_overview"

LANG = "mcp_accept_language"
FRESHNESS = "shuzi_freshness"
MAX_VIEWS = 10
BUDGET_SECONDS = 25.0
CACHE_SECONDS = 60.0
_CACHE: dict[tuple[str, ...], tuple[float, Any]] = {}

OVERVIEW_TOOL: dict[str, Any] = {
    "name": OVERVIEW,
    "description": (
        "One call for 'what data / permissions do I have', 'what can I ask': spaces, models, "
        "views, data freshness, your row / view permissions, certified metrics, example "
        "questions. Relay its answer field."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "search": {
                "type": "string",
                "maxLength": 100,
                "description": "Only matching models",
            },
        },
        "additionalProperties": False,
    },
}

FRESHNESS_TOOL: dict[str, Any] = {
    "name": FRESHNESS,
    "description": (
        "One call for 'is today's data in', 'how recent is the data': for the views matching "
        "search, the latest value of each time dimension, whether there is data for today, "
        "and the last refresh. Relay its answer field."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "search": {
                "type": "string",
                "maxLength": 100,
                "description": "Words naming the data: model, view or space",
            },
            "model_id": {"type": "string", "maxLength": 128},
        },
        "additionalProperties": False,
    },
}


def _cached(key: tuple[str, ...], make: Any) -> Any:
    now = time.monotonic()
    hit = _CACHE.get(key)
    if hit and hit[0] > now:
        return hit[1]
    value = make()
    if len(_CACHE) > 2000:
        _CACHE.clear()
    _CACHE[key] = (now + CACHE_SECONDS, value)
    return value


def _hit(needle: str, *texts: str | None) -> bool:
    return any(needle in (t or "").casefold() for t in texts)


def _models(session: Session, space_id: str | None) -> list[PublishedSemanticModel]:
    return [
        m
        for m in get_query_service().published_native_models(session)
        if in_space(m.space_id, space_id)
    ]


def _view_label(title: str, name: str) -> str:
    return f"{title}（{name}）" if title and title != name else name


def _zh(session: Session, principal: Principal) -> bool:

    first = (session.info.get(LANG) or "").split(",")[0].split(";")[0].strip().lower()
    if first and first != "*":
        return first.startswith("zh")
    user = session.get(AppUser, principal.actor_id) if principal.actor_type == "user" else None
    return (getattr(user, "locale", None) or "zh-CN").lower().startswith("zh")


def _access(session: Session, principal: Principal, model_id: str, zh: bool = False) -> str:
    try:
        report = model_access.report(session, principal, model_id)
    except AppError:
        return "未知" if zh else "unknown"
    rows = report.rows
    if rows.mode == "unrestricted" or all(r.scope == "all" for r in rows.rules):
        text = "全部行" if zh else "all rows"
    elif any(r.scope == "none" for r in rows.rules):
        text = (
            "你没有任何行（不在行权限表里，请找空间管理员）"
            if zh
            else "NO rows for you (not in the row-permission table: ask the space admin)"
        )
    else:
        rules = [r for r in rows.rules if r.scope == "values"]
        text = (
            "按 " + "、".join(f"{r.member}（{r.values} 个值）" for r in rules) + " 过滤"
            if zh
            else "rows filtered by " + ", ".join(f"{r.member} ({r.values} values)" for r in rules)
        )
    hidden = [v.view for v in report.views.views if not v.visible]
    if hidden:
        text += (
            f"；没有授权的视图：{'、'.join(hidden)}"
            if zh
            else f"; views not granted: {', '.join(hidden)}"
        )
    return text


def _moment(iso: str, tz: str) -> str:
    try:
        return datetime.fromisoformat(iso).astimezone(ZoneInfo(tz)).strftime(f"%Y-%m-%d %H:%M {tz}")
    except Exception:  # noqa: BLE001
        return iso


_REFRESH_ZH = {"failed": "最近一次刷新失败", "blocked": "新版本还没切换上线"}
_ACCESS_ZH = {"owner": "所有者", "admin": "管理员"}


def _fresh_text(info: dict[str, Any] | None, tz: str = "UTC", zh: bool = False) -> str:
    if not info:
        return "还没刷新过" if zh else "not refreshed yet"
    if info.get("live"):
        text = "实时（直接读数仓）" if zh else "live (reads the warehouse directly)"
    elif info.get("data_as_of"):
        when = _moment(info["data_as_of"], tz)
        text = f"最近刷新 {when}" if zh else f"last refreshed {when}"
    else:
        text = "未知" if zh else "unknown"
    if info.get("refresh"):
        state = info["refresh"].get("state")
        text += (
            f"；刷新出了问题：{_REFRESH_ZH.get(state, state)}"
            if zh
            else f"; refresh problem: {state}"
        )
    if info.get("stale"):
        text += "；数据已过期" if zh else "; stale"
    return text


def overview(
    session: Session, principal: Principal, arguments: dict[str, Any], *, space_id: str | None
) -> dict[str, Any]:
    search = (arguments.get("search") or "").strip().casefold()
    zh = _zh(session, principal)
    listed = mcp_spaces.call(session, principal, {"limit": 200}, space_id=space_id)
    spaces = {s["id"]: s for s in listed["spaces"]}
    models = [
        m
        for m in _models(session, space_id)
        if not search
        or _hit(
            search,
            m.id,
            m.name,
            m.space_name,
            *(t for v in m.members for t in (v.name, v.title)),
        )
    ]
    by_space: dict[str, list[str]] = {}
    items: list[dict[str, Any]] = []
    for m in models:
        fresh = _cached(
            ("fresh", principal.tenant_id, m.id),
            lambda m=m: freshness.for_query(session, m.id),
        )
        access = _cached(
            ("access", principal.tenant_id, principal.actor_id, m.id, str(zh)),
            lambda m=m: _access(session, principal, m.id, zh),
        )
        views = [_view_label(v.title, v.name) for v in m.members]
        items.append(
            {
                "id": m.id,
                "name": m.name,
                "space_id": m.space_id,
                "views": views,
                "freshness": _fresh_text(fresh, m.timezone, zh),
                "access": access,
            }
        )
        space = spaces.get(m.space_id or "", {})
        label = space.get("display_name") or m.space_name or ("平台" if zh else "platform")
        if space.get("access") in ("owner", "admin"):
            role = space["access"]
            label += f"（{_ACCESS_ZH[role]}）" if zh else f" [{role}]"
        by_space.setdefault(label, []).append(
            f"{m.name} — 视图：{'、'.join(views)}；{_fresh_text(fresh, m.timezone, zh)}；{access}"
            if zh
            else f"{m.name} — views: {', '.join(views)}; {_fresh_text(fresh, m.timezone)}; {access}"
        )
    metrics = _certified(session, principal, space_id)
    lines = [
        f"你能用 {len(by_space)} 个空间里的 {len(items)} 个语义模型"
        "（权限按你本人，每个模型的行权限见下）。"
        if zh
        else f"You can use {len(items)} semantic models in {len(by_space)} spaces "
        "(permissions are your own; row access per model below)."
    ]
    for label, entries in by_space.items():
        lines.append(f"- {label}:")
        lines += [f"  - {e}" for e in entries]
    if metrics:
        lines.append(
            ("已认证指标：" + "、".join(metrics))
            if zh
            else "Certified metrics: " + ", ".join(metrics)
        )
    examples = _examples(models, zh)
    if examples:
        lines.append(
            "可以这样问（按真实字段写的）："
            if zh
            else "Example questions (built from real fields):"
        )
        lines += [f"  - {q}" for q in examples]
    if not items:
        lines = [
            "你还没有能用的语义模型：请空间管理员把你加进空间或给你模型权限。"
            if zh
            else "You cannot use any semantic model yet: ask a space admin to add you to a space "
            "or grant a model."
        ]
    return {"answer": "\n".join(lines), "models": items}


def _certified(session: Session, principal: Principal, space_id: str | None) -> list[str]:
    try:
        found = metric_search.call(
            session, principal, {"status": "certified", "limit": 20}, space_id=space_id
        )
    except AppError:
        return []
    return [str(m.get("name")) for m in found.get("items", []) if m.get("name")]


def _examples(models: list[PublishedSemanticModel], zh: bool = False) -> list[str]:
    out: list[str] = []
    for m in models:
        for view in m.members:
            measure = next((x for x in view.measures), None)
            dim = next((d for d in view.dimensions if d.type == "string"), None)
            clock = next((d for d in view.dimensions if d.type == "time"), None)
            if measure and dim:
                what, by = measure.label or measure.name, dim.label or dim.name
                out.append(
                    f"{m.name}：{'上个月' if clock else ''}按{by}看{what}？"
                    if zh
                    else f"{m.name}: {what} by {by}{' last month' if clock else ''}?"
                )
                break
        if len(out) >= 5:
            break
    return out


def _today(tz: str) -> str:
    try:
        return datetime.now(ZoneInfo(tz)).date().isoformat()
    except Exception:  # noqa: BLE001
        return datetime.now(ZoneInfo("UTC")).date().isoformat()


def freshness_tool(
    session: Session, principal: Principal, arguments: dict[str, Any], *, space_id: str | None
) -> dict[str, Any]:
    search = (arguments.get("search") or "").strip().casefold()
    model_id = arguments.get("model_id")
    if not search and not model_id:
        raise InvalidRequestError("Give search (words naming the data) or model_id")
    models = [m for m in _models(session, space_id) if not model_id or m.id == model_id]
    picked: list[tuple[PublishedSemanticModel, str]] = []
    for m in models:
        model_hit = not search or _hit(search, m.id, m.name, m.space_name)
        views = [
            v.name
            for v in m.members
            if model_hit or _hit(search, v.name, v.title, v.description, *(v.synonyms or ()))
        ]
        picked += [(m, v) for v in views]
    if not picked:
        return {
            "answer": f"No model or view you can use matches {search or model_id!r}. "
            "Call shuzi_overview to see what you can use.",
            "views": [],
        }
    notes: list[str] = []
    if len(picked) > MAX_VIEWS:
        notes.append(
            f"{len(picked)} views matched; only the first {MAX_VIEWS} were checked: narrow search"
        )
        picked = picked[:MAX_VIEWS]
    service = get_query_service()
    started = time.monotonic()
    results: list[dict[str, Any]] = []
    lines: list[str] = []
    for i, (m, view) in enumerate(picked):
        if time.monotonic() - started > BUDGET_SECONDS:
            notes.append(
                "Stopped at the time limit; not checked: " + ", ".join(v for _, v in picked[i:])
            )
            break
        today = _today(m.timezone)
        try:
            latest = _cached(
                ("latest", principal.tenant_id, principal.actor_id, m.id, view, m.release_id),
                lambda m=m, view=view: view_latest(session, service, m.id, view, m.timezone),
            )
        except AppError as exc:
            results.append({"model_id": m.id, "view": view, "error": exc.message})
            lines.append(f"- {m.name} / {view}: cannot check ({exc.message})")
            continue
        fresh = _cached(
            ("fresh", principal.tenant_id, m.id),
            lambda m=m: freshness.for_query(session, m.id),
        )
        past = [t for t in latest["time_dimensions"] if t["latest"] and t["latest"][:10] <= today]
        future = [t for t in latest["time_dimensions"] if t["latest"] and t["latest"][:10] > today]
        newest = max(past, key=lambda t: t["latest"], default=None)
        has_today = bool(newest and newest["latest"][:10] == today)
        item = {
            "model_id": m.id,
            "model": m.name,
            "space": m.space_name,
            **latest,
            "today": today,
            "timezone": m.timezone,
            "has_today": has_today,
            "freshness": fresh or {},
        }
        results.append(item)
        label = _view_label(latest.get("title") or "", view)
        if newest is None:
            text = "no dated rows visible to you"
        else:
            text = f"latest {newest['label']} = {newest['latest']}; " + (
                "HAS data for today" if has_today else f"NO data for today ({today})"
            )
        if future:
            text += "; future-dated fields (plans / due dates, not freshness): " + ", ".join(
                f"{t['label']} up to {t['latest'][:10]}" for t in future
            )
        lines.append(f"- {m.name} / {label}: {text}; {_fresh_text(fresh, m.timezone)}")
    answer = (
        f"Checked {len(results)} views (today is {_today(picked[0][0].timezone)}; dates are in "
        "each model's time zone):\n" + "\n".join(lines)
    )
    body: dict[str, Any] = {"answer": answer, "views": results}
    if notes:
        body["notes"] = notes
    return body


FIND = "shuzi_find"
MAX_FILTER_DIMS = 12

FIND_TOOL: dict[str, Any] = {
    "name": FIND,
    "description": (
        "Step 1 of any data question, one call: pass the user's metric and filter words. "
        "Returns the model, view and member names (catalog metrics first), group-by "
        "dimensions, each time dimension's latest value and the stored value of each filter "
        "word. With group_by / date_range / granularity it also runs the query when every "
        "name is unambiguous (result + how it read the question); otherwise it says what is "
        "unclear and you write one cube_query with its names."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "metrics": {
                "type": "array",
                "items": {"type": "string", "maxLength": 50},
                "minItems": 1,
                "maxItems": 5,
                "description": "What to measure, in the user's words",
            },
            "filters": {
                "type": "array",
                "items": {"type": "string", "maxLength": 50},
                "maxItems": 5,
                "description": "Values to filter on, in the user's words (not dates)",
            },
            "group_by": {
                "type": "array",
                "items": {"type": "string", "maxLength": 50},
                "maxItems": 3,
                "description": "Words to split by",
            },
            "date_range": {
                "type": "array",
                "items": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$"},
                "minItems": 2,
                "maxItems": 2,
            },
            "granularity": {"enum": ["day", "week", "month", "quarter", "year"]},
            "time_dimension": {
                "type": "string",
                "maxLength": 50,
                "description": "Which date field, if several",
            },
            "run": {"type": "boolean", "description": "Run with no split or dates"},
            "model_id": {"type": "string", "maxLength": 128},
        },
        "required": ["metrics"],
        "additionalProperties": False,
    },
}


def _score(word: str, member: Any) -> float:

    w = word.casefold()
    names = [t.casefold() for t in (member.name, member.label, *(member.synonyms or ())) if t]
    if w in names:
        return 3
    if any(w in t for t in names):
        return 2
    overlap = max((len(set(w) & set(t)) / len(set(w) | set(t)) for t in names if t), default=0.0)
    if overlap >= 0.75 or any(len(t) >= 2 and t in w for t in names):
        return 1 + overlap / 2
    if w in (member.description or "").casefold():
        return 0
    return -1


def find(
    session: Session, principal: Principal, arguments: dict[str, Any], *, space_id: str | None
) -> dict[str, Any]:
    from contracts.mcp import McpValuesArguments
    from modules.cube_gateway.mcp import list_values, run_query

    words = [w.strip() for w in arguments.get("metrics") or [] if str(w).strip()][:5]
    filter_words = [w.strip() for w in arguments.get("filters") or [] if str(w).strip()][:5]
    if not words:
        raise InvalidRequestError("Give metrics: the words for what to measure")
    model_id = arguments.get("model_id")
    models = {m.id: m for m in _models(session, space_id) if not model_id or m.id == model_id}

    found: dict[str, list[tuple[float, str, str, str, str, bool]]] = {}
    for word in words:
        hits: list[tuple[float, str, str, str, str, bool]] = []
        try:
            catalog = metric_search.call(
                session, principal, {"query": word, "limit": 3}, space_id=space_id
            )["items"]
        except AppError:
            catalog = []
        for item in catalog:
            if item.get("model_id") in models:
                weight = 5 if item.get("status") == "certified" else 4
                view, member = item["view"], item["member"]
                hits.append((weight, item["model_id"], view, member, item["name"], weight == 5))
        for m in models.values():
            for view in m.members:
                for measure in view.measures:
                    score = _score(word, measure)
                    if score >= 0:
                        hits.append(
                            (
                                score,
                                m.id,
                                view.name,
                                f"{view.name}.{measure.name}",
                                measure.label or measure.name,
                                False,
                            )
                        )
        hits.sort(key=lambda h: -h[0])
        found[word] = hits

    votes: dict[tuple[str, str], int] = {}
    for hits in found.values():
        if hits:
            best = hits[0]
            votes[(best[1], best[2])] = votes.get((best[1], best[2]), 0) + (2 if best[5] else 1)
    if not votes:
        return {
            "answer": "Nothing matches "
            + ", ".join(words)
            + ": use cube_list_models / cube_get_metadata to look further.",
        }
    chosen_model, chosen_view = max(votes, key=lambda k: votes[k])
    model = models[chosen_model]
    view = next(v for v in model.members if v.name == chosen_view)
    measures: list[dict[str, Any]] = []
    missing: list[str] = []
    for word, hits in found.items():
        here = [h for h in hits if (h[1], h[2]) == (chosen_model, chosen_view)]
        if here:
            h = here[0]
            rivals = [x for x in here if x[3] != h[3]]

            sure = h[0] >= 2 or (bool(rivals) is False or rivals[0][0] < h[0])
            catalog = (
                "certified"
                if h[5]
                else (
                    "in the metric catalog, not certified"
                    if h[0] == 4
                    else "not in the metric catalog"
                )
            )
            measures.append(
                {
                    "word": word,
                    "member": h[3],
                    "label": h[4],
                    "certified": h[5],
                    "catalog": catalog,
                    "sure": sure,
                }
            )
        else:
            missing.append(word)
    service = get_query_service()
    try:
        latest = _cached(
            (
                "latest",
                principal.tenant_id,
                principal.actor_id,
                model.id,
                view.name,
                model.release_id,
            ),
            lambda: view_latest(session, service, model.id, view.name, model.timezone),
        )["time_dimensions"]
    except AppError:
        latest = []
    strings = [d for d in view.dimensions if d.type != "time"]
    filters: list[dict[str, Any]] = []
    started = time.monotonic()
    for word in filter_words:
        matches: list[dict[str, Any]] = []
        for dim in strings[:MAX_FILTER_DIMS]:
            if time.monotonic() - started > BUDGET_SECONDS / 2:
                break
            try:
                listed = list_values(
                    session,
                    service,
                    McpValuesArguments(
                        model_id=model.id,
                        view=view.name,
                        dimension=f"{view.name}.{dim.name}",
                        search=word,
                        limit=5,
                    ),
                )
            except AppError:
                continue
            values = [v["value"] for v in listed["values"] if v.get("value") is not None]
            if values:
                exact = word in values
                matches.append(
                    {"dimension": f"{view.name}.{dim.name}", "values": values, "exact": exact}
                )
        matches.sort(key=lambda x: not x["exact"])
        filters.append({"word": word, "matches": matches})
    lines = [
        f"Use model_id={model.id}, view={view.name} ({model.name} / {view.title or view.name}; "
        f"time zone {model.timezone}).",
        "Measures: "
        + "; ".join(
            f"{x['word']} -> {x['member']} ({x['label']}" + f", {x['catalog']}" + ")"
            for x in measures
        ),
    ]
    if missing:
        lines.append(
            "Not in this view: "
            + ", ".join(missing)
            + " (other candidates: "
            + "; ".join(f"{w}: {h[1]}/{h[3]}" for w in missing for h in found[w][:2])
            + ")"
        )
    lines.append(
        "Group-by dimensions: "
        + ", ".join(f"{view.name}.{d.name} ({d.label or d.name})" for d in strings)
    )
    if latest:
        lines.append(
            "Time dimensions (latest value): "
            + ", ".join(f"{t['name']} ({t['label']}) up to {t['latest']}" for t in latest)
        )
    for f in filters:
        if f["matches"]:
            lines.append(
                f"Filter {f['word']!r}: "
                + "; ".join(f"{x['dimension']} in {x['values']}" for x in f["matches"])
                + " (use the exact stored value)"
            )
        else:
            lines.append(f"Filter {f['word']!r}: no matching value in this view")
    body: dict[str, Any] = {
        "model_id": model.id,
        "view": view.name,
        "measures": measures,
        "filters": filters,
    }
    planned, why_not = _plan(
        arguments, view, measures, missing, filters, latest, _today(model.timezone)
    )
    if planned is None:
        if why_not:
            lines.append("Not run automatically: " + "; ".join(why_not))
        lines.append(
            "Next: one cube_query with these names; write absolute dateRange; amounts are "
            "decimal strings, copy as-is."
        )
        body["answer"] = "\n".join(lines)
        return body
    request = {"model_id": model.id, "view": view.name, "query": planned}
    ran = run_query(request, session, service, space_id)
    result = ran.get("structuredContent")
    if result is None:
        texts = [c.get("text", "") for c in ran.get("content", [])]
        lines.append("The query failed: " + " ".join(texts)[:800])
        body["answer"] = "\n".join(lines)
        body["query"] = request
        return body
    lines = ["Ran: " + _interpretation(view, planned, measures)]
    instead = _latest_month_instead(planned, result, latest)
    if instead is not None:
        span, newest = instead
        lines.append(
            f"No rows: the data only goes up to {newest[:10]}, so the requested range "
            f"{planned['timeDimensions'][0]['dateRange']} has no data yet. Tell the user that. "
            f"For reference the same query for the latest full month {span[0]}..{span[1]} is "
            "in latest_month_result (say clearly it is a different month)."
        )
        again = {
            **planned,
            "timeDimensions": [{**planned["timeDimensions"][0], "dateRange": span}],
        }
        rerun = run_query(
            {"model_id": model.id, "view": view.name, "query": again}, session, service, space_id
        )
        if rerun.get("structuredContent") is not None:
            body["latest_month_result"] = rerun["structuredContent"]
    lines += [
        "The rows are in result.data (decimal strings: copy as-is; ratios are decimals, "
        "0.0516 = 5.16%). Say which definition each measure uses (catalog status above "
        "in measures). If the interpretation is wrong, fix it with one cube_query.",
    ]
    body["answer"] = "\n".join(lines)
    body["query"] = request
    body["result"] = result
    return body


def _latest_month_instead(
    planned: dict[str, Any], result: dict[str, Any], latest: list[dict[str, Any]]
) -> tuple[list[str], str] | None:

    import calendar

    measures = planned["measures"]

    has_values = any(row.get(m) is not None for row in result.get("data") or [] for m in measures)
    if has_values or not planned.get("timeDimensions"):
        return None
    entry = planned["timeDimensions"][0]
    start, end = (entry.get("dateRange") or [None, None])[:2]
    newest = next((t["latest"] for t in latest if t["name"] == entry["dimension"]), None)
    if not (start and end and newest) or newest[:10] >= start:
        return None
    y, m = int(start[:4]), int(start[5:7])
    if start[8:] != "01" or end != f"{y:04d}-{m:02d}-{calendar.monthrange(y, m)[1]:02d}":
        return None
    ny, nm = int(newest[:4]), int(newest[5:7])
    return [
        f"{ny:04d}-{nm:02d}-01",
        f"{ny:04d}-{nm:02d}-{calendar.monthrange(ny, nm)[1]:02d}",
    ], newest


def _plan(
    arguments: dict[str, Any],
    view: Any,
    measures: list[dict[str, Any]],
    missing: list[str],
    filters: list[dict[str, Any]],
    latest: list[dict[str, Any]],
    today: str,
) -> tuple[dict[str, Any] | None, list[str]]:

    group_words = [w.strip() for w in arguments.get("group_by") or [] if str(w).strip()]
    date_range = arguments.get("date_range")
    granularity = arguments.get("granularity")
    if not (group_words or date_range or granularity or arguments.get("run")):
        return None, []
    why: list[str] = []
    if missing:
        why.append("not every metric is in one view")
    unsure = [m["word"] for m in measures if not m["sure"]]
    if unsure:
        why.append("unsure which measure: " + ", ".join(unsure))
    dims: list[str] = []
    for word in group_words:
        scored = sorted(
            ((_score(word, d), d) for d in view.dimensions if d.type != "time"),
            key=lambda x: -x[0],
        )
        scored = [x for x in scored if x[0] >= 1]
        if not scored or (len(scored) > 1 and scored[1][0] == scored[0][0]):
            why.append(f"group-by {word!r} matches no single dimension")
        else:
            dims.append(f"{view.name}.{scored[0][1].name}")
    conditions: list[dict[str, Any]] = []
    for f in filters:
        exact = [x for x in f["matches"] if x["exact"]]
        single = [x for x in f["matches"] if len(x["values"]) == 1]
        if len(exact) == 1:
            conditions.append(
                {"member": exact[0]["dimension"], "operator": "equals", "values": [f["word"]]}
            )
        elif not exact and len(f["matches"]) == 1 and single:
            conditions.append(
                {
                    "member": single[0]["dimension"],
                    "operator": "equals",
                    "values": single[0]["values"],
                }
            )
        else:
            why.append(f"filter {f['word']!r} is ambiguous or not found")
    query: dict[str, Any] = {
        "measures": [m["member"] for m in measures],
        "limit": int(arguments.get("limit") or 100),
    }
    if dims:
        query["dimensions"] = dims
    if conditions:
        query["filters"] = conditions
    if date_range or granularity:
        clocks = [t for t in latest if t["latest"] is None or t["latest"][:10] <= today]
        named = arguments.get("time_dimension")
        if named:
            clocks = [t for t in latest if _score(named, _Named(t)) >= 1]
        if len(clocks) != 1:
            why.append("which time dimension is unclear: pass time_dimension")
        else:
            entry: dict[str, Any] = {"dimension": clocks[0]["name"]}
            if date_range:
                entry["dateRange"] = date_range
            if granularity:
                entry["granularity"] = granularity
            query["timeDimensions"] = [entry]
    return (None, why) if why else (query, [])


class _Named:
    def __init__(self, item: dict[str, Any]) -> None:
        self.name = item["name"].split(".", 1)[-1]
        self.label = item["label"]
        self.synonyms: list[str] = []
        self.description = ""


def _interpretation(view: Any, query: dict[str, Any], measures: list[dict[str, Any]]) -> str:
    labels = {f"{view.name}.{d.name}": d.label or d.name for d in view.dimensions}
    parts = [", ".join(f"{m['label']} ({m['member']})" for m in measures)]
    if query.get("dimensions"):
        parts.append("by " + ", ".join(labels.get(d, d) for d in query["dimensions"]))
    for c in query.get("filters", []):
        parts.append(f"where {labels.get(c['member'], c['member'])} = {c['values']}")
    for t in query.get("timeDimensions", []):
        text = f"time {labels.get(t['dimension'], t['dimension'])}"
        if t.get("dateRange"):
            text += f" in {t['dateRange'][0]}..{t['dateRange'][1]}"
        if t.get("granularity"):
            text += f" per {t['granularity']}"
        parts.append(text)
    return "; ".join(parts)
