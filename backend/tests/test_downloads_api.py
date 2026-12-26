from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from apps.api.main import create_app
from core.settings import get_settings
from modules.data_platform import downloads
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration


@pytest.fixture
def api(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[tuple]:
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    monkeypatch.setenv("EXPORT_ROOT", str(tmp_path))
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    tag = uuid4().hex[:8]

    def auth(user: str) -> dict[str, str]:
        token = issue_token(actor_type="user", actor_id=f"{user}_{tag}", role="viewer")
        return {"Authorization": f"Bearer {token}"}

    def drain() -> None:
        with factory() as session:
            while (record := downloads.claim_inline(session)) is not None:
                downloads.materialize(session, record, tmp_path)
                session.commit()

    with TestClient(create_app()) as client:
        yield client, auth, drain, factory
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM export_job WHERE requested_by LIKE :p"), {"p": f"%_{tag}"})
    engine.dispose()
    get_settings.cache_clear()


def _upload(client: TestClient, headers: dict[str, str], title: str = "成员权限.csv") -> dict:
    response = client.post(
        "/api/v1/downloads/files",
        headers=headers,
        data={"title": title},
        files={"file": ("blob", b"a,b\n1,2\n", "text/csv")},
    )
    assert response.status_code == 202, response.text
    return response.json()


def test_browser_files_land_in_the_download_center_and_download_by_title(api) -> None:
    client, auth, drain, _ = api
    item = _upload(client, auth("alice"))
    assert item["status"] == "pending" and item["kind"] == "client_file"
    assert item["format"] == "csv"

    assert (
        client.get(f"/api/v1/downloads/{item['id']}/file", headers=auth("alice")).status_code == 409
    )

    drain()
    listed = client.get("/api/v1/downloads", headers=auth("alice")).json()
    assert [i["id"] for i in listed["items"]] == [item["id"]]
    assert listed["items"][0]["status"] == "done" and listed["items"][0]["expires_at"]
    response = client.get(f"/api/v1/downloads/{item['id']}/file", headers=auth("alice"))
    assert response.status_code == 200
    assert response.content == b"a,b\n1,2\n"
    assert quote("成员权限.csv") in response.headers["content-disposition"]


def test_other_people_cannot_see_or_download_my_files(api) -> None:
    client, auth, drain, _ = api
    item = _upload(client, auth("alice"))
    drain()
    assert client.get("/api/v1/downloads", headers=auth("bob")).json()["total"] == 0
    response = client.get(f"/api/v1/downloads/{item['id']}/file", headers=auth("bob"))
    assert response.status_code == 404
    assert client.delete(f"/api/v1/downloads/{item['id']}", headers=auth("bob")).status_code == 404


def test_expired_files_answer_410_and_deleted_ones_disappear(api, tmp_path: Path) -> None:
    client, auth, drain, factory = api
    item = _upload(client, auth("alice"))
    drain()
    with factory() as session:
        session.execute(
            text("UPDATE export_job SET finished_at = now() - interval '800 hours' WHERE id = :i"),
            {"i": item["id"]},
        )
        downloads.purge(session, export_root=tmp_path, ttl_hours=720)
        session.commit()
    response = client.get(f"/api/v1/downloads/{item['id']}/file", headers=auth("alice"))
    assert response.status_code == 410, response.text
    assert response.json()["error"]["code"] == "DOWNLOAD_EXPIRED"

    assert (
        client.delete(f"/api/v1/downloads/{item['id']}", headers=auth("alice")).status_code == 204
    )
    assert client.get("/api/v1/downloads", headers=auth("alice")).json()["total"] == 0


def test_pending_downloads_can_be_cancelled(api) -> None:
    client, auth, _, factory = api
    item = _upload(client, auth("alice"))
    response = client.post(f"/api/v1/downloads/{item['id']}/cancel", headers=auth("alice"))
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "cancelled"
    with factory() as session:
        row = session.execute(
            text("SELECT content IS NULL FROM export_job WHERE id = :i"), {"i": item["id"]}
        ).scalar_one()
        assert row is True, "取消后还把文件内容留在库里"
