from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from core.settings import get_settings
from modules.data_platform import landing

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT file FROM landing_job LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    with sessionmaker(bind=engine, expire_on_commit=False)() as s:
        yield s
        s.rollback()


def test_同一份落地还在排队_再提交就用那一单(session: Session) -> None:
    dataset_id = f"ds_{uuid.uuid4().hex[:10]}"

    def enqueue(file: bytes = b"a,b\n1,2\n", mode: str = "full") -> str:
        return landing.enqueue(
            session,
            dataset_id=dataset_id,
            source="upload",
            mode=mode,
            actor_id="u1",
            request={"sheet": "Sheet1", "mapping": {"a": "a"}},
            file=file,
            file_name="x.csv",
        ).id

    first = enqueue()
    assert enqueue() == first
    assert enqueue(file=b"a,b\n3,4\n") != first, "文件不一样是另一单"
    assert enqueue(mode="incremental") != first, "方式不一样是另一单"
    session.execute(text("UPDATE landing_job SET status = 'running' WHERE id = :i"), {"i": first})
    assert enqueue() != first, "已经开跑的再提交是新的一次"
