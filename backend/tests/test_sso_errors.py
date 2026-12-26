from __future__ import annotations

import pytest

from modules.governance import sso_errors


@pytest.mark.parametrize(
    ("error", "description", "expect"),
    [
        (
            "access_denied",
            "AADSTS50105: Your administrator has configured the application to block users",
            "用户和组",
        ),
        ("invalid_client", "AADSTS7000222: The provided client secret keys are expired.", "过期"),
        (
            "access_denied",
            "AADSTS50020: User account from identity provider does not exist",
            "公司账号",
        ),
        (
            "consent_required",
            "AADSTS65001: The user or administrator has not consented",
            "管理员同意",
        ),
        ("access_denied", "", "开通这个应用"),
        ("invalid_client", "", "系统设置 → 登录方式"),
        (
            "mismatching_state",
            "CSRF Warning! State not equal in request and response.",
            "重新点一次",
        ),
    ],
)
def test_common_failures_say_who_should_do_what(error: str, description: str, expect: str) -> None:
    message = sso_errors.explain(error, description, "公司微软")
    assert expect in message
    assert "AADSTS" not in message, "原文给管理员看，用户看到的是人话"


def test_unknown_failures_are_passed_through_verbatim() -> None:
    assert sso_errors.explain("weird", "something odd", "X") == "单点登录没有完成：something odd"
    assert sso_errors.explain("", "", "X") == "单点登录没有完成。"


def test_token_validation_failures_point_at_the_config() -> None:
    assert "common" in sso_errors.explain_token("invalid_claim: Invalid claim 'iss'", "X")
    assert "时钟" in sso_errors.explain_token("expired_token: The token is expired", "X")
