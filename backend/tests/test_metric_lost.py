from __future__ import annotations

from datetime import datetime, timezone

from db.models import SemanticModel
from tests.test_metric_center import NATIVE, Env, _changed, _list, _measure, env  # noqa: F401


def test_lost_metrics_say_why_and_can_be_filtered(env: Env) -> None:  # noqa: F811
    kept = env.publish(NATIVE)
    retired = env.publish(NATIVE)
    rent = env.register(kept, "leases.rent", "合同租金")
    other = env.register(retired, "leases.rent", "合同租金（旧模型）")
    assert [m["id"] for m in _list(env, lost="true")] == []

    env.publish(
        _changed(lambda n: n["cubes"][0]["measures"].remove(_measure(n, "rent"))), model_id=kept
    )
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        s.get(SemanticModel, retired).deleted_at = datetime.now(timezone.utc)

    lost = {m["id"]: m["lost_reason"] for m in _list(env, lost="true")}
    assert lost == {rent["id"]: "member", other["id"]: "model"}
    assert [m["id"] for m in _list(env, lost="false")] == []
    assert env.get(other["id"])["lost_reason"] == "model"


def test_purging_the_model_deprecates_its_metrics(env: Env) -> None:  # noqa: F811
    from modules.governance import recycle

    model = env.publish(NATIVE)
    rent = env.register(model, "leases.rent", "合同租金")
    assert env.status(rent["id"], "certified").status_code == 200
    with env.factory.begin() as s:
        s.info["tenant_id"] = env.tenant
        recycle._hard_delete(s, "model", s.get(SemanticModel, model), "admin")
    after = env.get(rent["id"])
    assert after["status"] == "deprecated" and after["lost"] is True
    assert after["certified_by"] is None
