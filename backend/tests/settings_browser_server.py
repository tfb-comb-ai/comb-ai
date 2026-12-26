from __future__ import annotations

import json
import os
from pathlib import Path
from uuid import uuid4

import uvicorn
from sqlalchemy import create_engine, delete
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session

from apps.api.main import create_app
from core.settings import get_settings
from db.models import AppUser, AuditLog, Workflow, WorkflowVersion
from db.space_models import Space, SpaceMember, SpacePerson
from modules.governance.tokens import issue_token
from tests import conftest  # noqa: F401


def _cleanup(engine: Engine, like: str) -> None:
    with Session(engine) as session, session.begin():
        session.info["include_recycled"] = True
        session.execute(delete(Workflow).where(Workflow.id.like(like)))
        session.execute(delete(Space).where(Space.owner_id.like(like)))
        session.execute(delete(SpacePerson).where(SpacePerson.user_id.like(like)))
        session.execute(delete(AuditLog).where(AuditLog.actor_id.like(like)))
        session.execute(delete(AppUser).where(AppUser.id.like(like)))


def main() -> None:
    os.environ["DEV_SKIP_AUTH"] = "false"
    get_settings.cache_clear()
    settings = get_settings()
    if not (make_url(settings.database_url).database or "").endswith("_test"):
        raise RuntimeError("设置验收仅允许隔离测试库")
    prefix = "settings_browser_" + uuid4().hex[:8]
    actors = [prefix + "_owner", prefix + "_reader"]
    team_id, second_id, flow_id = str(uuid4()), str(uuid4()), prefix + "_flow"
    engine = create_engine(settings.database_url)

    _cleanup(engine, "settings_browser_%")
    with Session(engine) as session, session.begin():
        for actor, role, name in zip(
            actors, ["admin", "viewer"], ["验收所有者", "验收成员"], strict=True
        ):
            session.add(AppUser(id=actor, code=actor, role=role, display_name=name, auth_version=1))
        session.add_all(
            [
                Space(
                    id=team_id,
                    tenant_id="default",
                    name="设计团队",
                    kind="team",
                    owner_id=actors[0],
                ),
                Space(
                    id=second_id,
                    tenant_id="default",
                    name="运营团队",
                    kind="team",
                    owner_id=actors[0],
                ),
            ]
        )
        session.flush()
        session.add(SpaceMember(space_id=team_id, user_id=actors[1], actions=[]))
        session.add(Workflow(id=flow_id, name="数据刷新定义", space_id=team_id))
        session.flush()
        session.add(
            WorkflowVersion(workflow_id=flow_id, version=0, graph={"nodes": [], "edges": []})
        )
    auth_file = Path(
        os.environ.get("SETTINGS_SMOKE_AUTH_FILE", "/tmp/shuzi-settings-browser-auth.json")
    )
    payload = {
        "team_id": team_id,
        "second_id": second_id,
        "flow_id": flow_id,
        "reader_id": actors[1],
        "owner_id": actors[0],
    }
    for key, actor, role in zip(["owner", "reader"], actors, ["admin", "viewer"], strict=True):
        payload[key] = issue_token(
            actor_type="user",
            actor_id=actor,
            role=role,
            auth_version=1,
            display_name="验收所有者" if key == "owner" else "验收成员",
        )
    auth_file.touch(mode=0o600, exist_ok=True)
    auth_file.chmod(0o600)
    auth_file.write_text(json.dumps(payload))
    try:
        uvicorn.run(create_app(), host="127.0.0.1", port=8015, log_level="warning")
    finally:
        auth_file.unlink(missing_ok=True)
        _cleanup(engine, prefix + "%")
        engine.dispose()


if __name__ == "__main__":
    main()
