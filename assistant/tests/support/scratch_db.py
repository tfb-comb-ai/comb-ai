from __future__ import annotations

import os
from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url


def _admin(base_url: str):
    return create_engine(make_url(base_url).set(database="postgres"), isolation_level="AUTOCOMMIT")


def upgrade(url: str) -> None:

    from shuzi_assistant.migrate import upgrade_database

    upgrade_database(url)


@contextmanager
def scratch_database(
    base_url: str, suffix: str = "target", *, migrate: bool = True
) -> Iterator[str]:

    base = make_url(base_url)
    name = f"{base.database}_{suffix}_{os.getpid()}"
    admin = _admin(base_url)
    with admin.connect() as conn:
        conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        conn.execute(text(f'CREATE DATABASE "{name}"'))
    url = base.set(database=name).render_as_string(hide_password=False)
    try:
        if migrate:
            upgrade(url)
        yield url
    finally:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()
