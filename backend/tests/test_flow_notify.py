from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import Mock

import pytest

from contracts.flow import FlowNode, StepResult
from contracts.outbound_policy import OutboundPolicyRules
from modules.flow.nodes import RUNNERS, NodeContext, RunMeta
from modules.flow.variables import VariablePool


def _ctx(pool: VariablePool, **kw) -> NodeContext:
    sent: list[dict] = kw.pop("sent", [])

    class _Client:
        def request(self, method, url, **kwargs):  # noqa: ANN001, ANN003
            sent.append({"url": url, "body": kwargs.get("content", b"").decode()})
            return Mock(status_code=200, text="{}")

    return NodeContext(
        pool=pool,
        session=Mock(),
        session_factory=Mock(),
        data_root=Path("."),
        outbound_policy=OutboundPolicyRules(ip_rules=["127.0.0.1"]),
        client=_Client(),
        inputs=[],
        **kw,
    )


def _notify(config: dict, ctx: NodeContext) -> str:
    node = FlowNode(id="n", kind="notify", label="通知", config=config)
    return RUNNERS["notify"](node, ctx).value


def test_a_template_can_name_the_run_it_is_reporting_on() -> None:

    sent: list[dict] = []
    ctx = _ctx(
        VariablePool(),
        sent=sent,
        run=RunMeta(
            run_id="r-42",
            name="APM 估值取数",
            started_at="2026-09-14 08:00:00",
            url="https://bi.example.com/workflows/runs?run=r-42",
        ),
    )
    text = _notify(
        {
            "channel": "feishu",
            "url": "http://127.0.0.1:9/x",
            "template": "【{{ run.name }}】完成，实例 {{ run.run_id }}，{{ run.started_at }} 开始\n{{ run.url }}",
        },
        ctx,
    )
    assert "APM 估值取数" in text
    assert "r-42" in text
    assert "2026-09-14 08:00:00" in text

    assert json.loads(sent[0]["body"])["msg_type"] == "text"


def test_failed_nodes_can_be_filtered_out_of_steps() -> None:

    ctx = _ctx(
        VariablePool(),
        run=RunMeta(run_id="r-7", name="流程"),
        steps=[
            StepResult(node_id="a", label="取数", kind="http", status="success"),
            StepResult(
                node_id="b", label="清洗", kind="transform", status="failed", error="SQL 写错了"
            ),
        ],
    )
    text = _notify(
        {
            "channel": "custom",
            "url": "http://127.0.0.1:9/x",
            "template": '{"node_name": [{% for s in steps if s.status == "failed" %}"{{ s.label }}"{% endfor %}],'
            ' "error_msg": [{% for s in steps if s.status == "failed" %}"{{ s.error }}"{% endfor %}]}',
        },
        ctx,
    )
    payload = json.loads(text)
    assert payload["node_name"] == ["清洗"]
    assert payload["error_msg"] == ["SQL 写错了"]


def test_a_credential_can_never_reach_the_message_body() -> None:

    pool = VariablePool({"apm_key": "s3cr3t"})
    ctx = _ctx(pool, run=RunMeta())
    with pytest.raises(Exception, match="secret"):
        _notify(
            {
                "channel": "custom",
                "url": "http://127.0.0.1:9/x",
                "template": "key={{ secret.apm_key }}",
            },
            ctx,
        )
