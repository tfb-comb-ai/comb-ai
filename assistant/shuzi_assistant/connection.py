from __future__ import annotations

import asyncio
import logging

from shuzi_assistant.db import Database
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import ConnectionRow
from shuzi_assistant.secrets import Cipher

log = logging.getLogger(__name__)


async def follow_pointer(db: Database, cipher: Cipher) -> None:

    async with db.session() as s:
        row = await s.get(ConnectionRow, 1)
        token = row.target_url_enc if row else None
    if token:
        await db.switch(cipher.decrypt(token), verify=True)


async def settle(db: Database, cipher: Cipher) -> bool:

    try:
        await follow_pointer(db, cipher)
        db.error = None
        return False
    except AssistantError as exc:
        log.error("无法读取库地址指针：%s", exc.message)
        db.fail(exc.code)
        return False
    except Exception:
        log.exception("连不上指针指向的数据库")
        db.fail("unreachable")
        return True


async def retry_until_ready(db: Database, cipher: Cipher, interval: float) -> None:
    while True:
        await asyncio.sleep(interval)
        if not await settle(db, cipher):
            return
