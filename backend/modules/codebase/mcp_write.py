from __future__ import annotations

import copy
import hashlib
import json
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.code import (
    CodeApplyCheckRequest,
    CodeApplyItem,
    CodeApplyRequest,
    CodeResourceSave,
    CodeStashSave,
)
from contracts.errors import ConflictError, ErrorCode, InvalidRequestError, NotFoundError
from db.models import AppUser
from modules.codebase import applying, publishing, resources, service, stash
from modules.codebase.mcp_tools import (
    EMPTY_DEFINITION,
    MASK,
    STASH_BEHIND,
    TABLE_OWNER,
    TABLE_OWNER_NAME,
    Tool,
    mask,
    people_info,
    person_name,
    resolve_space,
)
from modules.governance import mcp_spaces
from modules.governance.audit import record
from modules.governance.tokens import Principal

STASH_KINDS = stash.KINDS
REPORT_KINDS = applying.REPORT_KINDS

KINDS = (*STASH_KINDS, *(k for k in REPORT_KINDS if k != "graphic"))
MAX_OPS = 200

VIA = "mcp_via"

_FORBIDDEN = {"__proto__", "constructor", "prototype"}


class OpError(Exception):
    pass


def _pointer(path: Any) -> list[str]:
    if not isinstance(path, str) or not path.startswith("/") or path == "/":
        raise OpError(f"Invalid path {path!r}: it must start with / and must not be the root")
    raw = path[1:].split("/")
    if any(s == "" for s in raw):
        raise OpError(f"Invalid path {path!r}: empty segment (two / in a row)")
    keys = [s.replace("~1", "/").replace("~0", "~") for s in raw]
    if any(k in _FORBIDDEN for k in keys):
        raise OpError(f"Path {path!r} contains a forbidden key")
    return keys


def _index(key: str, limit: int) -> int:

    ok = key.isascii() and key.isdigit() and (key == "0" or not key.startswith("0"))
    if ok and int(key) < limit:
        return int(key)
    return -1


def _apply_one(root: Any, op: dict[str, Any]) -> None:
    kind = op.get("op")
    if kind not in ("add", "replace", "remove", "replace_text"):
        raise OpError(f"op must be add / replace / remove / replace_text, not {kind!r}")
    path = op.get("path")
    keys = _pointer(path)
    parent = root
    for at, key in enumerate(keys[:-1]):
        if isinstance(parent, list) and _index(key, len(parent)) >= 0:
            parent = parent[int(key)]
        elif isinstance(parent, dict) and key in parent:
            parent = parent[key]
        else:
            raise OpError(f"Path /{'/'.join(keys[: at + 1])} does not exist")
    key = keys[-1]
    if kind in ("add", "replace") and "value" not in op:
        raise OpError(f"{kind} needs value")
    value = copy.deepcopy(op.get("value"))

    def text(before: Any) -> str:
        old, new = op.get("old"), op.get("new")
        if not isinstance(old, str) or not old or not isinstance(new, str):
            raise OpError("replace_text needs non-empty string old and new")
        if not isinstance(before, str):
            raise OpError(f"The value at {path!r} is not a string; replace_text only edits strings")
        count = before.count(old)
        if count == 0:
            raise OpError(
                f"{old[:40]!r} not found in the string at {path!r}: "
                "read it again and copy the text exactly"
            )
        if count > 1:
            raise OpError(
                f"{old[:40]!r} occurs more than once in the string at {path!r}: "
                "add surrounding text to make it unique"
            )
        return before.replace(old, new, 1)

    if isinstance(parent, list):
        if key == "-" and kind != "add":
            raise OpError(f"- in {path!r} is only allowed with add (append)")
        at = (
            (len(parent) if key == "-" else _index(key, len(parent) + 1))
            if kind == "add"
            else _index(key, len(parent))
        )
        if at < 0:
            raise OpError(f"Invalid index in {path!r}")
        if kind == "add":
            parent.insert(at, value)
        elif kind == "replace":
            parent[at] = value
        elif kind == "remove":
            parent.pop(at)
        else:
            parent[at] = text(parent[at])
        return
    if not isinstance(parent, dict):
        raise OpError(f"Path {path!r} is unreachable: the parent is not an object or array")
    if kind == "add":
        parent[key] = value
        return
    if key not in parent:
        raise OpError(f"Path {path!r} does not exist; {kind} only works on existing values")
    if kind == "replace":
        parent[key] = value
    elif kind == "remove":
        del parent[key]
    else:
        parent[key] = text(parent[key])


def apply_ops(definition: dict[str, Any], ops: list[Any]) -> dict[str, Any]:

    if not ops:
        raise InvalidRequestError("ops is empty: nothing to change")
    if len(ops) > MAX_OPS:
        raise InvalidRequestError(f"At most {MAX_OPS} ops per call")
    root = copy.deepcopy(definition)
    for i, op in enumerate(ops):
        if not isinstance(op, dict):
            raise InvalidRequestError(f"op {i + 1} is not an object")
        try:
            _apply_one(root, op)
        except OpError as error:
            raise InvalidRequestError(f"op {i + 1} ({op.get('op')}): {error}") from None
    return root


def _has_mask(value: Any) -> bool:
    return MASK in json.dumps(value, ensure_ascii=False)


def _args(arguments: dict[str, Any], allowed: set[str]) -> dict[str, Any]:
    extra = set(arguments) - allowed
    if extra:
        raise InvalidRequestError(
            f"Unknown arguments: {', '.join(sorted(extra))} "
            f"(accepted: {', '.join(sorted(allowed))})"
        )
    return arguments


def _kind_code(args: dict[str, Any]) -> tuple[str, str]:
    kind, code = args.get("kind"), args.get("code")
    if kind not in KINDS:
        raise InvalidRequestError(f"kind must be one of {' / '.join(KINDS)}")
    if not isinstance(code, str) or not code.strip() or len(code) > 100:
        raise InvalidRequestError("code must be a code of at most 100 characters")
    return kind, code.strip()


def _space(args: dict[str, Any], header: str | None) -> str:
    value = args.get("space_id")
    if value is not None and (not isinstance(value, str) or len(value) > 64):
        raise InvalidRequestError("invalid space_id")
    return resolve_space(header, value)


def _via(session: Session) -> dict[str, Any]:
    return dict(session.info.get(VIA) or {})


def _trailer(session: Session) -> list[str]:

    raw = str(_via(session).get("client") or "pat")
    client = " ".join("".join(c if c.isprintable() else " " for c in raw).split())[:80]
    return [f"MCP-Client: {client or 'unknown'}"]


def _repo(session: Session, principal: Principal, space_id: str) -> Any:
    _space_row, repo, level = service._peek(session, principal, space_id)
    if repo is None:
        _space_row, repo, level = service._access(session, principal, space_id, "edit")
    if service._rank(level) < service._rank("edit"):
        raise service.code_forbidden(level, "edit")
    return repo


def _in_draft(session: Session, repo: Any, principal: Principal, kind: str, code: str) -> Any:

    draft = publishing._mine(session, repo, principal)
    if draft is None:
        return None
    view = publishing._view(session, repo, draft)
    return draft if any((i.kind, i.code) == (kind, code) for i in view.items) else None


def _live(session: Session, principal: Principal, space: str, kind: str, code: str) -> Any:
    try:
        return resources.get_resource(session, principal, space, None, kind, code)
    except NotFoundError as error:
        if str(error) != "资源不存在":
            raise
        return None


def _target(session: Session, principal: Principal, space: str, kind: str, code: str) -> str:

    if kind in REPORT_KINDS:
        return "draft"
    repo = _repo(session, principal, space)
    can_apply = service.apply_blocked_reason(session, repo) is None or service.review_required(
        session, repo
    )
    if not can_apply or _in_draft(session, repo, principal, kind, code) is not None:
        return "draft"
    return "stash"


def _conflict(message: str) -> ConflictError:
    return ConflictError(message, code=ErrorCode.EDIT_CONFLICT)


def _code_save(
    session: Session, principal: Principal, arguments: dict[str, Any], header: str | None
) -> dict[str, Any]:
    args = _args(
        arguments,
        {"kind", "code", "definition", "ops", "base", "revision", "name", "space_id"},
    )
    kind, code = _kind_code(args)
    space = _space(args, header)
    definition, ops, base = args.get("definition"), args.get("ops"), args.get("base")
    if (definition is None) == (ops is None):
        raise InvalidRequestError("Pass exactly one of definition (full) or ops (changes)")
    if definition is not None and not isinstance(definition, dict):
        raise InvalidRequestError("definition must be an object")
    if definition == {}:
        raise InvalidRequestError(EMPTY_DEFINITION)
    if ops is not None and not isinstance(ops, list):
        raise InvalidRequestError("ops must be an array")
    if not isinstance(base, dict) or not all(
        isinstance(k, str) and isinstance(v, str) for k, v in base.items()
    ):
        raise InvalidRequestError(
            "base must be the base from code_get, unchanged ({} for a new resource)"
        )
    revision = args.get("revision")
    if revision is not None and (isinstance(revision, bool) or not isinstance(revision, int)):
        raise InvalidRequestError("revision must be an integer")
    name = args.get("name")
    if name is not None and (not isinstance(name, str) or not name.strip() or len(name) > 200):
        raise InvalidRequestError("name must be a string of at most 200 characters")

    target = _target(session, principal, space, kind, code)
    if target == "stash":
        current, current_base, saved = _stash_current(
            session, principal, space, kind, code, revision, base
        )
    else:
        current, current_base, saved = _draft_current(session, principal, space, kind, code)
    if base != current_base:
        if target == "stash" and saved is not None:
            live = _live(session, principal, space, kind, code)
            if saved.base != (dict(live.files) if live is not None else {}):
                raise _conflict(STASH_BEHIND.format(revision=saved.revision))
        raise _conflict(
            "It changed after you read it (base does not match): read it again with code_get"
            + (' change="stash"' if target == "stash" else "")
        )
    if ops is not None:
        if current is None:
            raise InvalidRequestError("A new resource needs a full definition, not ops")
        new = apply_ops(current, ops)
    else:
        assert isinstance(definition, dict)
        new = definition
    if kind == "table":
        new = {k: v for k, v in new.items() if k not in (TABLE_OWNER, TABLE_OWNER_NAME)}
        if current is not None and current.get(TABLE_OWNER) is not None:
            new[TABLE_OWNER] = current[TABLE_OWNER]
    if kind in ("model", "dataset", "table"):
        new = {**new, "id": code}
    if _has_mask(new):
        raise InvalidRequestError(
            f"The definition still contains the mask {MASK}; writing it back would break the "
            "secret. Use ops to change only what you need (untouched values stay as they are)"
        )
    via = _via(session)
    if target == "stash":
        out = stash.save(
            session,
            principal,
            space,
            kind,
            code,
            CodeStashSave(
                definition=new,
                base=current_base,
                expected_revision=saved.revision if saved is not None else None,
            ),
        )
        record(
            session,
            actor=principal,
            action="code.stash.mcp_write",
            resource=f"{kind}:{code}",
            detail={"kind": kind, "code": code, "space": space, **via},
        )
        result = {
            "saved_to": "stash",
            "kind": kind,
            "code": code,
            "revision": out.revision,
            "base": out.base,
            "note": (
                "Saved to the user's stash (only they see it; live is unchanged; the editor "
                "shows it). To go live: code_apply_check → code_apply"
            ),
        }
        live = _live(session, principal, space, kind, code)
        if out.base != (dict(live.files) if live is not None else {}):
            result |= {"stale": True, "note": STASH_BEHIND.format(revision=out.revision)}
        return result
    draft = publishing.ensure_draft(session, principal, space)
    document = resources.save_resource(
        session,
        principal,
        space,
        draft.id,
        kind,
        code,
        CodeResourceSave(
            definition=new,
            base=current_base,
            name=name or (saved.name if saved is not None and kind in REPORT_KINDS else None),
        ),
    )
    record(
        session,
        actor=principal,
        action="code.resource.mcp_write",
        resource=draft.id,
        detail={"kind": kind, "code": code, **via},
    )
    return {
        "saved_to": "draft",
        "kind": kind,
        "code": code,
        "base": dict(document.files),
        "issues": [
            {"path": i.path, "message": i.message[:500], "severity": i.severity}
            for i in document.issues[:50]
        ],
        "note": (
            "Saved to the user's draft (only they see it; live is unchanged). To go live: "
            + ("code_apply" if kind in REPORT_KINDS else "code_apply_check → code_apply")
        ),
    }


def _stash_current(
    session: Session,
    principal: Principal,
    space: str,
    kind: str,
    code: str,
    revision: int | None,
    base: dict[str, str] | None = None,
) -> tuple[dict[str, Any] | None, dict[str, str], Any]:
    mine = stash.get(session, principal, space, kind, code)
    if mine is not None and revision == mine.revision and base is not None:
        live = _live(session, principal, space, kind, code)
        live_files = dict(live.files) if live is not None else {}
        if mine.base != live_files and base == live_files and live is not None:
            if live.definition is None:
                raise InvalidRequestError(
                    "The live definition cannot be parsed; fix it in the editor"
                )
            return live.definition, live_files, mine
    if mine is not None:
        if revision != mine.revision:
            raise ConflictError(
                f"The user has unapplied edits in the editor (revision {mine.revision}"
                + (")" if revision is None else f", not the {revision} you read)")
                + ': read them with code_get change="stash", edit on top and pass revision',
                code=ErrorCode.STASH_CONFLICT,
            )
        return mine.definition, mine.base, mine
    if revision is not None:
        raise ConflictError(
            "The stash is gone (applied or discarded): read the live version with code_get "
            "and edit that",
            code=ErrorCode.STASH_CONFLICT,
        )
    live = _live(session, principal, space, kind, code)
    if live is None:
        return None, {}, None
    if live.definition is None:
        raise InvalidRequestError("The live definition cannot be parsed; fix it in the editor")
    return live.definition, dict(live.files), None


BEHIND = (
    "The draft copy is behind the live version (it changed after the draft started): "
    "sync the draft with the latest in the editor first"
)


def _draft_start(session: Session, repo: Any, draft: Any, directory: str) -> dict[str, str]:

    if not directory:
        return {}
    store = service._store(repo)
    head = service._ref(session, repo, draft.branch).commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    prefix = directory + "/"
    return {
        p[len(prefix) :]: b
        for p, b in service._base_files(store, head, main).items()
        if p.startswith(prefix)
    }


def _draft_current(
    session: Session, principal: Principal, space: str, kind: str, code: str
) -> tuple[dict[str, Any] | None, dict[str, str], Any]:

    repo = _repo(session, principal, space)
    draft = _in_draft(session, repo, principal, kind, code)
    if draft is not None:
        document = resources.get_resource(session, principal, space, draft.id, kind, code)
    else:
        document = _live(session, principal, space, kind, code)
        draft_id = publishing.my_draft_id(session, principal, space)
        if draft_id is not None:
            try:
                there = resources.get_resource(session, principal, space, draft_id, kind, code)
            except NotFoundError as error:
                if str(error) != "资源不存在":
                    raise
                there = None
            if (there.files if there else {}) != (document.files if document else {}):
                raise _conflict(BEHIND)
    if document is None:
        return None, {}, None
    if document.definition is None:
        raise InvalidRequestError("This definition cannot be parsed; fix it in the editor")
    return document.definition, dict(document.files), document


def _pending(
    session: Session, principal: Principal, space: str, kind: str, code: str
) -> tuple[CodeApplyItem, Any, str | None]:

    repo = _repo(session, principal, space)
    if kind in STASH_KINDS:
        mine = stash.get(session, principal, space, kind, code)
        if mine is not None:
            live = _live(session, principal, space, kind, code)
            if mine.base != (dict(live.files) if live is not None else {}):
                raise _conflict(STASH_BEHIND.format(revision=mine.revision))
            return (
                CodeApplyItem(
                    kind=kind, code=code, op="save", definition=mine.definition, base=mine.base
                ),
                None,
                None,
            )
    draft = _in_draft(session, repo, principal, kind, code)
    if draft is None:
        raise InvalidRequestError(
            f"Nothing saved to apply for {kind} {code}: save it with code_save first"
        )
    document = resources.get_resource(session, principal, space, draft.id, kind, code)
    if document.definition is None:
        raise InvalidRequestError("The draft definition cannot be parsed; fix it in the editor")
    live = _live(session, principal, space, kind, code)
    start = _draft_start(session, repo, draft, document.directory)
    if start != (dict(live.files) if live is not None else {}):
        raise _conflict(BEHIND)
    report = kind in REPORT_KINDS
    return (
        CodeApplyItem(
            kind=kind,
            code=code,
            op="save",
            definition=document.definition,
            base=start,
            name=document.name if report else None,
            directory=document.directory if report and live is None else None,
        ),
        draft,
        document.directory,
    )


def _code_apply_check(
    session: Session, principal: Principal, arguments: dict[str, Any], header: str | None
) -> dict[str, Any]:
    args = _args(arguments, {"kind", "code", "space_id"})
    kind, code = _kind_code(args)
    space = _space(args, header)
    if kind in REPORT_KINDS:
        raise InvalidRequestError("Reports need no check: call code_apply directly")
    item, _draft, _dir = _pending(session, principal, space, kind, code)
    result = applying.check(session, principal, space, CodeApplyCheckRequest(items=[item]))
    out = result.model_dump(mode="json")
    out["note"] = (
        "Apply only with empty blockers (only recreated: confirm_recreated=true; only "
        "needs_admin: submit_for_review=true). Reports in broken would break. Reports that must "
        "follow a rename (follow) cannot be changed via MCP: apply in the editor. Pass check_id "
        "to code_apply unchanged"
    )
    return out


_IDS = ("created_by", "approved_by")
_NAMES = ("created_by_name",)


def _public_apply(session: Session, row: Any, *, tenant_id: str) -> dict[str, Any]:
    people = people_info(session)
    out: dict[str, Any] = row.model_dump(mode="json", exclude={*_IDS, *_NAMES})

    out["apply_id"] = out["id"]
    if people:
        if row.created_by_name and row.created_by_name != row.created_by:
            out["created_by_name"] = row.created_by_name
        approver = person_name(session, tenant_id, row.approved_by)
        if approver is not None:
            out["approved_by_name"] = approver
    progress = out.get("progress")
    if isinstance(progress, dict):
        ahead = progress.get("ahead") or []

        ids = _user_ids(session, [str(i.get("created_by_name") or "") for i in ahead])
        progress["ahead"] = [
            {k: v for k, v in item.items() if k not in _NAMES or (people and v and v not in ids)}
            for item in ahead
        ]
    if out.get("request") is not None:
        out["request"] = mask(out["request"])
    return out


def _user_ids(session: Session, names: list[str]) -> set[str]:
    wanted = {n for n in names if n}
    if not wanted:
        return set()
    return set(session.scalars(select(AppUser.id).where(AppUser.id.in_(wanted))))


IN_FLIGHT = frozenset({"checked", "queued", "building", "pending_review"})
MAX_ATTEMPTS = 50


def _key(
    session: Session,
    principal: Principal,
    repo: Any,
    item: CodeApplyItem,
    check_id: str | None,
    review: bool,
) -> str:

    main = service._ref(session, repo, service.MAIN).commit_sha
    raw = json.dumps(
        [item.model_dump(mode="json"), check_id, review, main], ensure_ascii=False, sort_keys=True
    )
    base = "mcp:" + hashlib.sha256(raw.encode()).hexdigest()[:40]
    for attempt in range(1, MAX_ATTEMPTS + 1):
        key = base if attempt == 1 else f"{base}:{attempt}"
        row = applying._existing(session, repo, principal.actor_id, key)
        if (
            row is None
            or row.state in IN_FLIGHT
            or (row.state == "applied" and row.base_commit == main)
        ):
            return key
    raise InvalidRequestError("This change was tried too many times; apply it in the editor")


def _code_apply(
    session: Session, principal: Principal, arguments: dict[str, Any], header: str | None
) -> dict[str, Any]:
    args = _args(
        arguments,
        {"kind", "code", "check_id", "note", "confirm_recreated", "submit_for_review", "space_id"},
    )
    kind, code = _kind_code(args)
    space = _space(args, header)
    check_id = args.get("check_id")
    if kind in STASH_KINDS and not isinstance(check_id, str):
        raise InvalidRequestError("Call code_apply_check first and pass its check_id")
    note = args.get("note") or ""
    if not isinstance(note, str) or len(note) > 500:
        raise InvalidRequestError("note must be a string of at most 500 characters")
    item, draft, directory = _pending(session, principal, space, kind, code)
    repo = _repo(session, principal, space)
    review = bool(args.get("submit_for_review")) or (
        service.apply_blocked_reason(session, repo) is not None
        and service.review_required(session, repo)
    )
    body = CodeApplyRequest(
        idempotency_key=_key(session, principal, repo, item, check_id, review),
        note=note,
        items=[item],
        check_id=check_id if kind in STASH_KINDS else None,
        confirm_recreated=bool(args.get("confirm_recreated")),
        discard_draft=draft is not None and not review,
    )
    trailers = _trailer(session)
    if review:
        result = applying.request_review(session, principal, space, body, trailers=trailers)
        if draft is not None and directory and kind in REPORT_KINDS:
            applying._discard_from_draft(session, principal, repo, draft, [directory])
    else:
        result = applying.apply(session, principal, space, body, trailers=trailers)
    record(
        session,
        actor=principal,
        action="code.apply.mcp",
        resource=result.id,
        detail={"kind": kind, "code": code, "review": review, **_via(session)},
    )
    out = _public_apply(session, result, tenant_id=principal.tenant_id)
    out["note"] = {
        "pending_review": "Submitted for approval: goes live once approved (see code_apply_status)",
        "queued": "Queued to go live: poll code_apply_status",
        "building": "Going live: poll code_apply_status",
        "applied": "Live",
    }.get(result.state, result.error or result.state)
    return out


def _code_apply_status(
    session: Session, principal: Principal, arguments: dict[str, Any], header: str | None
) -> dict[str, Any]:

    if "id" in arguments and "apply_id" not in arguments:
        arguments = {**arguments, "apply_id": arguments["id"]}
        del arguments["id"]
    args = _args(arguments, {"apply_id", "space_id"})
    space = _space(args, header)
    apply_id = args.get("apply_id")
    if not isinstance(apply_id, str) or not apply_id or len(apply_id) > 64:
        raise InvalidRequestError("apply_id must be the apply_id (or id) returned by code_apply")
    return _public_apply(
        session,
        applying.get_apply(session, principal, space, apply_id),
        tenant_id=principal.tenant_id,
    )


_SPACE = {
    "type": "string",
    "maxLength": 64,
    "description": "Space id. Required unless the client sets the space. "
    + mcp_spaces.SPACE_ID_HINT,
}
_KIND = {"type": "string", "enum": list(KINDS)}
_CODE = {"type": "string", "maxLength": 100}
WRITE = {
    "readOnlyHint": False,
    "destructiveHint": True,
    "idempotentHint": False,
    "openWorldHint": False,
}
APPLY = {
    "readOnlyHint": False,
    "destructiveHint": True,
    "idempotentHint": True,
    "openWorldHint": False,
}

TOOLS: tuple[Tool, ...] = (
    Tool(
        "code_save",
        {
            "name": "code_save",
            "description": (
                "Save a change to a semantic model, dataset, table, workflow or report into the "
                "user's stash (reports: draft); nothing goes live. Read first with code_get "
                '(change="stash") and pass back base and revision. Prefer ops (add / replace / '
                "remove by JSON Pointer; replace_text {path, old, new} for an exact substring): "
                f"masked secrets survive; a full definition must not contain {MASK}. New "
                "resource: full definition, base {}. Then code_apply_check, code_apply."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "kind": _KIND,
                    "code": _CODE,
                    "definition": {"type": "object", "additionalProperties": True},
                    "ops": {
                        "type": "array",
                        "maxItems": MAX_OPS,
                        "items": {
                            "type": "object",
                            "properties": {
                                "op": {
                                    "type": "string",
                                    "enum": ["add", "replace", "remove", "replace_text"],
                                },
                                "path": {"type": "string"},
                                "value": {},
                                "old": {"type": "string"},
                                "new": {"type": "string"},
                            },
                            "required": ["op", "path"],
                        },
                    },
                    "base": {
                        "type": "object",
                        "additionalProperties": True,
                        "description": "`base` from code_get, unchanged ({} for a new resource).",
                    },
                    "revision": {
                        "type": "integer",
                        "description": 'Stash revision from code_get change="stash".',
                    },
                    "name": {"type": "string", "maxLength": 200, "description": "Report name."},
                    "space_id": _SPACE,
                },
                "required": ["kind", "code", "base"],
                "additionalProperties": False,
            },
            "annotations": WRITE,
        },
        _code_save,
    ),
    Tool(
        "code_apply_check",
        {
            "name": "code_apply_check",
            "description": (
                "Pre-apply check of the user's saved model / dataset / table / workflow change: "
                "blockers, reports it would break, renames. Returns check_id for code_apply. "
                "Reports need no check. Read-only."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {"kind": _KIND, "code": _CODE, "space_id": _SPACE},
                "required": ["kind", "code"],
                "additionalProperties": False,
            },
        },
        _code_apply_check,
    ),
    Tool(
        "code_apply",
        {
            "name": "code_apply",
            "description": (
                "Apply the user's saved change (make it live) like the editor: reports at once; "
                "models / datasets / tables / workflows asynchronously (poll code_apply_status). "
                "Spaces with approval get it submitted for approval. Needs check_id from "
                "code_apply_check (not reports). Confirm with the user first."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "kind": _KIND,
                    "code": _CODE,
                    "check_id": {"type": "string", "maxLength": 64},
                    "note": {"type": "string", "maxLength": 500},
                    "confirm_recreated": {
                        "type": "boolean",
                        "description": "Set when the only blocker is recreated",
                    },
                    "submit_for_review": {
                        "type": "boolean",
                        "description": "Submit for approval (when the only blocker is needs_admin)",
                    },
                    "space_id": _SPACE,
                },
                "required": ["kind", "code"],
                "additionalProperties": False,
            },
            "annotations": APPLY,
        },
        _code_apply,
    ),
    Tool(
        "code_apply_status",
        {
            "name": "code_apply_status",
            "description": "State, progress and error of one apply from code_apply "
            "(pass its apply_id). Read-only.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "apply_id": {"type": "string", "maxLength": 64},
                    "space_id": _SPACE,
                },
                "required": ["apply_id"],
                "additionalProperties": False,
            },
        },
        _code_apply_status,
    ),
)

NAMES = frozenset(t.name for t in TOOLS)
