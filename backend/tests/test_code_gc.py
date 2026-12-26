from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from dulwich.objects import Blob

from db.code_models import CodeRepo
from modules.codebase import gc, service
from modules.repository import engine
from tests.test_code_repository import env  # noqa: F401

pytestmark = pytest.mark.integration


def _sha(text: str) -> str:
    return Blob.from_string(text.encode()).id.decode()


def test_unreachable_objects_go_after_the_grace_period(env) -> None:  # noqa: F811
    committed = env.change("writer")
    env.write(committed, "sales/dataset.yaml", "name: 草稿一\n", "writer")
    env.write(committed, "sales/dataset.yaml", "name: 草稿二\n", "writer")
    env.ok("POST", f"/changes/{committed}/commit", "writer", json={})
    pending = env.change("writer")
    env.write(pending, "ops/dataset.yaml", "name: 还没提交\n", "writer")

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.query(CodeRepo).filter_by(space_id=env.sid).one()
        store = service._store(repo)
        orphan = engine.put_blob(store, b"nobody points here\n")

        assert gc.collect(session, repo) == 0
        later = datetime.now(timezone.utc) + gc.GRACE + timedelta(minutes=1)
        assert gc.collect(session, repo, now=later) == 2
        assert gc.collect(session, repo, now=later) == 0

        def present(sha: str) -> bool:
            return store.contains_loose(sha)

        assert not present(orphan) and not present(_sha("name: 草稿一\n"))
        assert present(_sha("name: 草稿二\n")) and present(_sha("name: 还没提交\n"))

    def text(change: str, path: str) -> str:
        return env.ok("GET", "/file", "writer", params={"path": path, "change": change})["content"]

    assert text(committed, "sales/dataset.yaml") == "name: 草稿二\n"
    assert text(pending, "ops/dataset.yaml") == "name: 还没提交\n"
    assert env.ok("GET", "/history", "writer", params={"change": committed})
