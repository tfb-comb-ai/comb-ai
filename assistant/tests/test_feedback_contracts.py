from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from shuzi_assistant.contracts import (
    AdminFeedbackRow,
    EvalCaseSave,
    EvalRunOut,
    FeedbackSave,
)
from tests.conftest import TEST_URL

QUERY = {
    "model_id": "after_sales",
    "view": "refunds",
    "query": {"measures": ["refunds.amount"], "dimensions": ["refunds.region"]},
}


def case(**changes) -> dict:
    return {"question": "9 月各区域退款额", "expects": "answer", "query": QUERY, **changes}


def test_feedback_reason_is_only_for_a_thumbs_down():
    assert FeedbackSave(rating="up").reason is None
    assert FeedbackSave(rating="down", reason="wrong_number", comment="差了一位").reason == (
        "wrong_number"
    )
    assert FeedbackSave(rating="down").reason is None
    with pytest.raises(ValidationError):
        FeedbackSave(rating="up", reason="slow")


@pytest.mark.parametrize(
    "body",
    [
        {"rating": "meh"},
        {"rating": "down", "reason": "boring"},
        {"rating": "down", "comment": "字" * 2001},
        {"rating": "up", "extra": 1},
    ],
)
def test_malformed_feedback_is_refused(body):
    with pytest.raises(ValidationError):
        FeedbackSave.model_validate(body)


def test_admin_feedback_rows_carry_only_a_short_excerpt():

    row = AdminFeedbackRow(
        session_id=uuid.uuid4(),
        message_id=uuid.uuid4(),
        user_id="u1",
        rating="down",
        reason="other",
        comment="评" * 500,
        llm_model="GPT X",
        prompt_version="builtin-10.t0.u0",
        question="问" * 500,
        created_at=datetime.now(timezone.utc),
    )
    assert len(row.question) == 80 and len(row.comment) == 80


def test_an_answer_case_needs_a_runnable_query():
    assert EvalCaseSave.model_validate(case()).enabled is False
    for bad in (
        case(query=None),
        case(query={**QUERY, "model_id": ""}),
        case(query={"model_id": "m", "view": "v"}),
        case(query={"model_id": "m", "view": "v", "query": {"measures": []}}),
        case(query={**QUERY, "view": None}),
    ):
        with pytest.raises(ValidationError):
            EvalCaseSave.model_validate(bad)


def test_ask_and_missing_cases_need_phrases_not_a_query():
    for expects in ("ask", "missing"):
        with pytest.raises(ValidationError):
            EvalCaseSave.model_validate(
                {"question": "上个月的估值", "expects": expects, "phrases": []}
            )
        ok = EvalCaseSave.model_validate(
            {"question": "上个月的估值", "expects": expects, "phrases": ["账面价值"]}
        )
        assert ok.query is None and ok.phrases == ["账面价值"]


def test_case_limits_are_enforced():
    huge = {**QUERY, "query": {"measures": ["refunds.amount"], "filters": ["x" * 20_000]}}
    for bad in (
        case(query=huge),
        case(question=""),
        case(question="问" * 2001),
        case(expects="answer", phrases=["短语"] * 21),
        case(phrases=["长" * 201]),
    ):
        with pytest.raises(ValidationError):
            EvalCaseSave.model_validate(bad)


def test_run_result_outcomes_are_a_closed_set():
    run = EvalRunOut.model_validate(
        {
            "id": str(uuid.uuid4()),
            "status": "done",
            "started_by": "admin1",
            "started_at": datetime.now(timezone.utc),
            "finished_at": None,
            "prompt_version": "builtin-10.t0.u0",
            "total": 1,
            "passed": 0,
            "not_scored": 1,
            "results": [
                {
                    "case_id": str(uuid.uuid4()),
                    "outcome": "not_scored",
                    "failures": ["无法重算期望值：403"],
                    "expected": [],
                }
            ],
            "error": None,
        }
    )
    assert run.results[0].outcome == "not_scored"
    with pytest.raises(ValidationError):
        EvalRunOut.model_validate({**run.model_dump(), "status": "queued"})


@pytest.fixture
def db(clean_database):
    engine = create_engine(TEST_URL)
    with engine.connect() as conn:
        yield conn
    engine.dispose()


def insert_message(conn) -> tuple[uuid.UUID, uuid.UUID]:
    session_id, message_id = uuid.uuid4(), uuid.uuid4()
    conn.execute(
        text(
            "INSERT INTO assistant.session (id, tenant_id, user_id, title, title_source, "
            "created_at, updated_at, last_message_at) VALUES (:s, 'default', 'u1', '', 'auto', "
            "now(), now(), now())"
        ),
        {"s": session_id},
    )
    conn.execute(
        text(
            "INSERT INTO assistant.message (id, session_id, role, parts, status, search_text, "
            "created_at) VALUES (:m, :s, 'assistant', '[]'::jsonb, 'complete', '', now())"
        ),
        {"m": message_id, "s": session_id},
    )
    conn.commit()
    return session_id, message_id


def feedback(conn, session_id, message_id, **over):
    values = {
        "m": message_id,
        "s": session_id,
        "rating": "down",
        "reason": "slow",
        **over,
    }
    conn.execute(
        text(
            "INSERT INTO assistant.feedback (message_id, session_id, tenant_id, user_id, rating, "
            "reason, comment, created_at, updated_at) VALUES (:m, :s, 'default', 'u1', :rating, "
            ":reason, '', now(), now())"
        ),
        values,
    )


@pytest.mark.integration
def test_feedback_table_rejects_unknown_ratings_and_reasons(db):
    session_id, message_id = insert_message(db)
    for over in ({"rating": "meh"}, {"reason": "boring"}):
        with pytest.raises(IntegrityError):
            feedback(db, session_id, message_id, **over)
        db.rollback()
    feedback(db, session_id, message_id)
    db.commit()


@pytest.mark.integration
def test_feedback_goes_away_with_its_message_and_session(db):
    session_id, message_id = insert_message(db)
    feedback(db, session_id, message_id)
    db.commit()
    db.execute(text("DELETE FROM assistant.session WHERE id = :s"), {"s": session_id})
    db.commit()
    assert db.execute(text("SELECT count(*) FROM assistant.feedback")).scalar() == 0


@pytest.mark.integration
def test_eval_case_table_refuses_an_answer_case_without_a_query(db):
    insert = text(
        "INSERT INTO assistant.eval_case (id, tenant_id, question, expects, query, created_by, "
        "created_at, updated_at) VALUES (:id, 'default', 'q', :expects, :query, 'a1', now(), now())"
    )
    with pytest.raises(IntegrityError):
        db.execute(insert, {"id": uuid.uuid4(), "expects": "answer", "query": None})
    db.rollback()
    db.execute(insert, {"id": uuid.uuid4(), "expects": "ask", "query": None})
    db.commit()
    with pytest.raises(IntegrityError):
        db.execute(insert, {"id": uuid.uuid4(), "expects": "guess", "query": None})
    db.rollback()


@pytest.mark.integration
def test_eval_run_table_refuses_an_unknown_status(db):
    with pytest.raises(IntegrityError):
        db.execute(
            text(
                "INSERT INTO assistant.eval_run (id, tenant_id, status, started_by, started_at) "
                "VALUES (:id, 'default', 'queued', 'a1', now())"
            ),
            {"id": uuid.uuid4()},
        )
    db.rollback()
