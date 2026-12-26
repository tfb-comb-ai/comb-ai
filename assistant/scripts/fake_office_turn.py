#!/usr/bin/env python
# ruff: noqa: E501


from __future__ import annotations

import asyncio
import json
import os
import sys
import uuid

from shuzi_assistant import craft_catalog, store
from shuzi_assistant.auth import Principal
from shuzi_assistant.db import Database
from shuzi_assistant.models import SessionRow
from shuzi_assistant.office_ops import OfficeProposalError, check
from shuzi_assistant.office_tools import load_version, parse
from shuzi_assistant.types import NewMessage


async def main(session_id: uuid.UUID, args: dict, text: str, legacy: bool = False) -> dict:
    db = Database(os.environ["ASSISTANT_DATABASE_URL"])
    try:
        async with db.session() as s:
            row = await s.get(SessionRow, session_id)
            if row is None:
                raise SystemExit("会话不存在")
            principal = Principal(row.tenant_id, row.user_id, "viewer", "smoke", "")
            head = row.head_message_id
        aid, at, latest, content, data = await load_version(
            db, principal, session_id, args["artifact_id"], None
        )
        head_out = {
            "proposed": True,
            "artifact_id": str(aid),
            "format": content.format,
            "base_version": latest,
        }
        try:
            if legacy:
                output = {**head_out, "changes": args["changes"]}
            elif content.format in craft_catalog.APPS:
                output = {
                    **head_out,
                    **craft_catalog.check_proposal(content.format, args["changes"], {}, None),
                }
            else:
                checked = check(content.format, args["changes"], parse(content.format, data))
                output = {**head_out, "changes": checked.changes}
        except (OfficeProposalError, craft_catalog.CraftProposalError) as error:
            raise SystemExit(f"提议不对：{error}") from error
        call_id = f"call_fake_{uuid.uuid4().hex[:8]}"
        user = NewMessage(uuid.uuid4(), "user", [{"type": "text", "text": text}])
        reply = NewMessage(
            uuid.uuid4(),
            "assistant",
            [
                {"type": "step-start"},
                {"type": "text", "text": "我提议这样改，请在卡片上看一下改动再批准。"},
                {
                    "type": "tool-office_propose",
                    "toolCallId": call_id,
                    "state": "output-available",
                    "input": args,
                    "output": output,
                },
            ],
        )
        async with db.session() as s:
            await store.append_messages(s, session_id, head, [user, reply])
        return {"message_id": str(reply.id), "call_id": call_id, "output": output}
    finally:
        await db.dispose()


async def receipt(session_id: uuid.UUID, text: str) -> dict:
    db = Database(os.environ["ASSISTANT_DATABASE_URL"])
    try:
        async with db.session() as s:
            row = await s.get(SessionRow, session_id)
            if row is None:
                raise SystemExit("会话不存在")
            head = row.head_message_id
        message = NewMessage(uuid.uuid4(), "user", [{"type": "text", "text": text}])
        async with db.session() as s:
            await store.append_messages(s, session_id, head, [message])
        return {"message_id": str(message.id)}
    finally:
        await db.dispose()


if __name__ == "__main__":
    if len(sys.argv) > 3 and sys.argv[2] == "--receipt":
        out = asyncio.run(receipt(uuid.UUID(sys.argv[1]), sys.argv[3]))
        print(json.dumps(out, ensure_ascii=False))
        sys.exit(0)
    legacy = len(sys.argv) > 2 and sys.argv[2] == "--legacy"
    rest = [sys.argv[1], *sys.argv[3 if legacy else 2 :]]
    sid, raw = rest[0], rest[1]
    said = rest[2] if len(rest) > 2 else "改一下这份文件"
    out = asyncio.run(main(uuid.UUID(sid), json.loads(raw), said, legacy))
    print(json.dumps(out, ensure_ascii=False))
