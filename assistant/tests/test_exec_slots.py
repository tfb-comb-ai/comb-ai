from __future__ import annotations

import asyncio
import time

import pytest

from shuzi_assistant.config import Settings
from shuzi_assistant.deck_tools import DeckRunner, deck_runner_of
from shuzi_assistant.exec_slots import ExecSlots
from shuzi_assistant.office_craft import CraftExecutor


async def _held(slot, seconds, log, name):
    async with slot:
        log.append(("start", name, time.monotonic()))
        await asyncio.sleep(seconds)
        log.append(("end", name, time.monotonic()))


async def test_a_deck_never_takes_the_last_slot():
    slots = ExecSlots(2)
    log: list = []
    decks = [asyncio.create_task(_held(slots.deck(), 0.3, log, f"deck{i}")) for i in range(2)]
    await asyncio.sleep(0.05)
    assert (slots.used, slots.decks) == (1, 1)
    await asyncio.wait_for(_held(slots.edit(), 0.01, log, "edit"), 0.1)
    await asyncio.gather(*decks)
    started = {name: t for kind, name, t in log if kind == "start"}
    ended = {name: t for kind, name, t in log if kind == "end"}
    assert started["deck1"] >= ended["deck0"] - 0.01


async def test_with_a_single_slot_a_deck_still_runs_and_edits_wait_for_it_only():
    slots = ExecSlots(1)
    log: list = []
    await asyncio.gather(
        _held(slots.deck(), 0.05, log, "deck"), _held(slots.edit(), 0.01, log, "edit")
    )
    assert slots.used == 0 and len(log) == 4


def _executors(tmp_path):
    builder = tmp_path / "deck"
    (builder / "node_modules" / "pptxgenjs").mkdir(parents=True)
    (builder / "build.mjs").write_text("")
    node = tmp_path / "node"
    node.write_text("")
    settings = Settings(
        craft_exec_cli_dir=str(tmp_path),
        craft_exec_concurrency=2,
        deck_node=str(node),
        deck_builder_dir=str(builder),
    )
    slots = ExecSlots(settings.craft_exec_concurrency)
    edit = CraftExecutor(settings, slots.edit())
    return edit, DeckRunner(settings, slots)


async def test_two_deck_builds_do_not_delay_an_approved_office_edit(tmp_path, monkeypatch):
    edit, deck = _executors(tmp_path)
    log: list = []

    def fake(label, seconds):
        async def run(payload):
            log.append(("start", label, time.monotonic()))
            await asyncio.sleep(seconds)
            log.append(("end", label, time.monotonic()))
            return b'{"ok": true, "file": "", "output": []}'

        return run

    monkeypatch.setattr(deck, "_subprocess", fake("deck", 0.4))
    monkeypatch.setattr(edit, "_subprocess", fake("edit", 0.01))
    builds = [asyncio.create_task(deck.build({"slides": []}, [], [])) for _ in range(2)]
    await asyncio.sleep(0.05)
    began = time.monotonic()
    await edit.run("xlsx", b"PK", [{"command": "home.bold", "params": {}}])
    assert time.monotonic() - began < 0.2
    await asyncio.gather(*builds)
    decks = [t for kind, label, t in log if label == "deck"]
    assert sorted(decks) == decks


@pytest.mark.integration
def test_the_app_wires_both_runners_to_one_limiter(clean_database):
    from tests.support.scripted_model import Script
    from tests.test_chat import build_app

    with build_app(Script(("text", "")), "http://127.0.0.1:9") as client:
        state = client.app.state
        assert state.craft_executor._gate.slots is state.exec_slots
        assert deck_runner_of(state)._gate.slots is state.exec_slots
        assert deck_runner_of(state)._gate.deck and not state.craft_executor._gate.deck


async def test_cancelling_a_waiter_or_a_holder_never_leaks_a_slot():
    slots = ExecSlots(1)
    holder_in = asyncio.Event()

    async def hold():
        async with slots.edit():
            holder_in.set()
            await asyncio.sleep(10)

    holder = asyncio.create_task(hold())
    await holder_in.wait()
    waiter = asyncio.create_task(_held(slots.edit(), 0, [], "w"))
    await asyncio.sleep(0.01)
    waiter.cancel()
    holder.cancel()
    await asyncio.gather(holder, waiter, return_exceptions=True)
    assert (slots.used, slots.decks, slots._waiters) == (0, 0, [])
    await asyncio.wait_for(_held(slots.deck(), 0, [], "d"), 0.1)
