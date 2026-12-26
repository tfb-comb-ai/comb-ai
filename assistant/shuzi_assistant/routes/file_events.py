from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import StreamingResponse

from shuzi_assistant import file_store
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import OfficeFileEvent, OfficePresenceIn
from shuzi_assistant.office_presence import Hub, load_version
from shuzi_assistant.routes.files import missing

router = APIRouter(prefix="/api/v1/assistant/files", tags=["assistant"])

PING_SECONDS = 15.0
CLIENT = r"^[A-Za-z0-9-]{8,64}$"


def _sse(event: OfficeFileEvent) -> str:
    return f"data: {event.model_dump_json(exclude_none=True)}\n\n"


async def _stream(
    request: Request, principal: Principal, file_id: uuid.UUID, client: str
) -> AsyncIterator[str]:
    hub: Hub = request.app.state.office_hub
    settings = request.app.state.settings
    loop = asyncio.get_running_loop()
    deadline = loop.time() + settings.file_events_max_seconds
    wake = hub.subscribe(file_id)
    room = hub.room(file_id)
    joined = False
    seen_version: tuple[object, object] | None = None
    seen_people: str | None = None
    graceful = False
    try:
        version = await load_version(request.app.state.db, file_id)
        if version is None:
            return
        hub.saw(file_id, version)
        joined = hub.join(principal, file_id, client)
        while not room.gone:
            people = hub.people(principal, file_id, client)
            people_key = json.dumps([p.model_dump(mode="json") for p in people])
            version = room.version
            assert version is not None
            key = (version.version, version.updated_at)
            if seen_version is None:
                yield _sse(version.model_copy(update={"type": "hello", "people": people}))
            else:
                if key != seen_version:
                    yield _sse(version)
                if people_key != seen_people:
                    yield _sse(OfficeFileEvent(type="presence", people=people))
            seen_version, seen_people = key, people_key
            left = deadline - loop.time()
            if left <= 0:
                graceful = True
                return
            try:
                await asyncio.wait_for(wake.wait(), timeout=min(PING_SECONDS, left))
                wake.clear()
            except TimeoutError:
                if deadline - loop.time() > 0:
                    yield ": ping\n\n"
    finally:
        hub.unsubscribe(file_id, wake)
        if joined:
            hub.leave(principal, file_id, client, grace=graceful)


@router.get("/{file_id}/events")
async def file_events(
    file_id: uuid.UUID,
    request: Request,
    client: str = Query(pattern=CLIENT),
    principal: Principal = Depends(current_principal),
) -> StreamingResponse:
    async with request.app.state.db.session() as s:
        if await file_store.get_file(s, principal, file_id) is None:
            raise missing()
    return StreamingResponse(
        _stream(request, principal, file_id, client),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache, no-transform"},
    )


@router.put("/{file_id}/presence", status_code=204)
async def file_presence(
    file_id: uuid.UUID,
    body: OfficePresenceIn,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> Response:
    hub: Hub = request.app.state.office_hub
    position = (body.position.model_dump(exclude_none=True) if body.position else None) or None
    if hub.move(principal, file_id, body.client_id, position):
        return Response(status_code=204)
    async with request.app.state.db.session() as s:
        if await file_store.get_file(s, principal, file_id) is None:
            raise missing()
    await hub.relay_move(principal, file_id, body.client_id, position)
    return Response(status_code=204)
