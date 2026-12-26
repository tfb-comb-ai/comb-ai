from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Any

import pytest
from pydantic_ai.ui.vercel_ai.response_types import (
    ToolInputAvailableChunk,
    ToolInputErrorChunk,
    ToolInputStartChunk,
    ToolOutputAvailableChunk,
    ToolOutputErrorChunk,
)
from sqlalchemy import select

from shuzi_assistant import store
from shuzi_assistant.models import MessageRow, PageComponentRow
from shuzi_assistant.office_craft import CraftRun
from shuzi_assistant.partial import SINGLE_CALL_META, PartialParts
from shuzi_assistant.types import NewMessage
from tests import test_custom_components_flow as components
from tests import test_memory_apply as memories
from tests import test_office_exec as office
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import build_app, new_session, run_db

pytestmark = pytest.mark.integration
UNCLEAR = "无法确认这份提议是否完整，请让助手重新提议"
Part = dict[str, Any]


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


class Memory:
    def __init__(self, client) -> None:
        self.client, self.sid, self.mid = client, new_session(space_id="s1"), memories.save()
        self.ref = memories.propose(client, self.sid, memories.APPEND)

    def approve(self) -> dict:
        response = memories.apply(self.client, self.sid, *self.ref)
        assert response.status_code == 200, response.text
        return response.json()

    def written(self) -> list[str]:
        return [v.body for v in memories.versions(self.mid)][:-1]

    good = "销售额含税\n不含运费"

    @staticmethod
    def wrong(args: Part) -> Part:
        change = {**args["change"], "ops": [{"op": "append", "text": "没通过的那份"}]}
        return {**args, "change": change}


class Component:
    def __init__(self, client) -> None:
        self.client, self.sid = client, new_session(space_id="s1")
        self.body = components.propose(client, self.sid)
        self.ref = (uuid.UUID(self.body["message_id"]), self.body["call_id"])

    def approve(self) -> dict:
        response = self.client.post(
            f"{components.API}/apply", json=self.body, headers=components.OK
        )
        assert response.status_code == 200, response.text
        return response.json()

    def written(self) -> list[str]:
        async def names(s):
            return list(await s.scalars(select(PageComponentRow.name)))

        return run_db(names)

    good = "仪表盘"

    @staticmethod
    def wrong(args: Part) -> Part:
        return {**args, "component": {**components.GAUGE, "name": "没通过的那份"}}


class Office:
    def __init__(self, client) -> None:
        self.client, self.sid = client, new_session()
        self.aid = office.upload_md(client, self.sid)
        message_id, call_id = office.propose(client, self.sid, self.aid, office.CHANGE)
        self.ref = (uuid.UUID(message_id), call_id)
        self.executor = office.FakeExecutor(
            CraftRun(ok=True, output=["第 3 行：x"], file=office.MD + b"z")
        )
        client.app.state.craft_executor = self.executor

    def approve(self, what: str = "execute") -> dict:
        message_id, call_id = self.ref
        response = office.execute(self.client, self.sid, self.aid, str(message_id), call_id, what)
        assert response.status_code == 200, response.text
        return response.json()

    def written(self) -> list[str]:
        async def notes(s):
            return [v.note for v in await store.artifact_versions(s, uuid.UUID(self.aid))]

        assert len(self.executor.jobs) == len(run_db(notes)) - 1
        return [n for n in run_db(notes) if n in (self.good, "没通过的那份")]

    good = "改营收"

    @staticmethod
    def wrong(args: Part) -> Part:
        return {**args, "summary": "没通过的那份"}


KINDS = pytest.mark.parametrize("kind", [Memory, Component, Office])


def store_as(card, build: Callable[[Part], list[Part]], status: str = "complete") -> None:

    message_id, call_id = card.ref

    async def go(s):
        row = await s.get(MessageRow, message_id)
        [good] = [p for p in row.parts if p.get("toolCallId") == call_id]
        row.parts, row.status = build(good), status
        await s.commit()

    run_db(go)


def failed(part: Part) -> Part:
    return {
        **{k: v for k, v in part.items() if k != "output"},
        "state": "output-error",
        "errorText": "参数不对",
    }


@KINDS
@pytest.mark.parametrize("before", [1, 3])
def test_only_the_last_of_several_calls_is_executed(mcp, kind, before):

    with build_app(Script(("text", "")), mcp) as client:
        card = kind(client)
        store_as(
            card,
            lambda good: [{**good, "input": card.wrong(good["input"])}] * before + [good],
        )
        assert card.approve()["status"] == "applied"
        assert card.written() == [card.good]
        card.approve()
        assert card.written() == [card.good]


OTHER = {"type": "tool-code_get", "state": "output-available", "input": {}, "output": {}}
QUERY = {**OTHER, "type": "tool-cube_query"}
LAST: dict[str, Callable[[Part], list[Part]]] = {
    "another_tool": lambda good: [good, {**OTHER, "toolCallId": good["toolCallId"]}],
    "a_renamed_query": lambda good: [
        {**good, "output": {"columns": ["m.a"], "rows": [[1]]}},
        {**QUERY, "toolCallId": f"{good['toolCallId']}~2"},
    ],
    "a_failed_proposal": lambda good: [good, failed(good)],
    "all_failed": lambda good: [failed(good), failed(good)],
}


@KINDS
@pytest.mark.parametrize("last", LAST)
def test_an_unclear_proposal_is_refused_with_a_reason(mcp, kind, last):
    with build_app(Script(("text", "")), mcp) as client:
        card = kind(client)
        store_as(card, LAST[last])
        refused = card.approve()
        assert refused["status"] == "invalid" and refused["message"] == UNCLEAR
        assert card.written() == []
        if kind is Component:
            preview = client.post(
                f"{components.API}/preview", json=card.body, headers=components.OK
            ).json()
            assert preview["problems"] == [UNCLEAR] and preview["html"] == ""
        if kind is Office:
            tried = card.approve("dry-run")
            assert tried["status"] == "invalid" and tried["message"] == UNCLEAR
            assert card.executor.jobs == []


@KINDS
def test_a_unique_id_and_an_existing_receipt_behave_as_before(mcp, kind):

    with build_app(Script(("text", "")), mcp) as client:
        card = kind(client)

        query = {**QUERY, "toolCallId": f"{card.ref[1]}~2"}
        store_as(card, lambda good: [{**OTHER, "toolCallId": "别的编号"}, good, query])
        first = card.approve()
        assert first["status"] == "applied" and card.written() == [card.good]
        store_as(card, LAST["another_tool"])
        again = card.approve()
        assert again == first if kind is Office else again["status"] == "already"
        assert card.written() == [card.good]


@KINDS
def test_a_unique_failed_proposal_is_still_not_found(mcp, kind):
    with build_app(Script(("text", "")), mcp) as client:
        card = kind(client)
        store_as(card, lambda good: [failed(good)])
        with pytest.raises(AssertionError, match="NOT_FOUND"):
            card.approve()
        assert card.written() == []


def test_the_last_call_is_looked_up_across_the_rows_of_one_turn(mcp):

    with build_app(Script(("text", "")), mcp) as client:
        card = Memory(client)
        message_id, call_id = card.ref

        async def one_more_row(s):
            await store.append_messages(
                s,
                card.sid,
                message_id,
                [
                    NewMessage(
                        id=uuid.uuid4(),
                        role="assistant",
                        parts=[{**OTHER, "toolCallId": call_id}],
                    )
                ],
            )
            await s.commit()

        run_db(one_more_row)
        assert card.approve()["message"] == UNCLEAR
        assert card.written() == []


def interrupted(good: Part, *inputs: Part, last_fails: bool = False) -> list[Part]:

    call = {"tool_call_id": good["toolCallId"]}
    named = {**call, "tool_name": good["type"].removeprefix("tool-")}
    tap = PartialParts()
    for i, args in enumerate(inputs):
        tap.feed(ToolInputStartChunk(**named))
        if last_fails or i == len(inputs) - 1:
            tap.feed(ToolInputAvailableChunk(**named, input=args))
        else:
            tap.feed(ToolInputErrorChunk(**named, input=args, error_text="参数不对"))
    if last_fails:
        tap.feed(ToolOutputErrorChunk(**call, error_text="没通过"))
    tap.feed(ToolOutputAvailableChunk(**call, output=good["output"]))
    return tap.finalize()


def unmarked(parts: list[Part]) -> list[Part]:

    return [{k: v for k, v in p.items() if k != "callProviderMetadata"} for p in parts]


HALF_WAY = pytest.mark.parametrize("status", ["interrupted", "error"])


@KINDS
@HALF_WAY
@pytest.mark.parametrize("case", ["retried", "parallel", "old_single"])
def test_an_interrupted_turn_that_proves_nothing_is_refused(mcp, kind, status, case):

    with build_app(Script(("text", "")), mcp) as client:
        card = kind(client)

        def build(good: Part) -> list[Part]:
            args, wrong = good["input"], card.wrong(good["input"])
            if case == "retried":
                parts = interrupted(good, wrong, args)
            elif case == "parallel":
                parts = interrupted(good, args, wrong, last_fails=True)
                assert parts[0]["input"] == wrong
            else:
                parts = interrupted(good, args)
            [one] = parts
            assert one["state"] == "output-available"
            return unmarked(parts)

        store_as(card, build, status)
        refused = card.approve()
        assert refused["status"] == "invalid" and refused["message"] == UNCLEAR
        assert card.written() == []


@KINDS
@HALF_WAY
def test_an_interrupted_turn_with_a_receipt_keeps_its_result(mcp, kind, status):
    with build_app(Script(("text", "")), mcp) as client:
        card = kind(client)
        first = card.approve()
        store_as(card, lambda good: unmarked(interrupted(good, good["input"])), status)
        again = card.approve()
        assert again == first if kind is Office else again["status"] == "already"
        assert card.written() == [card.good]


@KINDS
@HALF_WAY
def test_a_successful_proposal_in_a_new_interrupted_turn_can_be_approved(mcp, kind, status):

    with build_app(Script(("text", "")), mcp) as client:
        card = kind(client)

        def build(good: Part) -> list[Part]:
            [one] = parts = interrupted(good, good["input"])
            assert one["callProviderMetadata"] == SINGLE_CALL_META
            return parts

        store_as(card, build, status)
        assert card.approve()["status"] == "applied"
        assert card.written() == [card.good]


@HALF_WAY
@pytest.mark.parametrize("last_fails", [False, True])
def test_the_old_conversation_can_go_on_with_a_new_proposal(mcp, status, last_fails):

    with build_app(Script(("text", "")), mcp) as client:
        card = Memory(client)

        def build(good: Part) -> list[Part]:
            args, wrong = good["input"], card.wrong(good["input"])
            [one] = parts = unmarked(interrupted(good, wrong, args))
            assert one["errorText"] and one["output"], "报错和结果都留着"
            return [{**one, "state": "output-error"}] if last_fails else parts

        store_as(card, build, status)
        card.ref = memories.propose(client, card.sid, memories.APPEND)
        assert card.approve()["status"] == "applied"
        assert card.written() == [card.good]
