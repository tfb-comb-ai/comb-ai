from __future__ import annotations

from typing import Literal

from sqlalchemy.orm import Session

from contracts.code import CodeObjectsStatusRequest, CodeObjectStatus
from modules.codebase import deploy, service, visibility
from modules.codebase.codecs import discover
from modules.governance import access_groups
from modules.governance.tokens import Principal
from modules.repository import engine

_STATE: dict[str, Literal["ok", "retired", "missing"]] = {
    "ok": "ok",
    "model_retired": "retired",
    "model_missing": "missing",
}


def objects_status(
    session: Session, principal: Principal, space_id: str, request: CodeObjectsStatusRequest
) -> list[CodeObjectStatus]:
    space, repo, level = service._peek(session, principal, space_id)
    wanted = list(dict.fromkeys((o.kind, o.code) for o in request.objects))
    found: dict[tuple[str, str], Literal["ok", "retired", "missing"]] = {}
    if repo is not None and service._rank(level) >= service._rank("view"):
        env = deploy.production_environment(session, repo)
        blobs = (
            engine.files_at(service._store(repo), env.deployed_commit)
            if env is not None and env.deployed_commit
            else {}
        )
        hidden = visibility.hidden(session, principal, space, blobs.keys())
        resources, _issues = discover(blobs)
        for r in resources:
            if (r.kind, r.code) in wanted and not hidden.directory(r.directory):
                found[(r.kind, r.code)] = "ok"
        models = [code for kind, code in wanted if kind == "model"]
        if models:
            rows = access_groups.models_by_code(session, space.id, models, include_retired=True)
            for code in models:
                found[("model", code)] = _STATE[access_groups.model_state(rows.get(code))]
    return [
        CodeObjectStatus(kind=kind, code=code, status=found.get((kind, code), "missing"))
        for kind, code in wanted
    ]
