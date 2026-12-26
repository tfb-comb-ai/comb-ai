from __future__ import annotations

import asyncio
import threading
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
from sqlalchemy import select

from shuzi_assistant import store
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import OfficeExecutionRow
from shuzi_assistant.office_craft import ExecFailedError
from shuzi_assistant.routes.office import ai_edit_id
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_approve_last_call import (
    LAST,
    OTHER,
    Office,
    Part,
    failed,
    interrupted,
    store_as,
    unmarked,
)
from tests.test_chat import ME, build_app, new_session, run_db
from tests.test_office_ai import API, OK
from tests.test_office_exec import FakeExecutor

pytestmark = pytest.mark.integration


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def ask(card: Office, sid: uuid.UUID | None = None, headers: dict[str, str] = OK):
    message_id, call_id = card.ref
    return card.client.get(
        f"{API}/sessions/{sid or card.sid}/office/{card.aid}/assistant/execution",
        params={"message_id": str(message_id), "call_id": call_id},
        headers=headers,
    )


def look(card: Office, sid: uuid.UUID | None = None, headers: dict[str, str] = OK):

    async def state(s):
        rows = await s.scalars(select(OfficeExecutionRow))
        return (
            [(v.version, v.content, v.note) for v in await store.artifact_versions(s, _aid(card))],
            [(r.edit_id, r.status, r.result, r.updated_at) for r in rows],
        )

    before, jobs = run_db(state), len(card.executor.jobs)
    response = ask(card, sid, headers)
    assert run_db(state) == before and len(card.executor.jobs) == jobs
    return response


def _aid(card: Office) -> uuid.UUID:
    return uuid.UUID(card.aid)


def saved_by_browser(card: Office) -> None:

    async def go(s):
        content = (await store.artifact_versions(s, _aid(card)))[-1].content
        edit_id = ai_edit_id(*card.ref)
        await store.add_artifact_version(
            s, _aid(card), content, message_id=card.ref[0], note="改营收", edit_id=edit_id
        )
        await s.commit()

    run_db(go)


def set_record(card: Office, status: str) -> None:
    async def go(s):
        [row] = await s.scalars(select(OfficeExecutionRow))
        row.status, row.result = status, {}
        await s.commit()

    run_db(go)


def is_applied(response) -> bool:
    assert response.status_code == 200, response.text
    out = response.json()
    return (out["status"], out["version"], out["latest_version"]) == ("applied", 2, 2)


def is_unknown(response) -> bool:

    return (response.status_code, response.json()["error"]["code"]) == (409, "OFFICE_EXEC_UNKNOWN")


def test_a_saved_version_without_a_record_is_applied(mcp):
    with build_app(Script(("text", "")), mcp) as client:
        card = Office(client)
        saved_by_browser(card)
        assert is_applied(look(card))

        assert look(card).json() == card.approve()
        assert card.executor.jobs == []


@pytest.mark.parametrize("status", ["running", "failed"])
def test_a_saved_version_with_an_unfinished_record_is_applied(mcp, status):

    with build_app(Script(("text", "")), mcp) as client:
        card = Office(client)
        assert card.approve()["status"] == "applied"
        set_record(card, status)
        assert is_applied(look(card))


def test_nothing_saved_is_reported_as_before(mcp):
    with build_app(Script(("text", "")), mcp) as client:
        card = Office(client)
        assert look(card).status_code == 404

        store_as(card, LAST["another_tool"])
        assert look(card).status_code == 404


def test_an_interrupted_execution_that_saved_nothing_is_failed(mcp):
    with build_app(Script(("text", "")), mcp) as client:
        card = Office(client)
        message_id, call_id = card.ref

        async def started(s):
            s.add(
                OfficeExecutionRow(
                    artifact_id=_aid(card),
                    edit_id=ai_edit_id(message_id, call_id),
                    tenant_id=ME.tenant_id,
                    owner_id=ME.actor_id,
                    session_id=card.sid,
                    message_id=message_id,
                    call_id=call_id,
                    status="running",
                )
            )
            await s.commit()

        run_db(started)
        out = look(card)
        assert out.status_code == 200 and out.json()["status"] == "failed"

        tasks = client.app.state.office_exec_tasks
        tasks[(_aid(card), ai_edit_id(message_id, call_id))] = object()
        saved_by_browser(card)
        assert look(card).json()["status"] == "running"
        tasks.clear()


def test_another_tab_sees_running_then_the_result(mcp):

    started, go_on = threading.Event(), threading.Event()

    class Slow(FakeExecutor):
        async def run(self, fmt, data, changes):
            run = await super().run(fmt, data, changes)
            started.set()
            while not go_on.is_set():
                await asyncio.sleep(0.01)
            return run

    with build_app(Script(("text", "")), mcp) as client, ThreadPoolExecutor(1) as pool:
        card = Office(client)
        card.executor = client.app.state.craft_executor = Slow(card.executor.answer)
        approving = pool.submit(card.approve)
        try:
            assert started.wait(20)
            out = look(card)
            assert out.status_code == 200 and out.json()["status"] == "running"
        finally:
            go_on.set()
        assert approving.result(20)["status"] == "applied"
        assert look(card).json() == approving.result()
        assert len(card.executor.jobs) == 1


@pytest.mark.parametrize("record", [None, "failed", "running"])
@pytest.mark.parametrize("when", ["before", "while_reading"])
def test_an_active_task_wins_over_an_older_record(mcp, monkeypatch, record, when):

    with build_app(Script(("text", "")), mcp) as client:
        card = Office(client)
        if record:
            card.executor.answer = ExecFailedError("超时")
            assert card.approve()["status"] == "failed"
            set_record(card, record)
        tasks = client.app.state.office_exec_tasks = {}
        key = (_aid(card), ai_edit_id(*card.ref))
        real = store.artifact_versions

        async def meanwhile(s, artifact_id):
            tasks[key] = object()
            return await real(s, artifact_id)

        if when == "before":
            tasks[key] = object()
        else:
            monkeypatch.setattr(store, "artifact_versions", meanwhile)
        out = ask(card)
        assert out.status_code == 200 and out.json()["status"] == "running"
        tasks.clear()


def test_a_lookup_that_fails_is_neither_found_nor_missing(mcp, monkeypatch):
    with build_app(Script(("text", "")), mcp) as client:
        card = Office(client)
        saved_by_browser(card)

        async def down(s, artifact_id):
            raise AssistantError("DATABASE_UNAVAILABLE", "数据库暂时不可用", 503)

        with monkeypatch.context() as patch:
            patch.setattr(store, "artifact_versions", down)
            response = ask(card)
        assert response.status_code == 503
        assert is_applied(look(card))


def test_another_session_or_user_learns_nothing(mcp):
    with build_app(Script(("text", "")), mcp) as client:
        card = Office(client)
        saved_by_browser(card)
        assert look(card, sid=new_session()).status_code == 404
        for token in ("tok-other", "tok-same-id"):
            headers = {"Authorization": f"Bearer {token}"}
            assert look(card, headers=headers).status_code == 404


MINE: dict[str, tuple[str, Callable[[Part], list[Part]]]] = {
    "called_twice": (
        "complete",
        lambda good: [{**good, "input": Office.wrong(good["input"])}, good],
    ),
    "merged_when_interrupted": (
        "interrupted",
        lambda good: unmarked(interrupted(good, Office.wrong(good["input"]), good["input"])),
    ),
    "single_in_an_old_interrupted_turn": (
        "error",
        lambda good: unmarked(interrupted(good, good["input"])),
    ),
}


@pytest.mark.parametrize("case", MINE)
def test_the_version_of_the_last_call_is_recognised(mcp, case):
    with build_app(Script(("text", "")), mcp) as client:
        card = Office(client)
        saved_by_browser(card)
        status, build = MINE[case]
        store_as(card, build, status)
        assert is_applied(look(card))


def _elsewhere(good: Part) -> Part:
    return {**good, "output": {**good["output"], "artifact_id": str(uuid.uuid4())}}


NOT_MINE: dict[str, Callable[[Part], list[Part]]] = {
    **LAST,
    "another_file": lambda good: [good, _elsewhere(good)],
    "gone": lambda good: [{**OTHER, "toolCallId": "别的编号"}],
    "only_a_failure": lambda good: [failed(good)],
}


@pytest.mark.parametrize("status", ["complete", "interrupted"])
@pytest.mark.parametrize("case", NOT_MINE)
def test_a_version_that_may_belong_to_another_call_is_unknown(mcp, case, status):
    with build_app(Script(("text", "")), mcp) as client:
        card = Office(client)
        saved_by_browser(card)
        store_as(card, NOT_MINE[case], status)
        assert is_unknown(look(card))


def test_an_unclear_version_in_another_file_stays_unknown_when_merged(mcp):
    with build_app(Script(("text", "")), mcp) as client:
        card = Office(client)
        saved_by_browser(card)

        def build(good: dict[str, Any]) -> list[Part]:
            return unmarked(interrupted(_elsewhere(good), good["input"]))

        store_as(card, build, "interrupted")
        assert is_unknown(look(card))
