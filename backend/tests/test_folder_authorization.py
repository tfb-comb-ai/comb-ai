from uuid import uuid4

import pytest
from sqlalchemy import delete

from db.models import DatasetCollection, SemanticModel, TableAsset
from db.report_models import LibraryEntry
from tests import test_space_authorization as base

authorization_api = base.authorization_api
pytestmark = pytest.mark.integration


@pytest.fixture
def tree(authorization_api):
    client, auth, sid, mid, sessions, tenant = authorization_api
    root, child, report, table, collection = [str(uuid4()) for _ in range(5)]
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(
            LibraryEntry(
                id=root,
                space_id=sid,
                kind="folder",
                name="root",
                created_by="owner",
                updated_by="owner",
            )
        )
        session.flush()
        session.add(
            LibraryEntry(
                id=child,
                space_id=sid,
                parent_id=root,
                kind="folder",
                name="child",
                created_by="owner",
                updated_by="owner",
            )
        )
        session.flush()
        session.add(
            LibraryEntry(
                id=report,
                space_id=sid,
                parent_id=child,
                kind="graphic",
                name="report",
                created_by="owner",
                updated_by="owner",
            )
        )
        model = session.get(SemanticModel, mid)
        model.draft = {**model.draft, "folder_id": child}
        session.add(
            TableAsset(
                id=table,
                tenant_id=tenant,
                space_id=sid,
                folder_id=child,
                name="table",
                table_name="table",
                primary_key=["id"],
                columns=[{"column": "id", "type": "integer", "nullable": False}],
            )
        )
        session.add(
            DatasetCollection(
                id=collection,
                tenant_id=tenant,
                space_id=sid,
                draft={"name": "dataset", "folder_id": child},
            )
        )
    yield (
        client,
        auth,
        sid,
        {
            "root": root,
            "child": child,
            "report": report,
            "table": table,
            "collection": collection,
            "model": mid,
        },
        sessions,
        tenant,
    )
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.execute(delete(TableAsset).where(TableAsset.id == table))
        session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection))


def grant(user, actions, *, effect="allow", scope="self_and_descendants", subject_type="user"):
    return {
        "subject_type": subject_type,
        "subject_id": user,
        "actions": actions,
        "effect": effect,
        "apply_to": scope,
    }


def url(tree, kind, identifier):
    return f"/api/v1/spaces/{tree[2]}/resources/{kind}/{identifier}/access"


def save(tree, kind, identifier, *, grants, inherit=False, actor="owner"):
    client, auth = tree[:2]
    current = client.get(url(tree, kind, identifier), headers=auth()).json()
    return client.put(
        url(tree, kind, identifier),
        headers=auth(actor),
        json={"expected_revision": current["revision"], "inherit": inherit, "grants": grants},
    )


def access(tree, kind, identifier, user="reader"):
    client, auth = tree[:2]
    response = client.get(url(tree, kind, identifier), headers=auth(), params={"user_id": user})
    assert response.status_code == 200, response.text
    return response.json()


def role(tree, user, actions):
    client, auth, sid = tree[:3]
    result = client.post(
        f"/api/v1/spaces/{sid}/roles", headers=auth(), json={"name": user, "actions": actions}
    )
    assert result.status_code == 201, result.text
    result = client.put(
        f"/api/v1/spaces/{sid}/members/{user}",
        headers=auth(),
        json={"actions": [], "role_ids": [result.json()["id"]]},
    )
    assert result.status_code == 200, result.text


@pytest.mark.parametrize("scope", ["self", "self_and_descendants", "descendants"])
def test_folder_rules_apply_to_exact_selected_scope(tree, scope):
    ids = tree[3]
    role(
        tree,
        "reader",
        ["folders.manage", "models.edit", "reports.edit", "tables.edit", "datasets.edit"],
    )
    result = save(
        tree, "folder", ids["root"], grants=[grant("reader", ["view", "edit"], scope=scope)]
    )
    assert result.status_code == 200, result.text
    assert ("edit" in access(tree, "folder", ids["root"])["allowed_actions"]) == (
        scope != "descendants"
    )
    for kind, key in [
        ("folder", "child"),
        ("model", "model"),
        ("report", "report"),
        ("table", "table"),
        ("collection", "collection"),
    ]:
        assert ("edit" in access(tree, kind, ids[key])["allowed_actions"]) == (scope != "self")


def test_folder_descendant_typed_actions_preserve_operation_gates(tree):
    ids = tree[3]
    role(tree, "reader", ["reports.publish", "datasets.publish"])
    result = save(
        tree,
        "folder",
        ids["root"],
        grants=[grant("reader", ["use", "publish"], scope="descendants")],
    )
    assert result.status_code == 200, result.text
    assert "use" in access(tree, "model", ids["model"])["allowed_actions"]
    assert "publish" in access(tree, "report", ids["report"])["allowed_actions"]
    decision = next(
        d
        for d in access(tree, "collection", ids["collection"])["explanation"]
        if d["action"] == "publish"
    )

    assert decision["resource_allowed"] and decision["operation_allowed"]
    assert decision["platform_allowed"] and decision["allowed"]
    assert not access(tree, "folder", ids["root"])["allowed_actions"]
    assert (
        save(
            tree, "folder", ids["root"], grants=[grant("reader", ["use"], scope="self")]
        ).status_code
        == 400
    )
    assert (
        save(
            tree, "model", ids["model"], grants=[grant("reader", ["use"], scope="descendants")]
        ).status_code
        == 400
    )


def test_deny_beats_user_and_group_allow_and_owner_only_recovers_manage(tree):
    client, auth, sid, ids = tree[:4]
    role(tree, "reader", ["models.edit"])
    group = client.post(
        f"/api/v1/spaces/{sid}/groups",
        headers=auth(),
        json={"name": "blocked", "member_ids": ["reader"]},
    ).json()
    rules = [
        grant("reader", ["view", "use", "edit"]),
        grant(group["id"], ["edit"], effect="deny", subject_type="group"),
    ]
    assert save(tree, "folder", ids["root"], grants=rules).status_code == 200
    assert (
        save(
            tree,
            "model",
            ids["model"],
            inherit=True,
            grants=[grant("reader", ["edit"], scope="self")],
        ).status_code
        == 200
    )
    detail = access(tree, "model", ids["model"])
    decision = next(d for d in detail["explanation"] if d["action"] == "edit")
    assert not decision["allowed"] and not decision["resource_allowed"]
    assert decision["reason_key"] == "explicit_deny"
    assert any(s["effect"] == "deny" and s["id"] == ids["root"] for s in decision["sources"])
    assert "use" in detail["allowed_actions"]
    assert (
        save(
            tree, "model", ids["model"], grants=[grant("owner", ["edit", "manage"], effect="deny")]
        ).status_code
        == 200
    )
    owner = access(tree, "model", ids["model"], "owner")
    assert owner["allowed_actions"] == ["manage"]


def test_self_deny_does_not_flow_down_and_inherit_cutoff_preserves_local_rules(tree):
    ids = tree[3]
    role(tree, "reader", ["folders.manage", "models.edit"])
    rules = [
        grant("reader", ["view", "edit"]),
        grant("reader", ["edit"], effect="deny", scope="self"),
    ]
    assert save(tree, "folder", ids["root"], grants=rules).status_code == 200
    assert "edit" not in access(tree, "folder", ids["root"])["allowed_actions"]
    assert "edit" in access(tree, "model", ids["model"])["allowed_actions"]
    rules[1]["apply_to"] = "self_and_descendants"
    assert save(tree, "folder", ids["root"], grants=rules).status_code == 200
    assert "edit" not in access(tree, "model", ids["model"])["allowed_actions"]
    assert (
        save(tree, "folder", ids["child"], grants=[grant("reader", ["view", "edit"])]).status_code
        == 200
    )
    detail = access(tree, "model", ids["model"])
    assert "edit" in detail["allowed_actions"]
    assert {g["source_id"] for g in detail["inherited_grants"]} == {ids["child"]}


def test_inherited_acl_keeps_real_source_and_is_private_to_actual_manager(tree):
    client, auth, _, ids = tree[:4]
    assert (
        save(
            tree,
            "folder",
            ids["root"],
            grants=[grant("reader", ["view", "use"], scope="descendants")],
        ).status_code
        == 200
    )
    detail = access(tree, "model", ids["model"])
    inherited = detail["inherited_grants"]
    assert len(inherited) == 1 and inherited[0]["source_id"] == ids["root"]
    assert inherited[0]["source_name"] == "root" and inherited[0]["subject_id"] == "reader"
    sources = next(d for d in detail["explanation"] if d["action"] == "use")["sources"]
    assert any(s["kind"] == "inherited" and s["id"] == ids["root"] for s in sources)
    reader = client.get(url(tree, "model", ids["model"]), headers=auth("reader"))
    assert reader.status_code == 200, reader.text
    assert reader.json()["grants"] == [] and reader.json()["inherited_grants"] == []
    assert reader.json()["grantable_actions"] == []
    assert all(
        s["name"] == ""
        for d in reader.json()["explanation"]
        for s in d["sources"]
        if s["kind"] == "inherited" and s["id"] == ids["root"]
    )
    assert (
        client.get(
            url(tree, "model", ids["model"]), headers=auth("reader"), params={"user_id": "owner"}
        ).status_code
        == 403
    )


def test_delegate_self_permission_cannot_be_expanded_to_descendants(tree):
    client, auth, _, ids = tree[:4]
    role(
        tree,
        "delegate",
        [
            "access.manage",
            "folders.manage",
            "models.edit",
            "tables.edit",
            "datasets.edit",
            "reports.edit",
        ],
    )
    retained = grant("delegate", ["edit", "manage", "view"], scope="self")
    assert save(tree, "folder", ids["root"], grants=[retained]).status_code == 200
    own = client.get(url(tree, "folder", ids["root"]), headers=auth("delegate")).json()
    assert "edit" in own["grantable_actions_by_scope"]["self"]
    assert "edit" not in own["grantable_actions_by_scope"]["self_and_descendants"]
    assert (
        save(
            tree,
            "folder",
            ids["root"],
            actor="delegate",
            grants=[retained, grant("reader", ["edit"], scope="self")],
        ).status_code
        == 200
    )
    assert (
        save(
            tree,
            "folder",
            ids["root"],
            actor="delegate",
            grants=[retained, grant("reader", ["edit"])],
        ).status_code
        == 403
    )
    assert (
        save(
            tree, "folder", ids["root"], actor="delegate", inherit=True, grants=[retained]
        ).status_code
        == 403
    )


def test_delegate_cannot_change_denied_descendant_but_may_keep_unmodified_rules(tree):
    client, auth, _, ids = tree[:4]
    role(
        tree,
        "delegate",
        [
            "access.manage",
            "folders.manage",
            "models.edit",
            "tables.edit",
            "datasets.edit",
            "reports.edit",
        ],
    )
    retained = grant("delegate", ["view", "edit", "manage"])
    assert save(tree, "folder", ids["root"], grants=[retained]).status_code == 200
    assert (
        save(
            tree,
            "model",
            ids["model"],
            inherit=True,
            grants=[grant("delegate", ["edit"], effect="deny", scope="self")],
        ).status_code
        == 200
    )
    own = client.get(url(tree, "folder", ids["root"]), headers=auth("delegate")).json()
    assert "edit" not in own["grantable_actions_by_scope"]["descendants"]
    assert (
        save(
            tree,
            "folder",
            ids["root"],
            actor="delegate",
            grants=[retained, grant("reader", ["edit"])],
        ).status_code
        == 403
    )
    assert (
        save(
            tree,
            "folder",
            ids["root"],
            actor="delegate",
            grants=[retained, grant("reader", ["view"])],
        ).status_code
        == 200
    )


@pytest.mark.parametrize("invalid", ["cycle", "missing", "foreign"])
def test_invalid_parent_chain_denies_local_allow_but_owner_can_manage(tree, invalid):
    client, auth, sid, ids, sessions, tenant = tree
    assert (
        save(
            tree, "model", ids["model"], inherit=True, grants=[grant("reader", ["view"])]
        ).status_code
        == 200
    )
    with sessions() as session:
        session.info["tenant_id"] = tenant
        model = session.get(SemanticModel, ids["model"])
        if invalid == "cycle":
            session.get(LibraryEntry, ids["root"]).parent_id = ids["child"]
        else:
            model.draft = {**model.draft, "folder_id": str(uuid4())}
            if invalid == "foreign":
                from db.space_models import Space

                other = Space(
                    id=str(uuid4()), tenant_id=tenant, name="other", kind="team", owner_id="owner"
                )
                session.add(other)
                session.flush()
                session.add(
                    LibraryEntry(
                        id=model.draft["folder_id"],
                        space_id=other.id,
                        kind="folder",
                        name="secret",
                        created_by="owner",
                        updated_by="owner",
                    )
                )
    assert not access(tree, "model", ids["model"])["allowed_actions"]
    assert access(tree, "model", ids["model"], "owner")["allowed_actions"] == ["manage"]


def test_leaf_manager_and_member_inspection_mask_source_names_by_actual_caller(tree):
    client, auth, sid, ids = tree[:4]
    role(tree, "reader", ["access.manage"])
    rules = [grant("reader", ["view", "use", "manage"], scope="descendants")]
    assert save(tree, "folder", ids["root"], grants=rules).status_code == 200
    own = client.get(url(tree, "model", ids["model"]), headers=auth("reader"))
    assert own.status_code == 200, own.text
    assert own.json()["inherited_grants"][0]["source_id"] == ids["root"]
    assert own.json()["inherited_grants"][0]["source_name"] == ""
    assert all(
        s["name"] == ""
        for d in own.json()["explanation"]
        for s in d["sources"]
        if s["kind"] == "inherited" and s["id"] == ids["root"]
    )
    inspected = client.get(f"/api/v1/spaces/{sid}/members/reader/access", headers=auth("reader"))
    assert inspected.status_code == 200, inspected.text
    model = next(r for r in inspected.json()["resources"] if r["id"] == ids["model"])
    assert all(
        s["name"] == ""
        for d in model["explanation"]
        for s in d["sources"]
        if s["kind"] == "inherited" and s["id"] == ids["root"]
    )
    manager = client.get(f"/api/v1/spaces/{sid}/members/reader/access", headers=auth()).json()
    model = next(r for r in manager["resources"] if r["id"] == ids["model"])
    assert any(
        s["name"] == "root"
        for d in model["explanation"]
        for s in d["sources"]
        if s["id"] == ids["root"]
    )


def test_moves_and_new_children_follow_current_chain_without_copying_acl(tree):
    _, _, sid, ids, sessions, tenant = tree
    assert (
        save(
            tree,
            "folder",
            ids["root"],
            grants=[grant("reader", ["view", "use"], scope="descendants")],
        ).status_code
        == 200
    )
    assert (
        save(
            tree,
            "model",
            ids["model"],
            inherit=True,
            grants=[grant("reader", ["edit"], effect="deny")],
        ).status_code
        == 200
    )
    other, new_model = str(uuid4()), "new_" + uuid4().hex[:12]
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(
            LibraryEntry(
                id=other,
                space_id=sid,
                kind="folder",
                name="private",
                created_by="owner",
                updated_by="owner",
            )
        )
        session.add(
            SemanticModel(
                id=new_model,
                tenant_id=tenant,
                space_id=sid,
                revision=1,
                draft={"name": "new", "folder_id": ids["child"]},
            )
        )
    assert "use" in access(tree, "model", new_model)["allowed_actions"]
    assert access(tree, "model", new_model)["grants"] == []
    assert save(tree, "folder", other, grants=[]).status_code == 200
    with sessions() as session:
        session.info["tenant_id"] = tenant
        model = session.get(SemanticModel, ids["model"])
        model.draft = {**model.draft, "folder_id": other}
    assert "use" not in access(tree, "model", ids["model"])["allowed_actions"]
    with sessions() as session:
        session.info["tenant_id"] = tenant
        model = session.get(SemanticModel, ids["model"])
        model.draft = {**model.draft, "folder_id": ids["child"]}
    detail = access(tree, "model", ids["model"])
    assert "use" in detail["allowed_actions"] and detail["grants"][0]["effect"] == "deny"


def test_real_asset_classification_is_not_an_authorization_folder(tree):
    from db.asset_models import AssetDirectory

    _, _, _, ids, sessions, tenant = tree
    classification = "classification_" + uuid4().hex[:12]
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(
            AssetDirectory(
                tenant_id=tenant, kind="folder", id=classification, spec={"name": "physical"}
            )
        )
        model = session.get(SemanticModel, ids["model"])
        model.draft = {**model.draft, "folder_id": classification}
    try:
        assert "use" in access(tree, "model", ids["model"])["allowed_actions"]
    finally:
        with sessions() as session:
            session.info["tenant_id"] = tenant
            session.delete(session.get(AssetDirectory, (tenant, "folder", classification)))


def test_user_deny_does_not_impersonate_or_disable_controlled_refresh(tree):
    from contracts.errors import ForbiddenError
    from modules.governance.authorization import require_resource
    from modules.governance.cube_context import authorize_internal_model
    from modules.governance.tokens import Principal

    _, _, _, ids, sessions, tenant = tree
    rules = [grant("reader", ["view", "use"], effect="deny")]
    assert save(tree, "folder", ids["root"], grants=rules, inherit=True).status_code == 200
    with sessions() as session:
        session.info["tenant_id"] = tenant
        reader = Principal(actor_type="user", actor_id="reader", role="viewer", tenant_id=tenant)
        other = Principal(actor_type="user", actor_id="delegate", role="viewer", tenant_id=tenant)
        with pytest.raises(ForbiddenError):
            require_resource(session, reader, "model", ids["model"], "use")
        require_resource(session, other, "model", ids["model"], "use")
        authorize_internal_model(
            session, tenant=tenant, actor="cube-refresh", actor_type="user", model_id=ids["model"]
        )
    assert (
        save(tree, "folder", ids["root"], grants=[grant("reader", ["view", "use"])]).status_code
        == 200
    )
    with sessions() as session:
        session.info["tenant_id"] = tenant
        require_resource(session, reader, "model", ids["model"], "use")
        with pytest.raises(ForbiddenError):
            authorize_internal_model(
                session,
                tenant=tenant,
                actor="cube-refresh",
                actor_type="user",
                model_id=ids["model"],
            )


def test_queued_actor_rechecks_folder_deny_before_consumption(tree, monkeypatch, tmp_path):
    from types import SimpleNamespace

    from sqlalchemy.orm import sessionmaker

    from db.models import LandingJob
    from modules.data_platform import landing
    from modules.governance.execution import bind_credential_use
    from modules.governance.tokens import Principal

    _, _, _, ids, sessions, tenant = tree
    with sessions() as session:
        session.info["tenant_id"] = tenant
        bind_credential_use(
            session, Principal(actor_type="user", actor_id="owner", role="admin", tenant_id=tenant)
        )
        jobs = [
            landing.enqueue(
                session,
                dataset_id=ids["table"],
                source="push",
                mode="full",
                actor_id="owner",
                request={"rows": [{"n": n}]},
            )
            for n in range(2)
        ]
        factory = sessionmaker(
            bind=session.get_bind(),
            expire_on_commit=False,
            info={"authorize_landing_job": session.info["authorize_landing_job"]},
        )
    writes = []

    def write(**kwargs):
        writes.append(kwargs["spec"].id)
        return SimpleNamespace(status="success", version_id="v1", rows_written=1, error=None)

    monkeypatch.setattr(landing, "land_rows", write)
    try:
        landing.execute(jobs[0].id, factory, tmp_path)
        assert (
            save(
                tree,
                "folder",
                ids["root"],
                inherit=True,
                grants=[grant("owner", ["edit"], effect="deny")],
            ).status_code
            == 200
        )
        landing.execute(jobs[1].id, factory, tmp_path)
        with sessions() as session:
            assert session.get(LandingJob, jobs[0].id).status == "success"
            assert session.get(LandingJob, jobs[1].id).status == "failed"
        assert writes == [ids["table"]]
    finally:
        with sessions() as session:
            session.execute(delete(LandingJob).where(LandingJob.id.in_([job.id for job in jobs])))


@pytest.mark.parametrize("operation", ["update", "delete"])
def test_group_changes_cannot_bypass_scoped_deny_modification_ceiling(tree, operation):
    client, auth, sid, ids = tree[:4]
    role(tree, "delegate", ["access.manage", "groups.manage"])
    role(tree, "reader", ["models.edit"])
    group = client.post(
        f"/api/v1/spaces/{sid}/groups",
        headers=auth(),
        json={"name": "restricted", "member_ids": ["reader"]},
    ).json()
    rules = [
        grant("delegate", ["manage"], scope="self"),
        grant("reader", ["edit"]),
        grant(group["id"], ["edit"], effect="deny", scope="descendants", subject_type="group"),
    ]
    assert save(tree, "folder", ids["root"], grants=rules).status_code == 200
    target = f"/api/v1/spaces/{sid}/groups/{group['id']}"
    if operation == "delete":
        response = client.delete(target, headers=auth("delegate"))
    else:
        response = client.put(
            target,
            headers=auth("delegate"),
            json={"name": "restricted", "member_ids": [], "expected_revision": group["revision"]},
        )
    assert response.status_code == 403, response.text
    assert "edit" not in access(tree, "model", ids["model"])["allowed_actions"]


def test_local_folder_manager_gets_minimal_grant_subjects_without_member_management(tree):
    client, auth, sid, ids = tree[:4]
    role(tree, "delegate", ["folders.manage"])
    group = client.post(
        f"/api/v1/spaces/{sid}/groups",
        headers=auth(),
        json={"name": "choices", "member_ids": ["reader"]},
    ).json()
    assert (
        save(
            tree,
            "folder",
            ids["root"],
            grants=[grant("delegate", ["manage"], scope="self"), grant("reader", ["view"])],
        ).status_code
        == 200
    )
    response = client.get(url(tree, "folder", ids["root"]), headers=auth("delegate"))
    assert response.status_code == 200, response.text
    subjects = response.json()["grant_subjects"]
    assert {s["subject_id"] for s in subjects if s["subject_type"] == "user"} == {
        "owner",
        "reader",
        "delegate",
    }
    assert next(s for s in subjects if s["subject_type"] == "group") == {
        "subject_type": "group",
        "subject_id": group["id"],
        "name": "choices",
    }
    assert all(set(s) == {"subject_type", "subject_id", "name"} for s in subjects)
    assert client.get(f"/api/v1/spaces/{sid}/members", headers=auth("delegate")).status_code == 403
    assert (
        client.put(
            f"/api/v1/spaces/{sid}/members/reader", headers=auth("delegate"), json={"actions": []}
        ).status_code
        == 403
    )
    reader = client.get(url(tree, "model", ids["model"]), headers=auth("reader"))
    assert reader.status_code == 200 and reader.json()["grant_subjects"] == []


def test_empty_folder_does_not_grant_delegate_future_unowned_kind_operations(tree):
    client, auth, _, ids, sessions, tenant = tree
    role(tree, "delegate", ["access.manage", "folders.manage"])
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.get(LibraryEntry, ids["report"]).parent_id = None
        session.get(TableAsset, ids["table"]).folder_id = None
        for kind, identifier in [
            (SemanticModel, ids["model"]),
            (DatasetCollection, ids["collection"]),
        ]:
            row = session.get(kind, identifier)
            row.draft = {**row.draft, "folder_id": None}
    retained = grant("delegate", ["manage", "edit", "view"])
    assert save(tree, "folder", ids["root"], grants=[retained]).status_code == 200
    own = client.get(url(tree, "folder", ids["root"]), headers=auth("delegate")).json()
    assert "edit" in own["grantable_actions_by_scope"]["self"]
    assert "edit" not in own["grantable_actions_by_scope"]["descendants"]
    assert (
        save(
            tree,
            "folder",
            ids["root"],
            grants=[retained, grant("reader", ["edit"])],
            actor="delegate",
        ).status_code
        == 403
    )


def test_legacy_folder_grants_keep_allow_and_descendant_defaults(tree):
    client, auth, _, ids = tree[:4]
    role(tree, "reader", ["models.edit"])
    response = client.put(
        url(tree, "folder", ids["root"]),
        headers=auth(),
        json={
            "inherit": False,
            "grants": [{"subject_type": "user", "subject_id": "reader", "actions": ["edit"]}],
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["grants"][0]["effect"] == "allow"
    assert response.json()["grants"][0]["apply_to"] == "self_and_descendants"
    assert "edit" in access(tree, "model", ids["model"])["allowed_actions"]
    assert (
        save(tree, "folder", ids["root"], grants=[grant("reader", ["reveal"])]).status_code == 400
    )
