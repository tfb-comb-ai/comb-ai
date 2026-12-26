from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Protocol

from sqlalchemy import select, text

from shuzi_assistant.auth import Principal
from shuzi_assistant.contracts import OfficeFileEvent, OfficePerson
from shuzi_assistant.models import ArtifactRow, ArtifactVersionRow

log = logging.getLogger(__name__)

CHANNEL = "shuzi_office"
AI_NAME = "AI 助手"
THROTTLE = 0.5
HEARTBEAT = 10.0
NODE_TTL = 30.0
GRACE = 5.0
MAX_PAYLOAD = 7900


class Bus(Protocol):
    async def publish(self, message: dict[str, Any]) -> None: ...


@dataclass
class Entry:
    client_id: str
    tenant_id: str
    actor_id: str
    name: str
    kind: str
    position: dict[str, Any] | None = None
    conns: int = 0
    pub_at: float = 0.0
    pending: bool = False
    gone: asyncio.TimerHandle | None = None


@dataclass
class Room:
    local: dict[str, Entry] = field(default_factory=dict)
    remote: dict[tuple[str, str], Entry] = field(default_factory=dict)
    subs: set[asyncio.Event] = field(default_factory=set)
    version: OfficeFileEvent | None = None
    gone: bool = False
    refreshing: bool = False
    again: bool = False

    def wake(self) -> None:
        for event in self.subs:
            event.set()


async def load_version(db: Any, file_id: uuid.UUID) -> OfficeFileEvent | None:

    async with db.session() as s:
        row = await s.scalar(
            select(ArtifactRow).where(
                ArtifactRow.id == file_id,
                ArtifactRow.kind == "office",
                ArtifactRow.hidden_at.is_(None),
            )
        )
        if row is None:
            return None
        latest = await s.get(ArtifactVersionRow, (file_id, row.latest_version))
        return OfficeFileEvent(
            type="version",
            version=row.latest_version,
            updated_at=row.updated_at,
            actor_id=latest.actor_id if latest else None,
            actor_name=latest.actor_name if latest else None,
            source=latest.source if latest else None,
            note=latest.note if latest else None,
        )


class Hub:
    def __init__(self, db: Any) -> None:
        self.db = db
        self.node = uuid.uuid4().hex[:12]
        self.rooms: dict[uuid.UUID, Room] = {}
        self.nodes: dict[str, float] = {}
        self.bus: Bus | None = None
        self._tasks: list[asyncio.Future[None]] = []

    async def start(self, bus: Bus) -> None:
        self.bus = bus
        self._tasks.append(asyncio.create_task(self._beat()))

    async def aclose(self) -> None:
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        if self.bus is not None:
            await self._send({"t": "bye", "n": self.node})

    async def _beat(self) -> None:
        while True:
            await asyncio.sleep(HEARTBEAT)
            await self._send({"t": "hb", "n": self.node})
            now = time.monotonic()
            for node in [n for n, at in self.nodes.items() if now - at > NODE_TTL]:
                self._drop_node(node)

    def room(self, file_id: uuid.UUID) -> Room:
        return self.rooms.setdefault(file_id, Room())

    def join(self, p: Principal, file_id: uuid.UUID, client_id: str, kind: str = "user") -> bool:

        room = self.room(file_id)
        entry = room.local.get(client_id)
        if entry is not None and (entry.tenant_id, entry.actor_id) != (p.tenant_id, p.actor_id):
            return False
        if entry is None:
            name = AI_NAME if kind == "assistant" else (p.display_name or p.actor_id)[:200]
            entry = room.local[client_id] = Entry(client_id, p.tenant_id, p.actor_id, name, kind)
        if entry.gone is not None:
            entry.gone.cancel()
            entry.gone = None
        entry.conns += 1
        if entry.conns == 1:
            room.wake()
            self._announce(file_id, entry)
        return True

    def leave(self, p: Principal, file_id: uuid.UUID, client_id: str, *, grace: bool) -> None:
        room = self.rooms.get(file_id)
        entry = room.local.get(client_id) if room else None
        if room is None or entry is None or entry.actor_id != p.actor_id:
            return
        entry.conns -= 1
        if entry.conns > 0:
            return
        if grace:
            entry.gone = asyncio.get_running_loop().call_later(
                GRACE, self._forget, file_id, client_id
            )
        else:
            self._forget(file_id, client_id)

    def _forget(self, file_id: uuid.UUID, client_id: str) -> None:
        room = self.rooms.get(file_id)
        if room is None or (entry := room.local.get(client_id)) is None or entry.conns > 0:
            return
        del room.local[client_id]
        room.wake()
        self._spawn(self._send({"t": "l", "n": self.node, "f": str(file_id), "c": client_id}))
        self._tidy(file_id)

    def move(
        self, p: Principal, file_id: uuid.UUID, client_id: str, position: dict[str, Any] | None
    ) -> bool:

        entry = self.rooms.get(file_id, Room()).local.get(client_id)
        if entry is None or (entry.tenant_id, entry.actor_id) != (p.tenant_id, p.actor_id):
            return False
        if entry.position != position:
            entry.position = position
            self.rooms[file_id].wake()
            self._announce(file_id, entry)
        return True

    async def relay_move(
        self, p: Principal, file_id: uuid.UUID, client_id: str, position: dict[str, Any] | None
    ) -> None:
        await self._send(
            {
                "t": "mv",
                "f": str(file_id),
                "c": client_id,
                "tn": p.tenant_id,
                "a": p.actor_id,
                "pos": position,
            }
        )

    @contextmanager
    def at_work(self, p: Principal, file_id: uuid.UUID) -> Iterator[None]:

        client_id = f"ai-{uuid.uuid4().hex[:24]}"
        self.join(p, file_id, client_id, kind="assistant")
        try:
            yield
        finally:
            self.leave(p, file_id, client_id, grace=False)

    def people(self, p: Principal, file_id: uuid.UUID, client_id: str) -> list[OfficePerson]:

        room = self.rooms.get(file_id)
        if room is None:
            return []
        out: dict[str, Entry] = {}
        for entry in [
            *room.remote.values(),
            *room.local.values(),
        ]:
            if entry.tenant_id == p.tenant_id and entry.client_id != client_id:
                out[entry.client_id] = entry
        return [
            OfficePerson(
                client_id=e.client_id,
                actor_id=e.actor_id,
                name=e.name,
                kind=e.kind,
                position=e.position,
                mine=e.actor_id == p.actor_id,
            )
            for e in sorted(out.values(), key=lambda e: (e.kind, e.actor_id, e.client_id))
        ]

    def snapshot(
        self, tenant_id: str, file_id: uuid.UUID, actor_id: str | None
    ) -> list[dict[str, Any]]:

        room = self.rooms.get(file_id)
        if room is None:
            return []
        out: dict[tuple[str, str], dict[str, Any]] = {}
        entries = sorted(
            [*room.local.values(), *room.remote.values()],
            key=lambda e: (e.kind, e.actor_id, e.client_id),
        )
        for e in entries:
            if e.tenant_id != tenant_id or (e.kind == "user" and e.actor_id == actor_id):
                continue
            out.setdefault((e.kind, e.actor_id), {"id": e.actor_id, "name": e.name, "kind": e.kind})
        return list(out.values())

    def subscribe(self, file_id: uuid.UUID) -> asyncio.Event:
        event = asyncio.Event()
        self.room(file_id).subs.add(event)
        return event

    def unsubscribe(self, file_id: uuid.UUID, event: asyncio.Event) -> None:
        if room := self.rooms.get(file_id):
            room.subs.discard(event)
            self._tidy(file_id)

    def saw(self, file_id: uuid.UUID, version: OfficeFileEvent) -> None:

        room = self.room(file_id)
        room.gone = False
        if room.version is None or _key(version) > _key(room.version):
            room.version = version
            room.wake()

    def refresh(self, file_id: uuid.UUID) -> None:

        room = self.rooms.get(file_id)
        if room is None or not room.subs:
            return
        if room.refreshing:
            room.again = True
            return
        room.refreshing = True
        self._spawn(self._refresh(file_id, room))

    async def _refresh(self, file_id: uuid.UUID, room: Room) -> None:
        try:
            while True:
                room.again = False
                try:
                    version = await load_version(self.db, file_id)
                except Exception:  # noqa: BLE001
                    log.warning("office_refresh_failed", exc_info=True)
                    return
                if version is None:
                    room.gone = True
                    room.wake()
                else:
                    self.saw(file_id, version)
                if not room.again:
                    return
        finally:
            room.refreshing = False

    def _announce(self, file_id: uuid.UUID, entry: Entry) -> None:
        if self.bus is None or entry.pending:
            return
        wait = entry.pub_at + THROTTLE - time.monotonic()
        if wait > 0:
            entry.pending = True
            asyncio.get_running_loop().call_later(wait, self._announce_now, file_id, entry)
        else:
            self._announce_now(file_id, entry)

    def _announce_now(self, file_id: uuid.UUID, entry: Entry) -> None:
        entry.pending = False
        if self.rooms.get(file_id, Room()).local.get(entry.client_id) is not entry:
            return
        entry.pub_at = time.monotonic()
        self._spawn(self._send(self._presence(file_id, entry)))

    def _presence(self, file_id: uuid.UUID, e: Entry) -> dict[str, Any]:
        return {
            "t": "p",
            "n": self.node,
            "f": str(file_id),
            "c": e.client_id,
            "tn": e.tenant_id,
            "a": e.actor_id,
            "nm": e.name,
            "k": e.kind,
            "pos": e.position,
        }

    async def _send(self, message: dict[str, Any]) -> None:
        if self.bus is None:
            return
        try:
            await self.bus.publish(message)
        except Exception:  # noqa: BLE001
            log.warning("office_publish_failed", exc_info=True)

    def _spawn(self, coro: Awaitable[None]) -> None:
        task = asyncio.ensure_future(coro)
        self._tasks.append(task)
        task.add_done_callback(self._tasks.remove)

    def _tidy(self, file_id: uuid.UUID) -> None:
        room = self.rooms.get(file_id)
        if room is not None and not (room.local or room.remote or room.subs):
            del self.rooms[file_id]

    def _drop_node(self, node: str) -> None:
        self.nodes.pop(node, None)
        for file_id, room in list(self.rooms.items()):
            if any(n == node for n, _ in room.remote):
                room.remote = {k: v for k, v in room.remote.items() if k[0] != node}
                room.wake()
                self._tidy(file_id)

    def receive(self, message: dict[str, Any]) -> None:

        kind, node = message.get("t"), str(message.get("n") or "")
        if node == self.node:
            return
        if node:
            self.nodes[node] = time.monotonic()
        try:
            if kind == "v":
                self.refresh(uuid.UUID(message["f"]))
            elif kind == "p":
                fid = uuid.UUID(message["f"])
                self.room(fid).remote[(node, message["c"])] = Entry(
                    message["c"],
                    message["tn"],
                    message["a"],
                    message["nm"],
                    message["k"],
                    message.get("pos"),
                )
                self.rooms[fid].wake()
            elif kind == "l":
                fid = uuid.UUID(message["f"])
                if (room := self.rooms.get(fid)) and room.remote.pop((node, message["c"]), None):
                    room.wake()
                    self._tidy(fid)
            elif kind == "mv":
                p = Principal(message["tn"], message["a"], "", "", "")
                self.move(p, uuid.UUID(message["f"]), message["c"], message.get("pos"))
            elif kind == "sync":
                self._spawn(self._resend())
            elif kind == "bye":
                self._drop_node(node)
        except (KeyError, ValueError, TypeError):
            log.warning("office_bad_message %s", message)

    async def _resend(self) -> None:
        for file_id, room in list(self.rooms.items()):
            for entry in list(room.local.values()):
                await self._send(self._presence(file_id, entry))

    def reconnected(self) -> None:

        for file_id, room in list(self.rooms.items()):
            if room.remote:
                room.remote.clear()
                room.wake()
            self.refresh(file_id)
            self._tidy(file_id)
        self.nodes.clear()
        self._spawn(self._send({"t": "sync", "n": self.node}))
        self._spawn(self._resend())


def _key(v: OfficeFileEvent) -> tuple[Any, Any]:
    return (v.version, v.updated_at)


class PgBus:
    def __init__(
        self,
        db: Any,
        on_message: Callable[[dict[str, Any]], None],
        on_reconnect: Callable[[], None],
    ) -> None:
        self.db = db
        self.on_message = on_message
        self.on_reconnect = on_reconnect
        self.task: asyncio.Task[None] | None = None

    def start(self) -> None:
        self.task = asyncio.create_task(self._listen())

    async def aclose(self) -> None:
        if self.task is not None:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)

    async def publish(self, message: dict[str, Any]) -> None:
        payload = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
        if len(payload.encode()) > MAX_PAYLOAD and message.get("pos") is not None:
            payload = json.dumps(message | {"pos": None}, ensure_ascii=False)
        async with self.db.session() as s:
            await s.execute(text("SELECT pg_notify(:c, :p)"), {"c": CHANNEL, "p": payload})

    async def _listen(self) -> None:
        import psycopg
        from sqlalchemy.engine import make_url

        delay = 1.0
        while True:
            url = self.db.url
            try:
                dsn = (
                    make_url(url).set(drivername="postgresql").render_as_string(hide_password=False)
                )
                async with await psycopg.AsyncConnection.connect(dsn, autocommit=True) as conn:
                    await conn.execute(f"LISTEN {CHANNEL}")
                    delay = 1.0
                    self.on_reconnect()
                    while self.db.url == url:
                        async for note in conn.notifies(timeout=5.0):
                            try:
                                self.on_message(json.loads(note.payload))
                            except Exception:  # noqa: BLE001
                                log.warning("office_notify_bad %s", note.payload, exc_info=True)
                        await conn.execute("SELECT 1")
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                log.warning("office_listener_lost: %s", exc)
                await asyncio.sleep(delay)
                delay = min(delay * 2, 10.0)
