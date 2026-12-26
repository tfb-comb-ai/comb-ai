from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sqlalchemy import select

from contracts.authorization import RESOURCE_ACTIONS
from db.authorization_models import ResourcePolicy
from db.report_models import LibraryEntry, ReportShareGrant
from db.space_models import Space, SpaceMember
from tests import test_folder_authorization as folders

authorization_api = folders.authorization_api
tree = folders.tree
pytestmark = pytest.mark.integration


def member_path(tree, user="reader"):
    return f"/api/v1/spaces/{tree[2]}/members/{user}/access"


def inspected(tree, user="reader", actor="owner"):
    result = tree[0].get(member_path(tree, user), headers=tree[1](actor))
    assert result.status_code == 200, result.text
    body = result.json()
    return body, {(item["kind"], item["id"]): item for item in body["resources"]}


def patch(tree, kind, identifier, changes, *, scope="self", revision=None):
    if revision is None:
        revision = inspected(tree)[1][(kind, identifier)]["revision"]
    return {
        "kind": kind,
        "resource_id": identifier,
        "expected_revision": revision,
        "apply_to": scope,
        "patch": changes,
    }


def apply(tree, items, *, user="reader", actor="owner"):
    return tree[0].post(
        member_path(tree, user) + "/batch", headers=tree[1](actor), json={"items": items}
    )


def test_member_tree_has_target_direct_rules_and_caller_management_limits(tree):
    ids = tree[3]
    assert (
        folders.save(
            tree,
            "report",
            ids["report"],
            grants=[
                folders.grant("reader", ["view", "export"], scope="self"),
                folders.grant("delegate", ["view", "delete"], scope="self"),
            ],
        ).status_code
        == 200
    )
    _, resources = inspected(tree)
    report = resources[("report", ids["report"])]
    assert report["revision"] == 1
    assert report["can_manage"] is True
    assert report["grantable_actions_by_scope"]["self"] == RESOURCE_ACTIONS["report"]
    assert report["direct_grants"] == [folders.grant("reader", ["export", "view"], scope="self")]

    assert "export" not in report["permissions"]
    export = next(d for d in report["explanation"] if d["action"] == "export")
    assert export["reason_key"] == "operation_missing"
    _, own = inspected(tree, actor="reader")
    assert own[("report", ids["report"])]["can_manage"] is False
    assert own[("report", ids["report"])]["direct_grants"] == []
    assert own[("report", ids["report"])]["grantable_actions_by_scope"] == {}


def test_member_tree_hides_unreadable_parent_and_supports_manage_without_view(tree):
    ids = tree[3]
    folders.role(tree, "delegate", ["reports.manage"])
    assert (
        folders.save(
            tree,
            "folder",
            ids["root"],
            grants=[folders.grant("delegate", ["manage"], scope="descendants")],
        ).status_code
        == 200
    )
    _, resources = inspected(tree, user="delegate", actor="delegate")
    report = resources[("report", ids["report"])]
    assert report["permissions"] == ["manage"]
    assert report["can_manage"] is True
    assert report["parent_id"] is None and report["parent_kind"] is None
    assert ("folder", ids["child"]) not in resources
    assert ("folder", ids["root"]) not in resources
    assert all(
        not source["name"]
        for d in report["explanation"]
        for source in d["sources"]
        if source["kind"] == "inherited"
    )


def test_batch_changes_selected_direct_actions_and_keeps_other_people_groups_and_rights(tree):
    ids = tree[3]
    group = (
        tree[0]
        .post(
            f"/api/v1/spaces/{tree[2]}/groups",
            headers=tree[1](),
            json={"name": "测试组", "member_ids": ["reader"]},
        )
        .json()
    )
    before = [
        folders.grant("reader", ["view", "export"], scope="self"),
        folders.grant("reader", ["edit"], effect="deny", scope="self_and_descendants"),
        folders.grant("delegate", ["view", "delete"], scope="self"),
        folders.grant(group["id"], ["view"], scope="self", subject_type="group"),
    ]
    assert folders.save(tree, "report", ids["report"], grants=before).status_code == 200
    result = apply(
        tree,
        [
            patch(tree, "report", ids["report"], {"view": "remove", "edit": "allow"}),
            patch(tree, "model", ids["model"], {"view": "deny"}),
        ],
    )
    assert result.status_code == 200, result.text
    saved = folders.access(tree, "report", ids["report"])
    assert saved["inherit"] is False
    assert saved["revision"] == 2
    rules = {
        (r["subject_type"], r["subject_id"], r["effect"], r["apply_to"]): r["actions"]
        for r in saved["grants"]
    }
    assert rules[("user", "reader", "allow", "self")] == ["edit", "export"]
    assert ("user", "reader", "deny", "self_and_descendants") not in rules
    assert rules[("user", "delegate", "allow", "self")] == ["delete", "view"]
    assert rules[("group", group["id"], "allow", "self")] == ["view"]
    assert "view" in saved["allowed_actions"]
    assert "edit" not in saved["allowed_actions"]
    model = folders.access(tree, "model", ids["model"])
    assert "view" not in model["allowed_actions"]
    assert result.json()["user_id"] == "reader"


@pytest.mark.parametrize("scope", ["self", "self_and_descendants", "descendants"])
def test_folder_batch_changes_only_selected_scope(tree, scope):
    ids = tree[3]
    before = [
        folders.grant("reader", ["view"], scope=s)
        for s in ["self", "self_and_descendants", "descendants"]
    ]
    assert folders.save(tree, "folder", ids["root"], grants=before).status_code == 200
    result = apply(tree, [patch(tree, "folder", ids["root"], {"view": "deny"}, scope=scope)])
    assert result.status_code == 200, result.text
    after = folders.access(tree, "folder", ids["root"])["grants"]
    assert folders.grant("reader", ["view"], effect="deny", scope=scope) in after
    for other in {"self", "self_and_descendants", "descendants"} - {scope}:
        assert folders.grant("reader", ["view"], scope=other) in after
    assert folders.grant("reader", ["view"], scope=scope) not in after


def test_file_batch_keeps_existing_legacy_allow_and_removes_opposite_scope_denial(tree):
    ids = tree[3]
    before = [
        folders.grant("reader", ["view", "export"], scope="self_and_descendants"),
        folders.grant("reader", ["view"], effect="deny", scope="self"),
    ]
    assert folders.save(tree, "report", ids["report"], grants=before).status_code == 200
    result = apply(tree, [patch(tree, "report", ids["report"], {"view": "allow"})])
    assert result.status_code == 200, result.text
    after = folders.access(tree, "report", ids["report"])["grants"]
    assert after == [folders.grant("reader", ["export", "view"], scope="self_and_descendants")]


def test_batch_stale_later_item_keeps_every_earlier_resource_unchanged(tree):
    ids = tree[3]
    before = inspected(tree)[1]
    result = apply(
        tree,
        [
            patch(tree, "report", ids["report"], {"view": "deny"}),
            patch(tree, "model", ids["model"], {"view": "deny"}, revision=99),
        ],
    )
    assert result.status_code == 409, result.text
    after = inspected(tree)[1]
    for kind, key in [("report", "report"), ("model", "model")]:
        assert after[(kind, ids[key])]["revision"] == before[(kind, ids[key])]["revision"]
        assert after[(kind, ids[key])]["direct_grants"] == before[(kind, ids[key])]["direct_grants"]


def test_batch_does_not_let_members_management_borrow_resource_management(tree):
    ids = tree[3]
    folders.role(tree, "delegate", ["members.manage", "reports.view"])
    _, resources = inspected(tree, actor="delegate")
    assert resources[("report", ids["report"])]["can_manage"] is False
    result = apply(tree, [patch(tree, "report", ids["report"], {"view": "deny"})], actor="delegate")
    assert result.status_code == 403, result.text[:500]
    assert inspected(tree)[1][("report", ids["report"])]["revision"] == 0


def test_personal_owner_member_tree_batch_is_read_only(tree):
    report = str(uuid4())
    with tree[4]() as session:
        session.info["tenant_id"] = tree[5]
        sid = session.scalar(
            select(Space.id).where(
                Space.tenant_id == tree[5], Space.owner_id == "owner", Space.kind == "personal"
            )
        )
        assert sid is not None
        session.add(
            LibraryEntry(
                id=report,
                space_id=sid,
                kind="graphic",
                name="个人文件",
                created_by="owner",
                updated_by="owner",
            )
        )
    result = tree[0].post(
        f"/api/v1/spaces/{sid}/members/owner/access/batch",
        headers=tree[1](),
        json={"items": [{"kind": "report", "resource_id": report, "patch": {"view": "deny"}}]},
    )
    assert result.status_code == 403, result.text[:500]
    with tree[4]() as session:
        session.info["tenant_id"] = tree[5]
        assert session.get(ResourcePolicy, (sid, "report", report)) is None


def test_batch_requires_member_inspection_permission_for_another_user(tree):
    ids = tree[3]
    folders.role(tree, "delegate", ["reports.manage"])
    assert (
        folders.save(
            tree,
            "report",
            ids["report"],
            grants=[folders.grant("delegate", ["manage"], scope="self")],
        ).status_code
        == 200
    )
    result = apply(tree, [patch(tree, "report", ids["report"], {"view": "deny"})], actor="delegate")
    assert result.status_code == 403, result.text


def test_member_tree_batch_does_not_edit_the_space_owner_acl(tree):
    ids = tree[3]
    result = apply(
        tree,
        [patch(tree, "report", ids["report"], {"view": "deny"})],
        user="owner",
    )
    assert result.status_code == 403, result.text
    assert inspected(tree)[1][("report", ids["report"])]["revision"] == 0


def test_batch_protected_rule_rejection_preserves_all_other_items(tree):
    ids = tree[3]
    folders.role(
        tree,
        "delegate",
        ["members.manage", "reports.manage", "reports.view", "models.manage", "models.view"],
    )
    assert (
        folders.save(
            tree,
            "report",
            ids["report"],
            grants=[
                folders.grant("delegate", ["manage", "view"], scope="self"),
                folders.grant("reader", ["view", "export"], scope="self"),
            ],
        ).status_code
        == 200
    )
    assert (
        folders.save(
            tree,
            "model",
            ids["model"],
            grants=[folders.grant("delegate", ["manage", "view"], scope="self")],
        ).status_code
        == 200
    )
    before = inspected(tree)[1]
    result = apply(
        tree,
        [
            patch(tree, "model", ids["model"], {"view": "allow"}),
            patch(tree, "report", ids["report"], {"view": "remove"}),
        ],
        actor="delegate",
    )
    assert result.status_code == 403, result.text
    after = inspected(tree)[1]
    assert after[("model", ids["model"])]["revision"] == before[("model", ids["model"])]["revision"]
    assert (
        after[("report", ids["report"])]["direct_grants"]
        == before[("report", ids["report"])]["direct_grants"]
    )


def test_batch_folder_descendant_ceiling_cannot_be_borrowed_from_self_scope(tree):
    ids = tree[3]
    folders.role(tree, "delegate", ["members.manage", "folders.view", "folders.manage"])
    assert (
        folders.save(
            tree,
            "folder",
            ids["root"],
            grants=[folders.grant("delegate", ["manage", "view"], scope="self")],
        ).status_code
        == 200
    )
    result = apply(
        tree,
        [patch(tree, "folder", ids["root"], {"view": "allow"}, scope="descendants")],
        actor="delegate",
    )
    assert result.status_code == 403, result.text


def test_batch_preflights_all_management_before_self_folder_denial(tree):
    ids = tree[3]
    folders.role(tree, "delegate", ["access.manage"])
    assert (
        folders.save(
            tree,
            "folder",
            ids["root"],
            grants=[folders.grant("delegate", ["view", "manage"], scope="self_and_descendants")],
        ).status_code
        == 200
    )
    own = inspected(tree, user="delegate", actor="delegate")[1]
    result = apply(
        tree,
        [
            patch(
                tree,
                "folder",
                ids["root"],
                {"manage": "deny"},
                scope="self_and_descendants",
                revision=own[("folder", ids["root"])]["revision"],
            ),
            patch(
                tree,
                "report",
                ids["report"],
                {"manage": "deny"},
                revision=own[("report", ids["report"])]["revision"],
            ),
        ],
        user="delegate",
        actor="delegate",
    )
    assert result.status_code == 200, result.text
    resources = {(r["kind"], r["id"]): r for r in result.json()["resources"]}
    assert resources[("report", ids["report"])]["can_manage"] is False
    assert folders.access(tree, "report", ids["report"], user="delegate")["revision"] == 1


@pytest.mark.parametrize(
    "bad_item",
    [
        {
            "kind": "folder",
            "resource_id": "missing",
            "expected_revision": 0,
            "apply_to": "self",
            "patch": {"view": "deny"},
        },
        {
            "kind": "model",
            "resource_id": "replace",
            "expected_revision": 0,
            "apply_to": "descendants",
            "patch": {"view": "allow"},
        },
        {
            "kind": "folder",
            "resource_id": "replace",
            "expected_revision": 0,
            "apply_to": "self",
            "patch": {"export": "allow"},
        },
    ],
)
def test_invalid_later_batch_resource_does_not_save_earlier_item(tree, bad_item):
    ids = tree[3]
    item = dict(bad_item)
    if item["resource_id"] == "replace":
        item["resource_id"] = ids["model"] if item["kind"] == "model" else ids["root"]
    result = apply(tree, [patch(tree, "report", ids["report"], {"view": "deny"}), item])
    assert result.status_code in {400, 404, 422}, result.text
    assert inspected(tree)[1][("report", ids["report"])]["revision"] == 0


def test_batch_rejects_foreign_and_shared_resources_without_changing_local_item(tree):
    ids = tree[3]
    foreign_sid, foreign_report = str(uuid4()), str(uuid4())
    with tree[4]() as session:
        session.info["tenant_id"] = tree[5]
        session.add(
            Space(id=foreign_sid, tenant_id=tree[5], owner_id="owner", name="来源", kind="team")
        )
        session.flush()
        session.add(
            LibraryEntry(
                id=foreign_report,
                space_id=foreign_sid,
                kind="graphic",
                name="来源发布报表",
                created_by="owner",
                updated_by="owner",
                published_version=1,
            )
        )
        session.flush()
        session.add(
            ReportShareGrant(
                file_id=foreign_report,
                target_space_id=tree[2],
                allow_copy=True,
                created_by="owner",
            )
        )
    result = apply(
        tree,
        [
            patch(tree, "report", ids["report"], {"view": "deny"}),
            patch(tree, "report", foreign_report, {"view": "deny"}, revision=0),
        ],
    )
    assert result.status_code == 404, result.text
    assert inspected(tree)[1][("report", ids["report"])]["revision"] == 0
    with tree[4]() as session:
        session.info["tenant_id"] = tree[5]
        session.delete(session.get(Space, foreign_sid))


def test_archived_space_batch_is_rejected_and_is_not_saved(tree):
    ids = tree[3]
    items = [patch(tree, "report", ids["report"], {"view": "deny"})]
    with tree[4]() as session:
        session.info["tenant_id"] = tree[5]
        session.get(Space, tree[2]).archived = True
    result = apply(tree, items)
    assert result.status_code == 409, result.text
    with tree[4]() as session:
        session.info["tenant_id"] = tree[5]
        assert session.get(ResourcePolicy, (tree[2], "report", ids["report"])) is None


def test_personal_member_tree_and_batch_support_explicit_collaborator(tree):
    report = str(uuid4())
    with tree[4]() as session:
        session.info["tenant_id"] = tree[5]
        sid = session.scalar(
            select(Space.id).where(
                Space.tenant_id == tree[5], Space.owner_id == "owner", Space.kind == "personal"
            )
        )
        assert sid is not None
        session.add(SpaceMember(space_id=sid, user_id="reader", actions=[]))
        session.add(
            LibraryEntry(
                id=report,
                space_id=sid,
                kind="graphic",
                name="个人文件",
                created_by="owner",
                updated_by="owner",
            )
        )
    endpoint = f"/api/v1/spaces/{sid}/members/reader/access"
    inspected_response = tree[0].get(endpoint, headers=tree[1]())
    assert inspected_response.status_code == 200, inspected_response.text
    assert inspected_response.json()["user_id"] == "reader"
    result = tree[0].post(
        endpoint + "/batch",
        headers=tree[1](),
        json={
            "items": [
                {
                    "kind": "report",
                    "resource_id": report,
                    "expected_revision": 0,
                    "apply_to": "self",
                    "patch": {"view": "allow"},
                }
            ]
        },
    )
    assert result.status_code == 200, result.text[:500]
    with tree[4]() as session:
        session.info["tenant_id"] = tree[5]
        assert session.get(ResourcePolicy, (sid, "report", report)).revision == 1
        session.delete(session.get(Space, sid))


@pytest.mark.parametrize(
    "items",
    [
        [],
        [{"kind": "report", "resource_id": "same", "patch": {"view": "keep"}}],
        [{"kind": "report", "resource_id": "same", "patch": {"view": "deny"}}] * 2,
        [{"kind": "report", "resource_id": str(i), "patch": {"view": "deny"}} for i in range(101)],
    ],
)
def test_batch_contract_rejects_empty_duplicate_noop_and_oversized_lists(tree, items):
    result = apply(tree, items)
    assert result.status_code == 422, result.text


def test_simultaneous_batch_updates_have_one_conflict_without_lost_revision(tree):
    ids = tree[3]
    body = [patch(tree, "report", ids["report"], {"view": "deny"})]
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: apply(tree, body), range(2)))
    assert sorted(r.status_code for r in responses) == [200, 409]
    assert inspected(tree)[1][("report", ids["report"])]["revision"] == 1
