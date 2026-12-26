from __future__ import annotations

import asyncio
import json
import logging
import uuid
from collections import OrderedDict
from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable

import anyio

from shuzi_assistant.maintenance import Maintenance

log = logging.getLogger(__name__)
MAX_RUN_SECONDS = 15 * 60
Finish = Callable[[str | None], Awaitable[None]]


class _CacheLimitError(Exception):
    pass


class Preparation:
    def __init__(self, timeout: float) -> None:
        self.deadline = anyio.current_time() + timeout
        self.scope = anyio.CancelScope(deadline=self.deadline)
        self.done = asyncio.Event()
        self.stopped = False
        self.finishing = False

    async def stop(self) -> None:
        self.stopped = True
        self.scope.cancel()
        await self.done.wait()


class SteerBox:
    def __init__(self) -> None:
        self._pending: list[tuple[str, str]] = []
        self._announce: list[tuple[str, str]] = []
        self._closed = False
        self.delivered: list[str] = []

    def push(self, steer_id: str, text: str) -> bool:

        if self._closed:
            return False
        self._pending.append((steer_id, text))
        return True

    def withdraw(self, steer_id: str) -> bool:

        before = len(self._pending)
        self._pending = [item for item in self._pending if item[0] != steer_id]
        return len(self._pending) < before

    def take(self) -> list[tuple[str, str]]:
        taken, self._pending = self._pending, []
        self._announce.extend(taken)
        self.delivered.extend(steer_id for steer_id, _ in taken)
        return taken

    def announce(self) -> list[tuple[str, str]]:

        out, self._announce = self._announce, []
        return out

    def close(self) -> None:
        self._closed = True


class ActiveStream:
    def __init__(
        self,
        stream_id: uuid.UUID,
        *,
        max_bytes: int,
        max_events: int,
        environment_id: str | None = None,
    ) -> None:
        self.stream_id = stream_id
        self.environment_id = environment_id
        self._max_bytes = max_bytes
        self._max_events = max_events
        self._bytes = 0
        self._chunks: list[str] = []
        self._changed = asyncio.Event()
        self._started = asyncio.Event()
        self._done = False
        self._finishing = False
        self._stopping = False
        self.task: asyncio.Task[None] | None = None
        self.failure: Exception | None = None
        self.steer: SteerBox | None = None

    def _append(self, chunk: str, *, terminal: bool = False) -> None:
        size = len(chunk.encode("utf-8"))
        if not terminal and (
            self._bytes + size > self._max_bytes or len(self._chunks) >= self._max_events
        ):
            raise _CacheLimitError
        self._bytes += size
        self._chunks.append(chunk)
        self._wake()

    def push(self, chunk: str) -> None:

        self._append(chunk, terminal=True)

    def _wake(self) -> None:
        self._changed.set()
        self._changed = asyncio.Event()

    async def subscribe(self) -> AsyncGenerator[str, None]:
        cursor = 0
        while True:
            if cursor < len(self._chunks):
                chunk = self._chunks[cursor]
                cursor += 1
                yield chunk
            elif self._done:
                return
            else:
                await self._changed.wait()

    async def stop(self) -> None:

        await self._started.wait()
        task = self.task
        if task is not None:
            if not self._stopping and not self._finishing and not task.done():
                self._stopping = True
                task.cancel()
            await asyncio.shield(task)


class ActiveStreams:
    def __init__(
        self,
        maintenance: Maintenance,
        *,
        max_bytes: int = 8 * 1024 * 1024,
        max_events: int = 20_000,
        timeout: float = MAX_RUN_SECONDS,
    ) -> None:
        self._maintenance = maintenance
        self._max_bytes = max_bytes
        self._max_events = max_events
        self._timeout = timeout
        self._streams: dict[uuid.UUID, ActiveStream] = {}
        self._preparing: dict[uuid.UUID, Preparation] = {}
        self._preparation_owners: set[Preparation] = set()
        self._running: set[ActiveStream] = set()
        self._stopped: OrderedDict[uuid.UUID, float] = OrderedDict()

    def get(self, session_id: uuid.UUID) -> ActiveStream | None:
        return self._streams.get(session_id)

    def prepare(self, session_id: uuid.UUID) -> Preparation:
        active = self._streams.get(session_id)
        previous = self._preparing.get(session_id)
        if (previous is not None and not previous.finishing) or (
            active is not None and not active._finishing
        ):
            raise RuntimeError("会话已经有正在运行的回答")
        if active is not None:
            del self._streams[session_id]
        preparation = Preparation(self._timeout)
        self._preparing[session_id] = preparation
        self._preparation_owners.add(preparation)
        self._stopped.pop(session_id, None)
        return preparation

    def prepared(self, session_id: uuid.UUID, preparation: Preparation) -> None:
        if self._preparing.get(session_id) is preparation:
            del self._preparing[session_id]
        self._preparation_owners.discard(preparation)
        preparation.done.set()

    def preparation_stopped(self, session_id: uuid.UUID, preparation: Preparation) -> None:
        if self._preparing.get(session_id) is preparation:
            self._remember_stop(session_id)

    def _remember_stop(self, session_id: uuid.UUID) -> None:

        self._stopped.pop(session_id, None)
        self._stopped[session_id] = anyio.current_time() + 60
        if len(self._stopped) > 1024:
            self._stopped.popitem(last=False)

    def was_stopped(self, session_id: uuid.UUID) -> bool:
        expires = self._stopped.get(session_id)
        if expires is None:
            return False
        if expires <= anyio.current_time():
            del self._stopped[session_id]
            return False
        return True

    async def stop(self, session_id: uuid.UUID) -> None:

        if preparation := self._preparing.get(session_id):
            await preparation.stop()
        elif stream := self.get(session_id):
            await stream.stop()

    def start(
        self,
        session_id: uuid.UUID,
        stream_id: uuid.UUID,
        source: AsyncIterator[str],
        finish: Finish,
        *,
        environment_id: str | None = None,
    ) -> ActiveStream:
        previous = self._streams.get(session_id)
        if previous is not None and not previous._finishing:
            raise RuntimeError("会话已经有正在运行的回答")
        stream = ActiveStream(
            stream_id,
            max_bytes=self._max_bytes,
            max_events=self._max_events,
            environment_id=environment_id,
        )
        self._streams[session_id] = stream
        self._running.add(stream)

        self._maintenance.inflight += 1
        preparation = self._preparing.get(session_id)

        remaining = (
            max(0.0, preparation.deadline - anyio.current_time())
            if preparation is not None
            else self._timeout
        )
        stream.task = asyncio.create_task(self._run(session_id, stream, source, finish, remaining))
        return stream

    async def _run(
        self,
        session_id: uuid.UUID,
        stream: ActiveStream,
        source: AsyncIterator[str],
        finish: Finish,
        timeout: float,
    ) -> None:
        stream._started.set()
        error: str | None = None
        aborted = False
        try:
            with anyio.fail_after(timeout):
                async for chunk in source:
                    stream._append(chunk)
        except asyncio.CancelledError:
            aborted = True
        except _CacheLimitError as exc:
            stream.failure = exc
            error = "这次回答内容过长，已停止生成，请把问题拆小一点再问。"
        except TimeoutError as exc:
            stream.failure = exc
            error = "这次回答生成超时，已停止，请重试或把问题拆小一点再问。"
        except Exception as exc:
            stream.failure = exc
            error = "这次回答中断了，请重试。"
        finally:
            stream._finishing = True
            try:
                with anyio.CancelScope(shield=True):
                    close = getattr(source, "aclose", None)
                    try:
                        if close is not None:
                            await close()
                    finally:
                        await finish(error)
            except Exception:
                log.exception("助手后台回答收尾失败 session_id=%s", session_id)
                error = "这次回答保存失败了，请刷新会话后重试。"
            finally:
                if error:
                    payload = json.dumps({"type": "error", "errorText": error}, ensure_ascii=False)
                    stream._append(f"data: {payload}\n\n", terminal=True)
                    stream._append("data: [DONE]\n\n", terminal=True)
                elif aborted:
                    stream._append('data: {"type":"abort"}\n\n', terminal=True)
                    stream._append("data: [DONE]\n\n", terminal=True)
                stream._done = True
                stream._wake()
                if self._streams.get(session_id) is stream:
                    if aborted:
                        self._remember_stop(session_id)
                    del self._streams[session_id]
                self._running.discard(stream)
                self._maintenance.inflight -= 1

    async def aclose(self) -> None:
        await asyncio.gather(
            *(stream.stop() for stream in list(self._running)),
            *(preparation.stop() for preparation in list(self._preparation_owners)),
        )
