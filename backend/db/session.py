from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache

from sqlalchemy import Connection, Engine, create_engine, event, text
from sqlalchemy.orm import Session, SessionTransaction, sessionmaker

from core.settings import get_settings

_engine: Engine | None = None
_SessionFactory: sessionmaker[Session] | None = None
_CallbackFactory: sessionmaker[Session] | None = None


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        settings = get_settings()
        _engine = create_engine(
            settings.database_url,
            pool_pre_ping=True,
            pool_size=5,
            max_overflow=10,
            future=True,
            connect_args={"options": "-c timezone=UTC"},
        )
    return _engine


def get_session_factory() -> sessionmaker[Session]:
    global _SessionFactory
    if _SessionFactory is None:
        _SessionFactory = sessionmaker(bind=get_engine(), expire_on_commit=False)
    return _SessionFactory


def get_callback_session_factory() -> sessionmaker[Session]:

    global _CallbackFactory
    if _CallbackFactory is None:
        engine = create_engine(
            get_settings().database_url,
            pool_pre_ping=True,
            pool_size=5,
            max_overflow=10,
            connect_args={"options": "-c timezone=UTC"},
        )
        _CallbackFactory = sessionmaker(bind=engine, expire_on_commit=False)
    return _CallbackFactory


REQUEST_LOCK_TIMEOUT = "30s"


def limit_lock_wait(session: Session) -> None:

    @event.listens_for(session, "after_begin")
    def _limit(_session: Session, transaction: SessionTransaction, connection: Connection) -> None:
        if not transaction.nested and connection.dialect.name == "postgresql":
            connection.execute(text(f"SET LOCAL lock_timeout = '{REQUEST_LOCK_TIMEOUT}'"))


@contextmanager
def session_scope(factory: sessionmaker[Session] | None = None) -> Iterator[Session]:

    session = (factory or get_session_factory())()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def get_db() -> Iterator[Session]:

    with session_scope() as session:
        yield session


@contextmanager
def side_transaction(session: Session) -> Iterator[Session]:

    url = session.get_bind().engine.url.render_as_string(hide_password=False)
    info = {"tenant_id": session.info["tenant_id"]} if "tenant_id" in session.info else {}
    with Session(_side_engine(url), info=info) as own, own.begin():
        yield own


@lru_cache(maxsize=4)
def _side_engine(url: str) -> Engine:
    return create_engine(
        url,
        pool_pre_ping=True,
        pool_size=2,
        max_overflow=3,
        pool_timeout=10,
        connect_args={"options": "-c timezone=UTC"},
    )
