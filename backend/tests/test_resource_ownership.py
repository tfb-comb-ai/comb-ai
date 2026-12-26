from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from modules.governance import authorization
from tests.test_code_apply_dataset import grant_role
from tests.test_code_apply_deploy import apply, named, save_item
from tests.test_code_apply_model import check, live_ready, model_item
from tests.test_code_deploy import env  # noqa: F401  pytest
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration


def new_chart(e: Env, code: str, name: str) -> dict:
    return {
        "kind": "chart",
        "code": code,
        "op": "save",
        "definition": named(e, name),
        "name": name,
        "base": {},
    }


def test_report_users_only_touch_their_own_reports_and_never_models(
    env: Env,  # noqa: F811
    monkeypatch,
) -> None:
    live_ready(env)
    for user in ("writer", "writer2"):
        grant_role(env, user, "report_viewer")

    refused = check(env, model_item(env), "writer")
    assert refused.status_code == 403 and "models.edit" in refused.text, refused.text
    refused = apply(env, [model_item(env)], user="writer")
    assert refused.status_code == 403 and "models.edit" in refused.text, refused.text

    refused = apply(env, [save_item(env, "alpha", "乙改的")], user="writer")
    assert refused.status_code == 403 and "不是你创建的" in refused.text, refused.text

    made = apply(env, [new_chart(env, "w_chart", "我的图")], user="writer")
    assert made.status_code == 200 and made.json()["state"] == "applied", made.text
    again = apply(env, [save_item(env, "w_chart", "我的图·改")], user="writer")
    assert again.status_code == 200 and again.json()["state"] == "applied", again.text

    theirs = save_item(env, "w_chart", "别人改的")
    refused = apply(env, [theirs], user="writer2")
    assert refused.status_code == 403 and "不是你创建的" in refused.text, refused.text
    refused = apply(env, [{**theirs, "op": "delete", "definition": None}], user="writer2")
    assert refused.status_code == 403, refused.text

    made = apply(env, [new_chart(env, "w_tmp", "临时的")], user="writer")
    assert made.status_code == 200 and made.json()["state"] == "applied", made.text
    mine = {**save_item(env, "w_tmp", "临时的"), "op": "delete", "definition": None}
    gone = apply(env, [mine], user="writer")
    assert gone.status_code == 200 and gone.json()["state"] == "applied", gone.text

    grant_role(env, "writer2", "data_analyst")
    allowed = apply(env, [save_item(env, "w_chart", "分析师改的")], user="writer2")
    assert allowed.status_code == 200 and allowed.json()["state"] == "applied", allowed.text

    later = datetime.now(timezone.utc) + timedelta(days=1)
    monkeypatch.setattr(authorization, "REPORT_OWNERSHIP_SINCE", later)
    refused = apply(env, [save_item(env, "w_chart", "存量的")], user="writer")
    assert refused.status_code == 403 and "不是你创建的" in refused.text, refused.text
    owner = apply(env, [save_item(env, "w_chart", "所有者改的")])
    assert owner.status_code == 200 and owner.json()["state"] == "applied", owner.text
