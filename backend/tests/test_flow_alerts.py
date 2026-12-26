from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import Mock

import pytest

from contracts.flow import ErrorHandler, FlowRunResult, StepResult
from contracts.outbound_policy import OutboundPolicyRules
from db.models import Workflow, WorkflowRun
from modules.flow import alerts


def _run() -> WorkflowRun:
    return WorkflowRun(
        id="r-9",
        workflow_id="wf",
        started_at=datetime(2026, 9, 14, 8, 0, tzinfo=timezone.utc),
        error="清洗 失败",
    )


def _result() -> FlowRunResult:
    return FlowRunResult(
        status="failed",
        steps=[
            StepResult(node_id="a", label="取数", kind="http", status="success"),
            StepResult(
                node_id="b", label="清洗", kind="transform", status="failed", error="SQL 写错了"
            ),
        ],
        error="清洗 失败",
    )


def test_the_message_says_which_run_and_which_node_broke() -> None:

    text = alerts.compose(_run(), Workflow(id="wf", name="APM 估值取数"), _result())
    assert "APM 估值取数" in text
    assert "r-9" in text
    assert "清洗" in text
    assert "SQL 写错了" in text


def test_a_failing_alert_never_turns_into_a_failing_run(monkeypatch: pytest.MonkeyPatch) -> None:

    session = Mock()
    session.get.return_value = Workflow(
        id="wf",
        name="流程",
        error_handlers=[{"channel": "feishu", "name": "群", "url": "https://hook/x"}],
    )
    monkeypatch.setattr(alerts, "_post", Mock(side_effect=RuntimeError("上游 500")))

    assert alerts.notify_failure(session, _run(), _result()) == 0


def test_no_handlers_means_no_work(monkeypatch: pytest.MonkeyPatch) -> None:
    session = Mock()
    session.get.return_value = Workflow(id="wf", name="流程", error_handlers=[])
    post = Mock()
    monkeypatch.setattr(alerts, "_post", post)

    assert alerts.notify_failure(session, _run(), _result()) == 0
    post.assert_not_called()


def test_a_webhook_secret_is_masked_in_the_failure_log(monkeypatch: pytest.MonkeyPatch) -> None:

    session = Mock()
    session.get.return_value = Workflow(
        id="wf",
        name="流程",
        error_handlers=[{"channel": "feishu", "name": "群", "url": "https://hook/{{secret.k}}"}],
    )
    monkeypatch.setattr(alerts, "_post", Mock(side_effect=RuntimeError("bad token s3cr3tvalue")))
    monkeypatch.setattr(alerts.credential_store, "referenced", lambda _t: {"k"})
    monkeypatch.setattr(alerts.credential_store, "resolve", lambda _s, _n: {"k": "s3cr3tvalue"})
    logged: list[dict] = []
    monkeypatch.setattr(alerts.logger, "error", lambda _e, **kw: logged.append(kw))

    alerts.notify_failure(session, _run(), _result())

    assert "s3cr3tvalue" not in logged[0]["error"]
    assert "***" in logged[0]["error"]


def test_an_untested_handler_can_be_rehearsed(monkeypatch: pytest.MonkeyPatch) -> None:

    seen: list[str] = []
    monkeypatch.setattr(alerts, "_post", lambda *a, **kw: (seen.append(a[2]), 1)[1])
    alerts.send_test(Mock(), "wf", ErrorHandler(channel="feishu", name="群", url="https://hook/x"))
    assert "测试消息" in seen[0]


def test_webhook_uses_database_outbound_policy(monkeypatch: pytest.MonkeyPatch) -> None:
    expected = OutboundPolicyRules(site_rules=["hook.example.com"])
    seen: list[OutboundPolicyRules] = []
    response = Mock(status_code=200, text="")
    client = Mock()
    client.__enter__ = Mock(return_value=client)
    client.__exit__ = Mock(return_value=False)
    client.post.return_value = response
    monkeypatch.setattr(alerts, "check_outbound_url", lambda _url, policy: seen.append(policy))
    monkeypatch.setattr(alerts.httpx, "Client", lambda **kwargs: client)
    monkeypatch.setattr(alerts.outbound_policy, "rules", lambda _session: expected)

    alerts._post(
        Mock(),
        ErrorHandler(channel="feishu", name="群", url="https://hook.example.com/x"),
        "测试",
    )

    assert seen == [expected]


def test_email_says_when_there_is_no_mail_service(monkeypatch: pytest.MonkeyPatch) -> None:

    session = Mock()
    session.get.return_value = Workflow(
        id="wf",
        name="流程",
        error_handlers=[{"channel": "email", "name": "值班", "url": "", "recipients": ["a@x.com"]}],
    )
    monkeypatch.setattr(alerts.mail, "configured", lambda _s: False)
    logged: list[dict] = []
    monkeypatch.setattr(alerts.logger, "error", lambda _e, **kw: logged.append(kw))

    assert alerts.notify_failure(session, _run(), _result()) == 0
    assert "SMTP_HOST" in logged[0]["error"]


def test_only_a_verified_publisher_email_is_used(monkeypatch: pytest.MonkeyPatch) -> None:

    session = Mock()
    session.get.return_value = Workflow(id="wf", name="流程", published_version=None)
    handler = ErrorHandler(
        channel="email", name="值班", recipients=["ops@x.com"], notify_publisher=True
    )

    assert alerts._recipients(session, "wf", handler) == ["ops@x.com"]
