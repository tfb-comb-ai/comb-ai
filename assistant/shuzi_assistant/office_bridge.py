from __future__ import annotations

import asyncio
import contextlib
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

TTL = 15.0
LIVE = 30.0
POLL_WAIT = 20.0

Key = tuple[str, str, uuid.UUID, uuid.UUID]


@dataclass
class Command:
    id: str
    action: str
    target: dict[str, Any]
    tab_id: str
    expires: float
    expires_at: datetime
    claimed: bool = False
    outcome: dict[str, Any] | None = None
    done: asyncio.Event = field(default_factory=asyncio.Event)


class OfficeBridge:
    def __init__(self) -> None:
        self._tabs: dict[Key, dict[str, float]] = {}
        self._commands: dict[Key, dict[str, Command]] = {}
        self._wake: dict[Key, asyncio.Event] = {}

    def _seen(self, key: Key, tab_id: str) -> None:
        now = time.monotonic()
        tabs = self._tabs.setdefault(key, {})
        tabs[tab_id] = now
        for tab, at in list(tabs.items()):
            if now - at > LIVE:
                del tabs[tab]

    def _pending(self, key: Key, tab_id: str) -> list[Command]:
        now = time.monotonic()
        commands = self._commands.get(key, {})
        for cid, cmd in list(commands.items()):
            if now > cmd.expires and cmd.outcome is None:
                cmd.outcome = {"status": "timeout"}
                cmd.done.set()
            if cmd.outcome is not None and now > cmd.expires + TTL:
                del commands[cid]
        return [
            c
            for c in commands.values()
            if c.tab_id == tab_id and not c.claimed and c.outcome is None
        ]

    async def poll(self, key: Key, tab_id: str, wait: float = POLL_WAIT) -> list[Command]:

        self._seen(key, tab_id)
        found = self._pending(key, tab_id)
        if found or wait <= 0:
            return found
        event = self._wake.setdefault(key, asyncio.Event())
        with contextlib.suppress(asyncio.TimeoutError):
            await asyncio.wait_for(event.wait(), wait)
        self._seen(key, tab_id)
        return self._pending(key, tab_id)

    def claim(self, key: Key, command_id: str, tab_id: str) -> bool:
        cmd = self._commands.get(key, {}).get(command_id)
        if cmd is None or cmd.tab_id != tab_id or cmd.claimed or cmd.outcome is not None:
            return False
        if time.monotonic() > cmd.expires:
            cmd.outcome = {"status": "timeout"}
            cmd.done.set()
            return False
        cmd.claimed = True
        return True

    def result(self, key: Key, command_id: str, tab_id: str, ok: bool, message: str) -> bool:
        cmd = self._commands.get(key, {}).get(command_id)
        if cmd is None or cmd.tab_id != tab_id or not cmd.claimed or cmd.outcome is not None:
            return False
        if time.monotonic() > cmd.expires:
            cmd.outcome = {"status": "timeout"}
        else:
            cmd.outcome = {"status": "failed", "message": message}
            if ok:
                cmd.outcome = {"status": "done", **({"detail": message} if message else {})}
        cmd.done.set()
        return True

    def live_tab(self, key: Key) -> str | None:
        now = time.monotonic()
        tabs = {t: at for t, at in self._tabs.get(key, {}).items() if now - at <= LIVE}
        return max(tabs, key=lambda t: tabs[t]) if tabs else None

    async def send(
        self, key: Key, action: str, target: dict[str, Any], ttl: float = TTL
    ) -> dict[str, Any]:

        tab = self.live_tab(key)
        if tab is None:
            return {"status": "no_page"}
        cmd = Command(
            id=uuid.uuid4().hex,
            action=action,
            target=target,
            tab_id=tab,
            expires=time.monotonic() + ttl,
            expires_at=datetime.fromtimestamp(time.time() + ttl, tz=timezone.utc),
        )
        self._commands.setdefault(key, {})[cmd.id] = cmd
        wake = self._wake.pop(key, None)
        if wake is not None:
            wake.set()
        with contextlib.suppress(asyncio.TimeoutError):
            await asyncio.wait_for(cmd.done.wait(), ttl + 0.5)
        outcome = cmd.outcome or {"status": "timeout"}
        if cmd.outcome is None:
            cmd.outcome = outcome
        outcome = {**outcome, "command_id": cmd.id, "claimed": cmd.claimed}
        return outcome
