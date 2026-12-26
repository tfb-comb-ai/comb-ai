from __future__ import annotations

from sqlalchemy.exc import DBAPIError, OperationalError

from core.error_text import error_reason, redact, redact_secrets


def _wrapped(orig: Exception) -> DBAPIError:
    return DBAPIError.instance("SELECT amonut FROM t", None, orig, type(orig))


def test_impala_reason_on_the_second_line_is_kept() -> None:

    from impala.error import HiveServer2Error

    orig = HiveServer2Error(
        "Query 3e46cc74d0635f10:e9cd879300000000 failed:\n"
        "AnalysisException: Could not resolve column/field reference: 'amonut'\n"
    )
    reason = error_reason(_wrapped(orig))
    assert "AnalysisException: Could not resolve column/field reference: 'amonut'" in reason

    assert "[SQL:" not in reason and "sqlalche.me" not in reason and "impala.error" not in reason


def test_postgres_keeps_position_lines() -> None:
    orig = Exception(
        'relation "x" does not exist\nLINE 1: SELECT * FROM x\n                      ^'
    )
    reason = error_reason(OperationalError("SELECT * FROM x", None, orig))
    assert reason.splitlines()[:2] == ['relation "x" does not exist', "LINE 1: SELECT * FROM x"]


def test_plain_exception_and_empty_message() -> None:
    assert error_reason(ValueError("boom\n\n  detail  ")) == "boom\n  detail"
    assert error_reason(RuntimeError()) == "RuntimeError"


def test_long_messages_are_bounded() -> None:
    reason = error_reason(RuntimeError("x" * 5000), limit=100)
    assert len(reason) <= 101 and reason.endswith("…")


def test_dsn_and_secret_params_are_redacted() -> None:
    exc = OperationalError(
        "SELECT 1",
        None,
        RuntimeError(
            "connect failed: postgresql+psycopg://alice:s3cr3t@10.0.0.1:5432/dw "
            "password=top-secret PWD=odbc-pass token: tok-123"
        ),
    )
    reason = error_reason(exc)
    for leaked in ("alice:s3cr3t", "s3cr3t", "top-secret", "odbc-pass", "tok-123"):
        assert leaked not in reason
    assert "postgresql+psycopg://***:***@10.0.0.1:5432/dw" in reason
    assert "password=***" in reason and "PWD=***" in reason and "token: ***" in reason

    plain = error_reason(RuntimeError('password authentication failed for user "alice"'))
    assert plain == 'password authentication failed for user "alice"'


def test_redact_and_redact_secrets_mask_pwd_and_dsn() -> None:
    sample = (
        "postgresql+psycopg://alice:s3cr3t@10.0.0.1:5432/dw "
        "password=top-secret PWD=odbc-pass token: tok-123"
    )
    for fn in (redact, redact_secrets):
        masked = fn(sample)
        for leaked in ("alice:s3cr3t", "s3cr3t", "top-secret", "odbc-pass", "tok-123"):
            assert leaked not in masked
        assert "postgresql+psycopg://***:***@10.0.0.1:5432/dw" in masked
        assert "password=***" in masked and "PWD=***" in masked and "token: ***" in masked
