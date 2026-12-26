from __future__ import annotations

import pytest

from modules.flow import alerts
from tests.test_code_repository import env  # noqa: F401

pytestmark = pytest.mark.integration

WORKFLOW = (
    "name: 每日\n"
    "nodes:\n"
    "- id: s\n  kind: start\n  label: 开始\n"
    "- id: e\n  kind: end\n  label: 结束\n"
    "edges: []\n"
)
HANDLER = {"channel": "feishu", "name": "值班群", "url": "https://open.feishu.example/hook/x"}


def test_undeployed_workflow_can_test_its_error_handler(env, monkeypatch) -> None:  # noqa: F811
    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(
        alerts, "_post", lambda _s, handler, text, workflow: sent.append((workflow, text)) or 1
    )
    change = env.change("writer")
    env.write(change, "daily/workflow.yaml", WORKFLOW, "writer")
    path = f"/changes/{change}/workflows/daily/error-handlers/test"

    assert env.call("POST", path, "writer", json=HANDLER).status_code == 403
    assert env.ok("POST", path, "writer", admin=True, json=HANDLER) == {"status": "sent"}
    assert sent and sent[0][0] == "daily" and "测试消息" in sent[0][1]
    missing = f"/changes/{change}/workflows/nightly/error-handlers/test"
    assert env.call("POST", missing, "writer", admin=True, json=HANDLER).status_code == 404
