from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from shuzi_assistant.errors import AssistantError


class Database:
    def __init__(self, url: str, *, kind: str = "system") -> None:
        self.url = url

        self.bootstrap_url = url
        self.kind = kind

        self.error: str | None = None
        self._build(url)

    def _build(self, url: str) -> None:
        self.engine = create_async_engine(url, pool_pre_ping=True)
        self._factory = async_sessionmaker(self.engine, expire_on_commit=False)

    @asynccontextmanager
    async def session(self) -> AsyncIterator[AsyncSession]:
        if self.error:
            raise AssistantError("DATABASE_UNAVAILABLE", "助手的数据库暂时不可用", 503)
        async with self._factory() as session:
            try:
                yield session
                await session.commit()
            except BaseException:
                await session.rollback()
                raise

    async def switch(self, url: str, *, kind: str = "external", verify: bool = False) -> None:

        engine = create_async_engine(url, pool_pre_ping=True, connect_args={"connect_timeout": 5})
        if verify:
            try:
                async with engine.connect() as conn:
                    await conn.execute(text("select 1"))
            except BaseException:
                await engine.dispose()
                raise
        old = self.engine
        self.engine = engine
        self._factory = async_sessionmaker(engine, expire_on_commit=False)
        self.url, self.kind, self.error = url, kind, None
        await old.dispose()

    def fail(self, reason: str) -> None:
        self.error = reason

    async def dispose(self) -> None:
        await self.engine.dispose()
