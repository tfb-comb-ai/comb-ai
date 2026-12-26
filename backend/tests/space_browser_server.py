from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from uuid import uuid4

import uvicorn
from sqlalchemy import create_engine, delete
from sqlalchemy.engine import make_url

from apps.api.main import create_app
from core.settings import get_settings
from db.models import AuditLog
from db.space_models import Space, SpacePerson
from modules.governance.tokens import issue_token
from tests import conftest  # noqa: F401


def main() -> None:
    get_settings.cache_clear()
    settings = get_settings()
    if not (make_url(settings.database_url).database or "").endswith("_test"):
        raise RuntimeError("浏览器验收必须使用独立测试库")
    tenant = "browser_" + uuid4().hex[:12]
    actors = [tenant + "_owner", tenant + "_reader"]
    auth_file = Path(os.environ.get("SPACES_SMOKE_AUTH_FILE", "/tmp/bi-spaces-browser-auth.json"))
    payload = {"tenant": tenant, "reader_id": actors[1]}
    for name, actor in zip(("owner", "reader"), actors, strict=True):
        payload[name] = issue_token(
            actor_type="user",
            actor_id=actor,
            tenant_id=tenant,
            role="admin" if name == "owner" else "viewer",
            display_name=name,
        )
    auth_file.touch(mode=0o600, exist_ok=True)
    auth_file.chmod(0o600)
    auth_file.write_text(json.dumps(payload))
    try:
        with tempfile.TemporaryDirectory(prefix="bi-spaces-browser-") as data_root:
            os.environ["DATA_ROOT"] = data_root
            get_settings.cache_clear()
            uvicorn.run(create_app(), host="127.0.0.1", port=8013, log_level="warning")
    finally:
        auth_file.unlink(missing_ok=True)
        engine = create_engine(settings.database_url)
        with engine.begin() as connection:
            connection.execute(delete(Space).where(Space.tenant_id == tenant))
            connection.execute(delete(SpacePerson).where(SpacePerson.tenant_id == tenant))
            connection.execute(delete(AuditLog).where(AuditLog.actor_id.in_(actors)))
        engine.dispose()


if __name__ == "__main__":
    main()
