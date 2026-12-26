from importlib import import_module
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError

from contracts.errors import ForbiddenError, NotFoundError
from contracts.report_library import LibraryCreate, ReportDerive, ReportShare
from core.settings import get_settings
from db.report_models import LibraryEntry, ReportShareGrant
from db.space_models import SpaceMember, SpacePerson
from modules.governance import authorization
from modules.governance import report_library as lib
from modules.governance import report_sharing as sharing
from modules.governance.spaces import list_spaces
from modules.governance.tokens import Principal
from tests import test_report_library as base

library = base.library


@pytest.mark.parametrize(
    "recipient,actor,expected",
    [
        (None, "owner", True),
        (None, "friend", True),
        ("owner", "owner", True),
        ("owner", "friend", False),
    ],
)
def test_report_audience_is_explicit(recipient, actor, expected):
    from modules.governance.report_audience import audience_matches

    assert audience_matches(recipient, actor) is expected


def test_private_broken_alias_is_only_visible_to_personal_owner():
    from modules.governance.report_audience import alias_audience_matches

    assert alias_audience_matches("source", {}, "owner", "personal", "owner")
    assert not alias_audience_matches("source", {}, "friend", "personal", "owner")

    assert alias_audience_matches("source", {"source": None}, "friend", "personal", "owner")
    assert not alias_audience_matches("source", {"source": "owner"}, "friend", "personal", "owner")
    assert alias_audience_matches("source", {}, "friend", "team", "owner")


@pytest.fixture
def audience(library):
    factory, owner, sid, doc, client, auth = library
    recipient = Principal(
        actor_type="user", actor_id="recipient", role="viewer", tenant_id=owner.tenant_id
    )
    friend = Principal(
        actor_type="user", actor_id="friend", role="viewer", tenant_id=owner.tenant_id
    )
    document = {
        **doc,
        "kind": "perspective",
        "config": {"plugin": "Datagrid"},
        "localizations": {"en": {"name": "Recipient secret", "description": "Private label"}},
    }
    with factory.begin() as session:
        target = list_spaces(session, recipient)[0].id
        session.add(SpacePerson(tenant_id=owner.tenant_id, user_id="friend", display_name="Friend"))

        session.add(
            SpaceMember(
                space_id=target,
                user_id="friend",
                actions=[
                    "reports.edit",
                    "reports.copy",
                    "reports.export",
                    "access.manage",
                    "members.manage",
                ],
            )
        )

        session.add(SpaceMember(space_id=target, user_id="owner", actions=[]))
        source = lib.create(
            session,
            owner,
            sid,
            LibraryCreate(name="个人专属发布报表", kind="perspective", document=document),
        )

        row = session.get(LibraryEntry, source.id)
        lib._checkpoint(session, row, owner, "部署", "publish")
        row.published_version = row.latest_version
        session.flush()
        source = lib.get_file(session, owner, sid, source.id)
        grants = sharing.share(
            session,
            owner,
            sid,
            source.id,
            ReportShare(
                expected_revision=source.revision, recipient_user_id="recipient", allow_copy=True
            ),
        )
        alias = sharing.derive(
            session,
            recipient,
            target,
            ReportDerive(source_space_id=sid, source_file_id=source.id, name="个人专属入口"),
        )
    return factory, owner, recipient, friend, sid, target, source, alias, grants, client, auth


@pytest.mark.integration
def test_personal_share_does_not_expose_names_localizations_or_aliases_to_invited_manager(audience):
    factory, owner, recipient, friend, sid, target, source, alias, grants, client, auth = audience
    assert grants[0].recipient_user_id == "recipient"
    with factory.begin() as session:
        assert session.get(ReportShareGrant, (source.id, target)).recipient_user_id == "recipient"
        assert (
            sharing.shared_with_space(session, recipient, target)[0].file.localizations["en"].name
            == "Recipient secret"
        )
        assert sharing.shared_with_space(session, friend, target) == []
        assert (
            sharing.reference_localizations(session, friend, session.get(LibraryEntry, alias.id))
            == {}
        )
        assert not {source.id, alias.id}.intersection(
            item.id for item in authorization.resource_catalog(session, friend, target).items
        )
        assert not {source.id, alias.id}.intersection(
            item.id
            for item in authorization.member_access(session, friend, target, "recipient").resources
        )

        with pytest.raises(NotFoundError):
            authorization.resource_access(session, recipient, target, "report", source.id, "friend")
    base = f"/api/v1/spaces/{target}/files"
    assert client.get(base + "/shared", headers=auth("friend")).json() == []
    listing = client.get(base, headers=auth("friend"))
    assert listing.status_code == 200
    assert "个人专属" not in listing.text and "Recipient secret" not in listing.text
    for url in [
        base + f"/shared/{source.id}",
        base + f"/{alias.id}",
        f"/api/v1/spaces/{sid}/files/{source.id}",
    ]:
        result = client.get(url, headers=auth("friend"))
        assert result.status_code in {403, 404}, result.text
        assert "个人专属" not in result.text and "Private label" not in result.text
    result = client.post(
        base + "/copy-source",
        headers=auth("friend"),
        json={"source_space_id": sid, "source_file_id": source.id},
    )
    assert result.status_code == 404, result.text
    assert "Recipient secret" not in result.text


@pytest.mark.integration
def test_alias_private_audience_cannot_be_expanded_by_local_acl_or_export(audience):
    factory, owner, recipient, friend, sid, target, source, alias, grants, client, auth = audience
    with factory.begin() as session:
        for action in ["view", "edit", "delete", "manage", "copy", "export"]:
            with pytest.raises(ForbiddenError):
                authorization.require_resource(session, friend, "report", alias.id, action)
        with pytest.raises(ForbiddenError):
            authorization.check_resource_export(session, friend, target, "report", alias.id)
        with pytest.raises(ForbiddenError):
            authorization.resource_people(session, friend, target, "report", alias.id)
        with pytest.raises(NotFoundError):
            authorization.resource_access(session, friend, target, "report", alias.id)

        with pytest.raises(ForbiddenError):
            authorization.check_resource_export(session, recipient, target, "report", alias.id)


@pytest.mark.integration
def test_explicit_space_share_and_private_conversion_recheck_existing_alias(audience):
    factory, owner, recipient, friend, sid, target, source, alias, grants, client, auth = audience
    with factory.begin() as session:
        current = lib.get_file(session, owner, sid, source.id)
        grants = sharing.share(
            session,
            owner,
            sid,
            source.id,
            ReportShare(
                expected_revision=current.revision, target_space_id=target, allow_copy=True
            ),
        )
        assert grants[0].recipient_user_id is None
        assert sharing.shared_with_space(session, friend, target)[0].file.id == source.id
        assert lib.get_file(session, friend, target, alias.id).document is not None
        assert (
            sharing.reference_localizations(session, friend, session.get(LibraryEntry, alias.id))[
                "en"
            ]["name"]
            == "Recipient secret"
        )
        assert authorization.resource_access(
            session, recipient, target, "report", source.id, "friend"
        ).allowed_actions == ["view", "copy"]
        assert {source.id, alias.id} <= {
            item.id
            for item in authorization.member_access(session, friend, target, "recipient").resources
        }
        with pytest.raises(ForbiddenError):
            authorization.check_resource_export(session, friend, target, "report", alias.id)
        current = lib.get_file(session, owner, sid, source.id)
        sharing.share(
            session,
            owner,
            sid,
            source.id,
            ReportShare(
                expected_revision=current.revision, recipient_user_id="recipient", allow_copy=True
            ),
        )
        assert sharing.shared_with_space(session, friend, target) == []
        with pytest.raises(ForbiddenError):
            lib.get_file(session, friend, target, alias.id)
        assert lib.get_file(session, recipient, target, alias.id).document is not None


@pytest.mark.integration
def test_revoked_private_alias_preserves_owner_cleanup_without_leaking_to_members(audience):
    factory, owner, recipient, friend, sid, target, source, alias, grants, client, auth = audience
    with factory.begin() as session:
        current = lib.get_file(session, owner, sid, source.id)
        sharing.revoke(session, owner, sid, source.id, target, current.revision)
        assert alias.id in {
            item.id for item in authorization.resource_catalog(session, recipient, target).items
        }
        assert alias.id not in {
            item.id for item in authorization.resource_catalog(session, friend, target).items
        }
        with pytest.raises(NotFoundError):
            lib.get_file(session, recipient, target, alias.id)


@pytest.mark.integration
def test_audience_migration_preserves_legacy_personal_and_team_grants_and_safe_downgrade():
    migration = import_module("db.migrations.versions.0102_personal_space_collaboration")
    engine = create_engine(get_settings().database_url)
    schema = "report_audience_" + uuid4().hex[:12]
    try:
        with engine.connect() as connection, connection.begin():
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            connection.execute(
                text(
                    "CREATE TABLE workspace(id varchar(36) PRIMARY KEY,kind varchar(16),owner_id varchar(64))"
                )
            )
            connection.execute(
                text("CREATE TABLE workspace_member(space_id varchar(36),user_id varchar(64))")
            )
            connection.execute(
                text(
                    "CREATE TABLE workspace_report_share(file_id varchar(36),target_space_id varchar(36),allow_copy boolean,created_by varchar(64),PRIMARY KEY(file_id,target_space_id))"
                )
            )
            connection.execute(
                text(
                    "INSERT INTO workspace VALUES('personal','personal','recipient'),('team','team','owner')"
                )
            )
            connection.execute(
                text(
                    "INSERT INTO workspace_report_share VALUES('private','personal',true,'source'),('spacewide','team',false,'source')"
                )
            )
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()
                rows = connection.execute(
                    text(
                        "SELECT file_id,recipient_user_id,allow_copy,created_by FROM workspace_report_share ORDER BY file_id"
                    )
                ).all()
                assert rows == [
                    ("private", "recipient", True, "source"),
                    ("spacewide", None, False, "source"),
                ]
                migration.downgrade()
                assert connection.execute(
                    text(
                        "SELECT file_id,allow_copy,created_by FROM workspace_report_share ORDER BY file_id"
                    )
                ).all() == [("private", True, "source"), ("spacewide", False, "source")]
                migration.upgrade()
                assert (
                    connection.execute(
                        text(
                            "SELECT recipient_user_id FROM workspace_report_share WHERE file_id='private'"
                        )
                    ).scalar_one()
                    == "recipient"
                )
                connection.execute(
                    text(
                        "UPDATE workspace_report_share SET recipient_user_id='another' WHERE file_id='private'"
                    )
                )
                with pytest.raises(DBAPIError, match="Cannot downgrade"), connection.begin_nested():
                    migration.downgrade()
            connection.rollback()
    finally:
        engine.dispose()
