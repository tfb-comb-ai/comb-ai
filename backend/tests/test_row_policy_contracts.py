import pytest
from pydantic import ValidationError

from contracts.row_policy import RowPolicyChoice, RowPolicySave
from contracts.semantic_model import SemanticModelDraft
from contracts.space import SpaceMemberUpdate


def test_行权限选择只能二选一() -> None:
    assert RowPolicyChoice(unrestricted=True).policy_id is None
    assert RowPolicyChoice(policy_id="rp1", member="company.id").member == "company.id"
    for bad in (
        {},
        {"unrestricted": False},
        {"unrestricted": True, "policy_id": "rp1", "member": "company.id"},
        {"policy_id": "rp1"},
        {"member": "company.id"},
        {"policy_id": "rp1", "member": "company"},
    ):
        with pytest.raises(ValidationError):
            RowPolicyChoice(**bad)


def test_老草稿没有行权限字段照常反序列化() -> None:
    assert SemanticModelDraft(id="m1", name="m").row_policy is None
    draft = SemanticModelDraft(id="m1", name="m", row_policy={"unrestricted": True})
    assert draft.row_policy is not None and draft.row_policy.unrestricted


def test_人员列和值列不能是同一列() -> None:
    with pytest.raises(ValidationError):
        RowPolicySave(name="x", dataset_id="d", user_column="a", value_column="a")
    assert RowPolicySave(name=" x ", dataset_id="d", user_column="a", value_column="b").name == "x"


def test_空间成员动作多了管理行权限() -> None:
    every = [
        "members.manage",
        "connections.use",
        "connections.share",
        "folders.manage",
        "reports.edit",
        "reports.publish",
        "rowpolicy.manage",
    ]
    assert len(SpaceMemberUpdate(actions=every).actions) == 7


def test_多条规则_一条时写回老写法_存下的和以前逐字相同() -> None:
    from modules.semantic_models.service import semantic_extras

    one = RowPolicyChoice(rules=[{"policy_id": "rp1", "member": "company.id"}])
    assert (one.policy_id, one.member, one.rules) == ("rp1", "company.id", [])
    legacy = RowPolicyChoice(policy_id="rp1", member="company.id")
    assert one.model_dump() == legacy.model_dump()
    assert "rules" not in legacy.model_dump()
    draft = SemanticModelDraft(id="m1", name="m", row_policy=one.model_dump())

    assert semantic_extras(draft) == {"row_policy": {"policy_id": "rp1", "member": "company.id"}}


def test_多条规则_形状() -> None:
    from modules.semantic_models.service import semantic_extras

    two = RowPolicyChoice(
        rules=[
            {"policy_id": "rp2", "member": "region.code"},
            {"policy_id": "rp1", "member": "company.id"},
        ]
    )
    assert two.rules_of() == [("rp2", "region.code"), ("rp1", "company.id")]
    draft = SemanticModelDraft(id="m1", name="m", row_policy=two.model_dump())
    assert semantic_extras(draft)["row_policy"]["rules"][0]["member"] == "company.id"
    for bad in (
        {"rules": [{"policy_id": "rp1", "member": "company.id"}] * 2},
        {"rules": [], "unrestricted": False},
        {"rules": [{"policy_id": "rp1", "member": "a.b"}], "policy_id": "rp1", "member": "a.b"},
        {"rules": [{"policy_id": f"rp{i}", "member": f"c.m{i}"} for i in range(6)]},
        {"rules": [{"policy_id": "rp1", "member": "a.b"}], "unrestricted": True},
        {
            "rules": [{"policy_id": "rp1", "member": "a.b"}, {"policy_id": "rp2", "member": "c.d"}],
            "public_cubes": ["c"],
        },
    ):
        with pytest.raises(ValidationError):
            RowPolicyChoice(**bad)
