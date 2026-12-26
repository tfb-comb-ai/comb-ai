from __future__ import annotations

import threading

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import sessionmaker

from core.logging import get_logger
from core.settings import Settings

logger = get_logger(__name__)


class AlertWatch:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._engine: Engine | None = None

    def start(self) -> None:
        if self.settings.alert_watch_seconds <= 0:
            return
        self._engine = create_engine(
            self.settings.database_url,
            pool_size=1,
            max_overflow=1,
            pool_pre_ping=True,
            connect_args={"options": "-c timezone=UTC"},
        )
        factory = sessionmaker(bind=self._engine, expire_on_commit=False)

        def loop() -> None:
            from modules.tasks import alerting

            while not self._stop.wait(self.settings.alert_watch_seconds):
                try:
                    alerting.watch_tick(factory, self.settings)
                except Exception:  # noqa: BLE001
                    logger.exception("alert_watch_failed")

        self._thread = threading.Thread(target=loop, name="alert-watch", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=5)
        if self._engine is not None:
            self._engine.dispose()
