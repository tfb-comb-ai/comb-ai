import asyncio
import uuid

import pytest

from shuzi_assistant.maintenance import Maintenance
from shuzi_assistant.streams import ActiveStreams


@pytest.mark.asyncio
async def test_replay_subscribers_disconnect_and_finish_cleanup():
    maintenance = Maintenance()
    registry = ActiveStreams(maintenance)
    first = asyncio.Event()
    resume = asyncio.Event()
    finished = []

    async def source():
        yield "first"
        first.set()
        await resume.wait()
        yield "last"

    async def finish(error):
        finished.append(error)

    sid = uuid.uuid4()
    stream = registry.start(sid, uuid.uuid4(), source(), finish)
    await first.wait()
    reader = stream.subscribe()
    assert await anext(reader) == "first"
    await reader.aclose()
    assert registry.get(sid) is stream and maintenance.inflight == 1
    resumed = stream.subscribe()
    assert await anext(resumed) == "first"
    resume.set()
    assert [chunk async for chunk in resumed] == ["last"]
    assert registry.get(sid) is None
    assert maintenance.inflight == 0 and finished == [None]


@pytest.mark.asyncio
async def test_stop_cancels_source_finishes_once_and_clears_lock_owner():
    maintenance = Maintenance()
    registry = ActiveStreams(maintenance)
    started = asyncio.Event()
    closed = asyncio.Event()
    finished = []

    async def source():
        try:
            started.set()
            yield "first"
            await asyncio.Event().wait()
        finally:
            closed.set()

    async def finish(error):
        finished.append(error)

    sid = uuid.uuid4()
    stream = registry.start(sid, uuid.uuid4(), source(), finish)
    await started.wait()
    await asyncio.gather(stream.stop(), stream.stop())
    assert closed.is_set() and finished == [None] and stream.failure is None
    assert registry.get(sid) is None and maintenance.inflight == 0
    assert "abort" in "".join([chunk async for chunk in stream.subscribe()])


@pytest.mark.asyncio
@pytest.mark.parametrize("limits", [{"max_bytes": 8}, {"max_events": 1}])
async def test_cache_limits_end_generation_without_discarding_protocol_prefix(limits):
    registry = ActiveStreams(Maintenance(), **limits)
    finished = []

    async def source():
        yield "12345678"
        yield "overflow"
        pytest.fail("must not consume beyond the cache limit")

    async def finish(error):
        finished.append(error)

    sid = uuid.uuid4()
    stream = registry.start(sid, uuid.uuid4(), source(), finish)
    chunks = [chunk async for chunk in stream.subscribe()]
    assert chunks[0] == "12345678" and "overflow" not in chunks
    assert "error" in chunks[-2] and chunks[-1] == "data: [DONE]\n\n"
    assert finished and finished[0] is not None and registry.get(sid) is None
    assert type(stream.failure).__name__ == "_CacheLimitError"


@pytest.mark.asyncio
async def test_timeout_and_shutdown_cleanup_background_tasks():
    maintenance = Maintenance()
    registry = ActiveStreams(maintenance, timeout=0.02)
    errors = []

    async def source():
        await asyncio.Event().wait()
        yield "never"

    async def finish(error):
        errors.append(error)

    sid = uuid.uuid4()
    stream = registry.start(sid, uuid.uuid4(), source(), finish)
    assert "error" in "".join([chunk async for chunk in stream.subscribe()])
    assert errors[0] is not None and maintenance.inflight == 0
    assert isinstance(stream.failure, TimeoutError)
    registry.start(sid, uuid.uuid4(), source(), finish)
    await registry.aclose()
    assert registry.get(sid) is None and maintenance.inflight == 0


@pytest.mark.asyncio
async def test_stop_waits_for_persistence_instead_of_cancelling_cleanup():
    maintenance = Maintenance()
    registry = ActiveStreams(maintenance)
    saving = asyncio.Event()
    saved = asyncio.Event()

    async def source():
        yield "done"

    async def finish(error):
        saving.set()
        await saved.wait()

    sid = uuid.uuid4()
    stream = registry.start(sid, uuid.uuid4(), source(), finish)
    await saving.wait()
    stopping = asyncio.create_task(stream.stop())
    await asyncio.sleep(0)
    assert not stopping.done() and registry.get(sid) is stream and maintenance.inflight == 1
    saved.set()
    await stopping
    assert registry.get(sid) is None and maintenance.inflight == 0


@pytest.mark.asyncio
async def test_finalizer_runs_even_when_source_close_raises():
    registry = ActiveStreams(Maintenance(), max_events=1)
    finished = []

    async def source():
        try:
            yield "first"
            yield "overflow"
        finally:
            raise RuntimeError("failed to close source")

    async def finish(error):
        finished.append(error)

    sid = uuid.uuid4()
    stream = registry.start(sid, uuid.uuid4(), source(), finish)
    assert "error" in "".join([chunk async for chunk in stream.subscribe()])
    assert len(finished) == 1 and registry.get(sid) is None


@pytest.mark.asyncio
async def test_new_run_after_lock_release_does_not_lose_registry_to_old_cleanup():
    maintenance = Maintenance()
    registry = ActiveStreams(maintenance)
    saving = asyncio.Event()
    saved = asyncio.Event()
    next_started = asyncio.Event()
    next_finished = asyncio.Event()

    async def source():
        yield "first"

    async def finish(error):
        saving.set()
        await saved.wait()

    async def next_source():
        next_started.set()
        yield "second"
        await next_finished.wait()

    async def next_finish(error):
        pass

    sid = uuid.uuid4()
    previous = registry.start(sid, uuid.uuid4(), source(), finish)
    await saving.wait()

    preparation = registry.prepare(sid)
    assert registry.get(sid) is None
    current = registry.start(sid, uuid.uuid4(), next_source(), next_finish)
    registry.prepared(sid, preparation)
    await next_started.wait()
    saved.set()
    await previous.task
    assert registry.get(sid) is current and maintenance.inflight == 1
    next_finished.set()
    await current.task
    assert registry.get(sid) is None and maintenance.inflight == 0


@pytest.mark.asyncio
async def test_stop_prefers_current_preparation_to_previous_stream_cleanup():
    registry = ActiveStreams(Maintenance())
    saving = asyncio.Event()
    saved = asyncio.Event()
    preparing = asyncio.Event()

    async def source():
        yield "previous"

    async def finish(error):
        saving.set()
        await saved.wait()

    sid = uuid.uuid4()
    stream = registry.start(sid, uuid.uuid4(), source(), finish)
    await saving.wait()

    async def prepare():
        pending = registry.prepare(sid)
        try:
            with pending.scope:
                preparing.set()
                await asyncio.Event().wait()
        finally:
            registry.prepared(sid, pending)

    owner = asyncio.create_task(prepare())
    await preparing.wait()
    await asyncio.wait_for(registry.stop(sid), timeout=1)
    await owner
    assert registry.get(sid) is None
    saved.set()
    await stream.task


@pytest.mark.asyncio
async def test_shutdown_waits_for_old_cleanup_after_new_preparation_replaces_registry():
    maintenance = Maintenance()
    registry = ActiveStreams(maintenance)
    saving = asyncio.Event()
    saved = asyncio.Event()
    preparing = asyncio.Event()

    async def source():
        yield "old"

    async def finish(error):
        saving.set()
        await saved.wait()

    sid = uuid.uuid4()
    registry.start(sid, uuid.uuid4(), source(), finish)
    await saving.wait()

    async def prepare():
        pending = registry.prepare(sid)
        try:
            with pending.scope:
                preparing.set()
                await asyncio.Event().wait()
        finally:
            registry.prepared(sid, pending)

    owner = asyncio.create_task(prepare())
    await preparing.wait()
    shutting_down = asyncio.create_task(registry.aclose())
    await owner
    assert not shutting_down.done() and maintenance.inflight == 1
    saved.set()
    await shutting_down
    assert maintenance.inflight == 0


@pytest.mark.asyncio
async def test_preparation_time_is_deducted_from_active_generation_timeout():
    registry = ActiveStreams(Maintenance(), timeout=0.2)
    sid = uuid.uuid4()
    preparation = registry.prepare(sid)

    async def source():
        await asyncio.Event().wait()
        yield "never"

    async def finish(error):
        assert error is not None

    await asyncio.sleep(0.15)
    stream = registry.start(sid, uuid.uuid4(), source(), finish)
    registry.prepared(sid, preparation)
    await asyncio.wait_for(asyncio.shield(stream.task), timeout=0.12)
    assert "error" in "".join([chunk async for chunk in stream.subscribe()])


@pytest.mark.asyncio
async def test_stop_markers_expire_are_bounded_and_clear_on_next_prepare(monkeypatch):
    now = [0.0]
    monkeypatch.setattr("shuzi_assistant.streams.anyio.current_time", lambda: now[0])
    registry = ActiveStreams(Maintenance())
    sessions = [uuid.uuid4() for _ in range(1025)]
    for sid in sessions:
        registry._remember_stop(sid)
    assert not registry.was_stopped(sessions[0])
    sid = sessions[-1]
    assert registry.was_stopped(sid)
    preparation = registry.prepare(sid)
    assert not registry.was_stopped(sid)
    registry.prepared(sid, preparation)
    now[0] = 61
    assert not registry.was_stopped(sessions[-2])


@pytest.mark.asyncio
async def test_previous_preparation_cleanup_does_not_stop_or_remove_new_preparation():
    registry = ActiveStreams(Maintenance())
    sid = uuid.uuid4()
    old = registry.prepare(sid)
    old.finishing = True
    current = registry.prepare(sid)
    registry.preparation_stopped(sid, old)
    registry.prepared(sid, old)
    assert not registry.was_stopped(sid) and not current.done.is_set()
    registry.prepared(sid, current)
