from __future__ import annotations

import logging
import time
import uuid

import pytest

from tests.support.scripted_model import Script
from tests.test_chat import build_app, mcp, new_session, payload, post  # noqa: F401  pytest

pytestmark = pytest.mark.integration
API = "/api/v1/assistant"


def test_an_error_in_the_assistant_lands_in_its_error_log(mcp) -> None:  # noqa: F811
    tag = uuid.uuid4().hex[:8]
    with build_app(Script([]), mcp) as client:
        try:
            raise RuntimeError(f"boom-{tag} postgresql://u:secret-pw@h/db")
        except RuntimeError:
            logging.getLogger("shuzi_assistant.test").exception("出错了 %s", tag)
        logging.getLogger("shuzi_assistant.test").info("info-%s 不进来", tag)

        admin = {"Authorization": "Bearer tok-admin"}
        rows: list[dict] = []
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline and not rows:
            rows = client.get(f"{API}/admin/error-logs", params={"q": tag}, headers=admin).json()
            time.sleep(0.3)
        assert len(rows) == 1, rows
        assert rows[0]["source"] == "assistant" and f"出错了 {tag}" in rows[0]["message"]
        assert "RuntimeError" in rows[0]["traceback"] and "secret-pw" not in rows[0]["traceback"]

        for token in ("tok-admin2", "tok-ok"):
            denied = client.get(
                f"{API}/admin/error-logs", headers={"Authorization": f"Bearer {token}"}
            )
            assert denied.status_code == 403, token


def test_a_failed_turn_is_logged_as_an_error_with_its_request_id(mcp) -> None:  # noqa: F811

    sid = new_session()
    with build_app(Script(("boom", "没见过的错")), mcp) as client:
        post(client, payload(sid))
        admin = {"Authorization": "Bearer tok-admin"}
        rows: list[dict] = []
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline and not rows:
            rows = client.get(
                f"{API}/admin/error-logs", params={"q": str(sid)}, headers=admin
            ).json()
            time.sleep(0.3)
    [row] = rows
    assert "助手运行出错" in row["message"] and "type=RuntimeError: 没见过的错" in row["message"]
    assert row["request_id"] and "RuntimeError" in row["traceback"]
