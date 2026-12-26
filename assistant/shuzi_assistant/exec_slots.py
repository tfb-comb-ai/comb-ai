from __future__ import annotations

import asyncio
from types import TracebackType


class ExecSlots:
    def __init__(self, total: int) -> None:
        self.total = max(1, total)
        self.used = 0
        self.decks = 0
        self._waiters: list[asyncio.Future[None]] = []

    def edit(self) -> _Slot:
        return _Slot(self, deck=False)

    def deck(self) -> _Slot:
        return _Slot(self, deck=True)

    def _free(self, deck: bool) -> bool:
        if not deck:
            return self.used < self.total
        keep = 1 if self.total > 1 else 0
        return self.decks < 1 and self.used < self.total - keep

    async def _acquire(self, deck: bool) -> None:
        while not self._free(deck):
            waiter = asyncio.get_running_loop().create_future()
            self._waiters.append(waiter)
            try:
                await waiter
            finally:
                self._waiters.remove(waiter)
        self.used += 1
        self.decks += deck

    def _release(self, deck: bool) -> None:
        self.used -= 1
        self.decks -= deck
        for waiter in self._waiters:
            if not waiter.done():
                waiter.set_result(None)


class _Slot:
    def __init__(self, slots: ExecSlots, *, deck: bool) -> None:
        self.slots = slots
        self.deck = deck

    async def __aenter__(self) -> None:
        await self.slots._acquire(self.deck)

    async def __aexit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        trace: TracebackType | None,
    ) -> None:
        self.slots._release(self.deck)
