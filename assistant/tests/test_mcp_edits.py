from __future__ import annotations

import uuid

import pytest

from shuzi_assistant import mcp_edits, proposals
from shuzi_assistant.routes import office_mcp
from tests.support.office_mcp_errors import tool_error
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app, rpc_body, rpc_headers
from tests.test_chat import build_app, stored

SHA = "a" * 40
CHART = {
    "kind": "chart",
    "code": "月度销售",
    "base": {"chart.yml": SHA},
    "ops": [{"op": "replace", "path": "/name", "value": "月度销售（含税）"}],
}
DATASET = {"kind": "dataset", "code": "fx_rates", "create": {"name": "汇率", "tables": []}}


def test_tools_are_listed_annotated_and_say_approval_is_needed():
    for name in ("propose_report_edit", "propose_model_edit"):
        tool = next(t for t in office_mcp.TOOLS if t["name"] == name)
        hints = tool["annotations"]

        assert not hints["readOnlyHint"] and not hints["idempotentHint"]
        assert not hints["destructiveHint"]
        assert "requires user approval" in tool["description"] and "code_get" in tool["description"]
        kinds = tool["inputSchema"]["$defs"]
        assert any("kind" in d.get("properties", {}) for d in kinds.values())


def test_same_validation_as_the_chat_tool(monkeypatch):
    seen = []
    real = mcp_edits.check_proposal

    def spy(summary, edits):
        seen.append(summary)
        return real(summary, edits)

    monkeypatch.setattr(mcp_edits, "check_proposal", spy)
    assert mcp_edits.check_proposal is not proposals.check_proposal
    assert mcp_edits.validate("report", "改名", [CHART]) == [CHART]
    assert seen == ["改名"]

    with pytest.raises(mcp_edits.ProposalError, match="重复"):
        mcp_edits.validate("report", "x", [CHART, CHART])
    with pytest.raises(mcp_edits.ProposalError, match="base"):
        mcp_edits.validate("model", "x", [{"kind": "model", "code": "m", "ops": CHART["ops"]}])


@pytest.mark.parametrize(
    ("group", "edit", "hint"),
    [
        ("report", DATASET, "propose_model_edit"),
        ("model", CHART, "propose_report_edit"),
        ("report", {"kind": "chart", "code": "c", "chart_id": "q1"}, "chart_id"),
        ("report", {"kind": "dataapp", "code": "页", "artifact_id": "a1"}, "artifact_id"),
        ("report", {"kind": "chart", "code": "c", "create": {"x": 1}}, "create"),
        ("model", {"kind": "doc", "code": "AGENTS.md", "create": {"text": "x"}}, "kind"),
    ],
)
def test_wrong_items_say_how_to_fix(group, edit, hint):
    with pytest.raises(mcp_edits.ProposalError, match=hint):
        mcp_edits.validate(group, "x", [edit])


def test_edits_written_as_a_json_string_are_read():
    assert mcp_edits.validate("model", "建汇率", '[{"kind": "dataset", "code": "fx_rates", '
                              '"create": {"name": "汇率", "tables": []}}]') == [DATASET]  # fmt: skip


@pytest.fixture
def platform(clean_database):
    with serve(make_app([])) as url:
        yield url


def _call(client, path, name, token="tok-ok", **arguments):
    response = client.post(
        path,
        json=rpc_body("tools/call", {"name": name, "arguments": arguments}),
        headers={"Authorization": f"Bearer {token}", **rpc_headers("tools/call", name)},
    )
    return response.status_code, response.json()


@pytest.mark.integration
@pytest.mark.parametrize("path", ["/api/v1/assistant/office/mcp", "/api/v1/assistant/mcp"])
def test_proposal_is_stored_as_a_pending_conversation(platform, path):
    with build_app(Script(("text", "")), platform, console_base_url="https://x.example") as client:
        status, bad = _call(client, path, "propose_model_edit", space_id="sp1", summary="x",
                            edits=[CHART])  # fmt: skip
        if path.endswith("/office/mcp"):
            assert status == 400 and bad["error"]["message"].startswith("Unknown tool")
            return

        error = tool_error(bad["result"])
        assert status == 200 and error["code"] == "INVALID_PARAMS"
        assert "propose_report_edit" in error["message"]
        status, body = _call(
            client, path, "propose_report_edit", space_id="sp1", summary="改图名", edits=[CHART]
        )
        assert status == 200, body
        out = body["result"]["structuredContent"]
        assert out["approve_url"] == f"https://x.example/?session={out['session_id']}"
        assert out["summary"] == "改图名" and out["approval"] == "pending"
        messages, session, _ = stored(uuid.UUID(out["session_id"]))
        assert session.origin == "mcp" and session.space_id == "sp1"
        part = messages[-1].parts[0]
        assert str(messages[-1].id) == out["proposal_id"]

        assert part["type"] == "tool-propose_edit" and part["output"] == {"proposed": True}
        assert part["input"] == {"summary": "改图名", "edits": [CHART]}

        listed = client.get(
            "/api/v1/assistant/sessions", headers={"Authorization": "Bearer tok-ok"}
        ).json()
        assert next(s for s in listed if s["id"] == out["session_id"])["origin"] == "mcp"

        other = client.get(
            f"/api/v1/assistant/sessions/{out['session_id']}",
            headers={"Authorization": "Bearer tok-other"},
        )
        assert other.status_code == 404


def test_both_tools_have_reliability_cases():

    from evals.tool_failures import load_corpus

    covered = {e.tool for e in load_corpus()}
    assert {"propose_report_edit", "propose_model_edit"} <= covered
