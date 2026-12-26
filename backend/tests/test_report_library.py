from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.errors import ConflictError, InvalidRequestError
from contracts.report_library import (
    ChartConfig,
    LibraryCreate,
    LibraryMove,
    ReportDocument,
)
from core.settings import get_settings
from db.models import CubeModelArtifact, SemanticModel, SemanticModelRelease, TableAsset
from db.report_models import LibraryEntry, ReportRevision, ReportShareGrant
from db.space_models import Space, SpaceMember, SpacePerson
from modules.governance import report_library as lib
from modules.governance.spaces import list_spaces
from modules.governance.tokens import Principal, issue_token


@pytest.fixture
def library(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    tenant = "reports_" + uuid4().hex[:12]
    factory.configure(info={"tenant_id": tenant})
    owner = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id=tenant)
    model_id, artifact_id = "m_" + uuid4().hex, uuid4().hex
    asset_id = "t_" + uuid4().hex[:16]
    with factory.begin() as s:
        s.info["tenant_id"] = tenant
        sid = list_spaces(s, owner)[0].id
        s.add(
            TableAsset(
                id=asset_id,
                tenant_id=tenant,
                name="估值明细",
                table_name=asset_id,
                primary_key=["id"],
                columns=[{"column": "id", "type": "string"}],
                space_id=sid,
            )
        )
        s.add(
            SemanticModel(
                id=model_id,
                tenant_id=tenant,
                draft={},
                revision=1,
                published_revision="rev",
                published_artifact_id=artifact_id,
            )
        )
        s.add(
            CubeModelArtifact(
                id=artifact_id,
                model_key=artifact_id,
                source_id=model_id,
                version_id="v",
                semantic_revision="rev",
                definition={"snapshots": {}},
                model={"views": [{"name": "main"}]},
            )
        )
        s.flush()
        s.add(
            SemanticModelRelease(
                id="release_" + model_id,
                model_id=model_id,
                artifact_id=artifact_id,
                semantic_revision="rev",
                cube_metadata={
                    "cubes": [
                        {
                            "name": "main",
                            "dimensions": [{"name": "main.category", "type": "string"}],
                            "measures": [{"name": "main.total", "type": "number"}],
                        }
                    ]
                },
            )
        )

    doc = {
        "kind": "graphic",
        "binding": {"kind": "dataset", "dataset_id": asset_id, "version": None},
        "config": [{"name": "original"}],
    }
    app = create_app()

    def dependency():
        with factory.begin() as s:
            yield s

    app.dependency_overrides[get_session] = dependency

    def auth(user="owner", different=False, scopes=()):
        return {
            "Authorization": "Bearer "
            + issue_token(
                actor_type="user",
                actor_id=user,
                role="viewer",
                tenant_id=tenant + ("_other" if different else ""),
                scopes=scopes,
            )
        }

    with TestClient(app) as client:
        yield factory, owner, sid, doc, client, auth
    with factory.begin() as s:
        s.info["tenant_id"] = tenant

        for row in s.scalars(select(LibraryEntry).where(LibraryEntry.space_id == sid)):
            row.parent_id = None
        s.flush()
        s.query(Space).filter(Space.tenant_id == tenant).delete()
        s.query(SemanticModelRelease).filter(SemanticModelRelease.model_id == model_id).delete()
        s.query(SemanticModel).filter(SemanticModel.id == model_id).delete()
        s.query(CubeModelArtifact).filter(CubeModelArtifact.id == artifact_id).delete()
        s.query(TableAsset).filter(TableAsset.id == asset_id).delete()
    engine.dispose()
    get_settings.cache_clear()


def cube_doc(
    model_id: str, artifact_id: str, config: dict | None = None, kind: str = "perspective"
) -> dict:

    return {
        "kind": kind,
        "binding": {
            "kind": "cube",
            "model": {
                "id": model_id,
                "name": "Model",
                "release_id": "release_" + model_id,
                "artifact_id": artifact_id,
                "semantic_revision": "rev",
                "views": ["main"],
                "members": [],
            },
            "view_name": "main",
        },
        "config": config if config is not None else {"name": "original"},
    }


def create_report(s, owner, sid, doc, **kwargs):
    return lib.create(
        s,
        owner,
        sid,
        LibraryCreate(
            name=kwargs.pop("name", "分析"),
            kind=kwargs.pop("kind", "graphic"),
            document=doc,
            **kwargs,
        ),
    )


def deploy(s, owner, file_id, document=None):

    row = s.get(LibraryEntry, file_id)
    if document is not None:
        row.document = lib._document(s, owner, row, ReportDocument.model_validate(document))
        row.revision += 1
    lib._checkpoint(s, row, owner, "部署", "publish")
    row.published_version = row.latest_version
    s.flush()
    return lib.get_file(s, owner, row.space_id, file_id)


@pytest.mark.integration
def test_directory_move_collision_and_tree_restore(library):
    factory, owner, sid, doc, *_ = library
    with factory.begin() as s:
        root = lib.create(s, owner, sid, LibraryCreate(name="财务", kind="folder"))
        sub = lib.create(
            s, owner, sid, LibraryCreate(name="月报", kind="folder", parent_id=root.id)
        )
        file = create_report(s, owner, sid, doc, parent_id=sub.id)
        assert file.path == "/财务/月报/分析"
        with pytest.raises(InvalidRequestError):
            lib.move(
                s,
                owner,
                sid,
                root.id,
                LibraryMove(expected_revision=root.revision, parent_id=sub.id, name="财务"),
            )
        moved = lib.move(
            s,
            owner,
            sid,
            root.id,
            LibraryMove(expected_revision=root.revision, parent_id=None, name="经营"),
        )
        assert lib.get_file(s, owner, sid, file.id).path == "/经营/月报/分析"
        lib.trash(s, owner, sid, root.id, moved.revision)
        trashed = lib.list_items(s, owner, sid, trash=True)
        assert [i.id for i in trashed.items] == [root.id]
        assert lib.list_items(s, owner, sid).total == 0
        lib.restore_trash(
            s,
            owner,
            sid,
            root.id,
            LibraryMove(
                expected_revision=trashed.items[0].revision, parent_id=None, name="恢复目录"
            ),
        )
        assert lib.get_file(s, owner, sid, file.id).path == "/恢复目录/月报/分析"


@pytest.mark.integration
def test_restore_name_conflict_and_exact_30_day_purge(library):
    factory, owner, sid, doc, *_ = library
    with factory.begin() as s:
        file = deploy(s, owner, create_report(s, owner, sid, doc).id)
        lib.trash(s, owner, sid, file.id, file.revision)
        create_report(s, owner, sid, doc)
        with pytest.raises(ConflictError):
            lib.restore_trash(
                s,
                owner,
                sid,
                file.id,
                LibraryMove(expected_revision=s.get(LibraryEntry, file.id).revision, name="分析"),
            )
        node = s.get(LibraryEntry, file.id)
        now = datetime.now(timezone.utc)
        node.deleted_at = now - timedelta(days=30) + timedelta(seconds=1)
        s.flush()
        assert lib.purge_expired(s, now=now) == 0
        assert lib.purge_expired(s, now=now + timedelta(seconds=1)) == 1
        assert s.get(ReportRevision, (file.id, 1)) is None
        assert lib.list_items(s, owner, sid).total == 1


@pytest.mark.integration
def test_api_private_space_cannot_be_read_or_modified_by_others(library):
    factory, owner, sid, doc, client, auth = library
    base = f"/api/v1/spaces/{sid}/files"
    with factory.begin() as s:
        fid = deploy(s, owner, create_report(s, owner, sid, doc, name="报表").id).id
    for headers in (auth("stranger"), auth(different=True)):
        assert client.get(base, headers=headers).status_code == 404
        assert client.get(base + "/" + fid, headers=headers).status_code == 404

        assert (
            client.patch(
                base + "/" + fid,
                headers=headers,
                json=LibraryMove(expected_revision=1, name="改名").model_dump(),
            ).status_code
            == 404
        )


@pytest.mark.integration
def test_api_team_permissions_and_revocation(library):
    _, _, _, doc, client, auth = library
    team = client.post(
        "/api/v1/spaces", headers=auth(scopes=("spaces.create",)), json={"name": "team"}
    ).json()
    sid = team["id"]
    base = f"/api/v1/spaces/{sid}"
    client.get("/api/v1/spaces", headers=auth("reader"))
    assert (
        client.put(base + "/members/reader", headers=auth(), json={"actions": []}).status_code
        == 200
    )
    refused_graphic = client.post(
        base + "/files", headers=auth(), json={"name": "report", "kind": "graphic", "document": doc}
    )
    assert refused_graphic.status_code == 400 and "已下线" in refused_graphic.text
    pivot_doc = {**doc, "kind": "perspective", "config": {"plugin": "Datagrid"}}
    refused = client.post(
        base + "/files",
        headers=auth(),
        json={"name": "report", "kind": "perspective", "document": pivot_doc},
    )
    assert refused.status_code == 400 and "代码仓库" in refused.text
    factory = library[0]
    with factory.begin() as s:
        file = {"id": create_report(s, library[1], sid, doc, name="report").id}
    assert client.get(base + "/files", headers=auth("reader")).json()["total"] == 0
    assert (
        client.post(
            base + "/files", headers=auth("reader"), json={"name": "x", "kind": "folder"}
        ).status_code
        == 403
    )
    with factory.begin() as s:
        deploy(s, library[1], file["id"])
    assert client.get(base + f"/files/{file['id']}", headers=auth("reader")).status_code == 200
    assert client.delete(base + "/members/reader", headers=auth()).status_code == 204
    assert client.get(base + "/files", headers=auth("reader")).status_code == 404


@pytest.mark.parametrize("name", ["..", " .. ", "a/b", "a\\b", "a\n", ""])
def test_rejects_filesystem_paths(name):
    with pytest.raises(ValueError):
        LibraryCreate(name=name, kind="folder")


@pytest.mark.integration
def test_failed_move_is_atomic(library):
    factory, owner, sid, doc, *_ = library
    with factory.begin() as s:
        file = create_report(s, owner, sid, doc)
        create_report(s, owner, sid, doc, name="occupied")
        with pytest.raises(ConflictError):
            lib.move(s, owner, sid, file.id, LibraryMove(expected_revision=1, name="occupied"))
        assert lib.get_file(s, owner, sid, file.id).name == "分析"


@pytest.mark.integration
def test_recursive_listing_spans_folders(library):

    factory, owner, sid, doc, *_ = library
    with factory.begin() as s:
        folder = lib.create(s, owner, sid, LibraryCreate(name="月报", kind="folder"))
        create_report(s, owner, sid, doc, name="根目录的")
        create_report(s, owner, sid, doc, name="文件夹里的", parent_id=folder.id)
        one_level = lib.list_items(s, owner, sid, kind="graphic")
        everywhere = lib.list_items(s, owner, sid, kind="graphic", recursive=True)
    assert sorted(i.name for i in one_level.items if i.kind == "graphic") == ["根目录的"]
    assert sorted(i.name for i in everywhere.items if i.kind == "graphic") == [
        "文件夹里的",
        "根目录的",
    ]
    assert everywhere.total == 3


@pytest.mark.integration
def test_expired_folder_purge_does_not_delete_recently_trashed_descendant(library):
    factory, owner, sid, doc, *_ = library
    with factory.begin() as s:
        folder = lib.create(s, owner, sid, LibraryCreate(name="folder", kind="folder"))
        child = create_report(s, owner, sid, doc, parent_id=folder.id)
        lib.trash(s, owner, sid, child.id, child.revision)
        lib.trash(s, owner, sid, folder.id, folder.revision)
        now = datetime.now(timezone.utc)
        s.get(LibraryEntry, folder.id).deleted_at = now - timedelta(days=31)
        s.flush()
        assert lib.purge_expired(s, now=now) == 1
        remaining = s.get(LibraryEntry, child.id)
        assert remaining is not None and remaining.parent_id is None
        revived = lib.restore_trash(
            s,
            owner,
            sid,
            child.id,
            LibraryMove(expected_revision=remaining.revision, name="restored"),
        )
        assert revived.path == "/restored"


@pytest.mark.integration
def test_expired_item_cannot_be_restored_before_scheduler_runs(library):
    factory, owner, sid, doc, *_ = library
    with factory.begin() as s:
        file = create_report(s, owner, sid, doc)
        lib.trash(s, owner, sid, file.id, 1)
        s.get(LibraryEntry, file.id).deleted_at = datetime.now(timezone.utc) - timedelta(days=31)
        s.flush()
        with pytest.raises(ConflictError):
            lib.restore_trash(s, owner, sid, file.id, LibraryMove(expected_revision=2, name="x"))


@pytest.mark.integration
def test_report_keeps_snapshot_reference_through_trash_until_purge(library):
    from db.models import DataVersion, TableAsset
    from db.version_references import VersionReference

    factory, owner, sid, doc, *_ = library
    source = "pin_" + uuid4().hex
    with factory.begin() as s:
        s.add(
            TableAsset(
                id=source,
                name="pin fixture",
                table_name="pin_fixture",
                retention={},
            )
        )
        s.flush()
        s.add(
            DataVersion(source_id=source, version_id="v1", path="/unused/fixture", status="ready")
        )
        model = s.scalar(select(SemanticModel).where(SemanticModel.tenant_id == owner.tenant_id))
        artifact = s.get(CubeModelArtifact, model.published_artifact_id)
        artifact.definition = {"snapshots": {"source": {"dataset_id": source, "version": "v1"}}}
        s.flush()

        file = create_report(s, owner, sid, cube_doc(model.id, artifact.id), kind="perspective")
        key = (source, "v1", "report", file.id)
        assert s.get(VersionReference, key) is not None
        lib.trash(s, owner, sid, file.id, 1)
        assert s.get(VersionReference, key) is not None
        s.get(LibraryEntry, file.id).deleted_at = datetime.now(timezone.utc) - timedelta(days=31)
        s.flush()
        assert lib.purge_expired(s) == 1
        assert s.get(VersionReference, key) is None
        s.query(TableAsset).filter(TableAsset.id == source).delete()


@pytest.mark.integration
def test_cube_report_keeps_the_release_timezone(library):

    factory, owner, sid, *_ = library
    with factory.begin() as s:
        model = s.scalar(select(SemanticModel).where(SemanticModel.tenant_id == owner.tenant_id))
        release = s.scalar(
            select(SemanticModelRelease).where(SemanticModelRelease.model_id == model.id)
        )
        release.timezone = "Asia/Shanghai"
        s.flush()
        file = create_report(
            s, owner, sid, cube_doc(model.id, release.artifact_id), kind="perspective"
        )
        assert file.document.binding.model.timezone == "Asia/Shanghai"


@pytest.mark.integration
def test_scheduler_wires_hourly_trash_collection(library):
    from apps.scheduler.main import SchedulerApp

    factory, owner, sid, doc, *_ = library
    with factory.begin() as s:
        file = create_report(s, owner, sid, doc)
        lib.trash(s, owner, sid, file.id, 1)
        s.get(LibraryEntry, file.id).deleted_at = datetime.now(timezone.utc) - timedelta(days=31)
    app = object.__new__(SchedulerApp)
    app.settings = get_settings()
    app.session_factory = factory
    app.purge_report_trash()
    with factory.begin() as s:
        assert s.get(LibraryEntry, file.id) is None


def test_keep_both_names_copy_and_restore(library):
    from contracts.report_library import LibraryNameCheck, ReportCopySource
    from modules.governance import report_sharing

    factory, owner, sid, doc, _, _ = library
    pivot_doc = {**doc, "kind": "perspective", "config": {"plugin": "Datagrid"}}
    with factory.begin() as s:
        first = lib.create(
            s, owner, sid, LibraryCreate(name="月报", kind="perspective", document=pivot_doc)
        )
        suggestion = lib.check_name(s, owner, sid, LibraryNameCheck(name="月报"))
        assert suggestion.conflict and suggestion.suggested_name == "月报 (2)"
        second = lib.create(
            s, owner, sid, LibraryCreate(name="月报", kind="folder", keep_both=True)
        )
        assert second.name == "月报 (2)"

        source = report_sharing.copy_source(
            s, owner, sid, ReportCopySource(source_space_id=sid, source_file_id=first.id)
        )
        assert source == first.document

        legacy_graphic = lib.create(
            s, owner, sid, LibraryCreate(name="旧图", kind="graphic", document=doc)
        )
        assert lib.get_file(s, owner, sid, legacy_graphic.id).kind == "graphic"
        with pytest.raises(InvalidRequestError, match="已下线"):
            report_sharing.copy_source(
                s,
                owner,
                sid,
                ReportCopySource(source_space_id=sid, source_file_id=legacy_graphic.id),
            )
        lib.trash(s, owner, sid, first.id, first.revision)
        lib.create(s, owner, sid, LibraryCreate(name="月报", kind="folder"))
        trashed = s.get(LibraryEntry, first.id)
        restored = lib.restore_trash(
            s,
            owner,
            sid,
            first.id,
            LibraryMove(name="月报", expected_revision=trashed.revision, keep_both=True),
        )
        assert restored.name == "月报 (3)"

        lib.create(s, owner, sid, LibraryCreate(name="长" * 200, kind="folder"))
        long = lib.create(
            s, owner, sid, LibraryCreate(name="长" * 200, kind="folder", keep_both=True)
        )
        assert len(long.name) == 200 and long.name.endswith(" (2)")


def test_sharing_reference_permissions_revocation_and_copy(library):
    from contracts.errors import ForbiddenError, NotFoundError
    from contracts.report_library import ReportCopySource, ReportDerive, ReportShare
    from modules.governance import report_sharing as sharing

    factory, owner, sid, doc, client, auth = library
    pivot_doc = {**doc, "kind": "perspective", "config": {"plugin": "Datagrid"}}
    recipient = Principal(
        actor_type="user", actor_id="recipient", role="viewer", tenant_id=owner.tenant_id
    )
    with factory.begin() as s:
        target = list_spaces(s, recipient)[0].id
        first = lib.create(
            s, owner, sid, LibraryCreate(name="共享报表", kind="perspective", document=pivot_doc)
        )
        first = deploy(s, owner, first.id)
        sharing.share(
            s,
            owner,
            sid,
            first.id,
            ReportShare(expected_revision=first.revision, recipient_user_id="recipient"),
        )
        shared = sharing.shared_with_space(s, recipient, target)
        assert shared[0].source_owner_id == "owner"
        ref = sharing.derive(
            s,
            recipient,
            target,
            ReportDerive(source_space_id=sid, source_file_id=first.id, name="我的别名"),
        )
        assert ref.source_file_id == first.id and ref.document is None
        assert lib.get_file(s, recipient, target, ref.id).document.config == pivot_doc["config"]
        with pytest.raises(ForbiddenError):
            sharing.copy_source(
                s, recipient, target, ReportCopySource(source_space_id=sid, source_file_id=first.id)
            )
        with pytest.raises(InvalidRequestError):
            sharing.share(
                s,
                recipient,
                target,
                ref.id,
                ReportShare(expected_revision=ref.revision, target_space_id=sid),
            )

        changed = {**pivot_doc, "config": {"plugin": "Y Bar"}}
        source = deploy(s, owner, first.id, changed)
        assert lib.get_file(s, recipient, target, ref.id).document.config == {"plugin": "Y Bar"}
        sharing.share(
            s,
            owner,
            sid,
            first.id,
            ReportShare(
                expected_revision=source.revision, recipient_user_id="recipient", allow_copy=True
            ),
        )

        copied = sharing.copy_source(
            s, recipient, target, ReportCopySource(source_space_id=target, source_file_id=ref.id)
        )
        assert copied.config == {"plugin": "Y Bar"}
        source = lib.get_file(s, owner, sid, first.id)
        sharing.revoke(s, owner, sid, first.id, target, source.revision)
        with pytest.raises(NotFoundError):
            lib.get_file(s, recipient, target, ref.id)

        moved = lib.move(
            s,
            recipient,
            target,
            ref.id,
            LibraryMove(expected_revision=ref.revision, name="失效入口"),
        )
        lib.trash(s, recipient, target, ref.id, moved.revision)
        row = s.get(LibraryEntry, ref.id)
        lib.restore_trash(
            s,
            recipient,
            target,
            ref.id,
            LibraryMove(expected_revision=row.revision, name="失效入口"),
        )
    assert (
        client.get(f"/api/v1/spaces/{target}/files/shared", headers=auth("outsider")).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/v1/spaces/{target}/files/shared", headers=auth("recipient", different=True)
        ).status_code
        == 404
    )
    assert (
        client.get(f"/api/v1/spaces/{sid}/files/{first.id}", headers=auth("recipient")).status_code
        == 404
    )


def test_share_api_deleted_source_and_cross_tenant(library):
    from contracts.report_library import ReportDerive, ReportShare
    from modules.governance import report_sharing as sharing

    factory, owner, sid, doc, client, auth = library
    pivot_doc = {**doc, "kind": "perspective", "config": {"plugin": "Datagrid"}}
    recipient = Principal(
        actor_type="user", actor_id="reader", role="viewer", tenant_id=owner.tenant_id
    )
    with factory.begin() as s:
        target = list_spaces(s, recipient)[0].id
        source = lib.create(
            s, owner, sid, LibraryCreate(name="同名月报", kind="perspective", document=pivot_doc)
        )
        source = deploy(s, owner, source.id)
        sharing.share(
            s,
            owner,
            sid,
            source.id,
            ReportShare(
                expected_revision=source.revision, recipient_user_id="reader", allow_copy=True
            ),
        )
        alias = sharing.derive(
            s,
            recipient,
            target,
            ReportDerive(source_space_id=sid, source_file_id=source.id, name="同名月报"),
        )
    base = f"/api/v1/spaces/{target}/files"
    preview = client.get(base + f"/shared/{source.id}", headers=auth("reader"))
    assert (
        preview.status_code == 200 and preview.json()["document"]["config"] == pivot_doc["config"]
    )
    assert (
        client.get(
            base + f"/shared/{source.id}", headers=auth("reader", different=True)
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/v1/spaces/{sid}/files/{source.id}/shares",
            headers=auth("reader"),
            json={"expected_revision": 1, "recipient_user_id": "reader"},
        ).status_code
        == 404
    )
    with factory.begin() as s:
        current = lib.get_file(s, owner, sid, source.id)
        lib.trash(s, owner, sid, source.id, current.revision)
    assert client.get(base + f"/{alias.id}", headers=auth("reader")).status_code == 404
    assert client.get(base + "/shared", headers=auth("reader")).json() == []
    with factory.begin() as s:
        lib.purge_expired(s, now=datetime.now(timezone.utc) + timedelta(days=31))
        assert s.get(LibraryEntry, alias.id) is not None
    assert client.get(base + f"/{alias.id}", headers=auth("reader")).status_code == 404
    assert (
        client.request(
            "DELETE",
            base + f"/{alias.id}",
            headers=auth("reader"),
            json={"expected_revision": alias.revision},
        ).status_code
        == 204
    )


def test_concurrent_keep_both_is_serialized(library):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    factory, owner, sid, _, _, _ = library
    barrier = Barrier(2)

    def create_one(_):
        with factory.begin() as s:
            barrier.wait(timeout=10)
            return lib.create(
                s, owner, sid, LibraryCreate(name="并发名称", kind="folder", keep_both=True)
            ).name

    with ThreadPoolExecutor(max_workers=2) as pool:
        names = list(pool.map(create_one, range(2)))
    assert set(names) == {"并发名称", "并发名称 (2)"}


def test_factory_assets_use_shared_folders_without_bypassing_space_access(library):
    from apps.api.routers.factory_guards import validate_factory_folder
    from contracts.errors import AppError

    factory, owner, sid, doc, *_ = library
    with factory.begin() as session:
        folder = lib.create(session, owner, sid, LibraryCreate(name="数据工厂", kind="folder"))
        assert validate_factory_folder(session, owner, folder.id, sid)
        with pytest.raises(InvalidRequestError, match="同一空间"):
            validate_factory_folder(session, owner, folder.id, None)
        with pytest.raises(InvalidRequestError, match="同一空间"):
            validate_factory_folder(session, owner, folder.id, "different_space")
        stranger = Principal(
            actor_type="user", actor_id="stranger", role="admin", tenant_id=owner.tenant_id
        )
        with pytest.raises(AppError):
            validate_factory_folder(session, stranger, folder.id)
        report = lib.create(
            session, owner, sid, LibraryCreate(name="不是文件夹", kind="graphic", document=doc)
        )
        with pytest.raises(InvalidRequestError, match="不可用"):
            validate_factory_folder(session, owner, report.id, sid)


def test_shared_folder_cannot_recycle_live_factory_asset_locations(library):
    factory, owner, sid, doc, *_ = library
    with factory.begin() as session:
        folder = lib.create(session, owner, sid, LibraryCreate(name="数据", kind="folder"))
        child = lib.create(
            session, owner, sid, LibraryCreate(name="模型", kind="folder", parent_id=folder.id)
        )
        model = session.scalar(
            select(SemanticModel).where(SemanticModel.tenant_id == owner.tenant_id)
        )
        model.draft = {"folder_id": child.id}
        session.flush()
        with pytest.raises(ConflictError, match="数据资源或工作流"):
            lib.trash(session, owner, sid, folder.id, folder.revision)
        assert session.get(LibraryEntry, folder.id).deleted_at is None
        model.draft = {"folder_id": None}
        session.flush()
        lib.trash(session, owner, sid, folder.id, folder.revision)
        assert session.get(LibraryEntry, child.id).deleted_at is not None


@pytest.mark.integration
def test_permanent_report_delete_requires_confirmation_and_cascades(library):
    factory, owner, sid, doc, client, auth = library
    with factory.begin() as s:
        folder = lib.create(s, owner, sid, LibraryCreate(name="permanent", kind="folder"))
        child = lib.create(
            s,
            owner,
            sid,
            LibraryCreate(name="report", kind="graphic", parent_id=folder.id, document=doc),
        )
    path = f"/api/v1/spaces/{sid}/files/{folder.id}"
    r = client.request(
        "DELETE", path, json={"expected_revision": 1}, params={"recycle": "false"}, headers=auth()
    )
    assert r.status_code == 400
    r = client.request(
        "DELETE",
        path,
        json={"expected_revision": 1},
        params={"recycle": "false", "confirmation": "确认删除"},
        headers=auth(),
    )
    assert r.status_code == 204, r.text
    with factory.begin() as s:
        assert s.get(LibraryEntry, folder.id) is None
        assert s.get(LibraryEntry, child.id) is None
        assert not list(s.scalars(select(ReportRevision).where(ReportRevision.file_id == child.id)))


def test_graphic_只能绑数据表_perspective_两种都收():

    from pydantic import ValidationError

    from contracts.report_library import ReportDocument

    dataset = {"kind": "dataset", "dataset_id": "fact_valuation", "version": None}
    cube = {
        "kind": "cube",
        "model": {
            "id": "m1",
            "name": "估值模型",
            "release_id": "r1",
            "artifact_id": "a1",
            "semantic_revision": "a" * 64,
            "views": ["main"],
            "members": [],
        },
        "view_name": "main",
    }

    assert ReportDocument(kind="graphic", binding=dataset).binding.dataset_id == "fact_valuation"
    assert ReportDocument(kind="perspective", binding=dataset).binding.kind == "dataset"
    assert ReportDocument(kind="perspective", binding=cube).binding.view_name == "main"

    with pytest.raises(ValidationError, match="可视化图表只能绑定数据表"):
        ReportDocument(kind="graphic", binding=cube)


def test_配置格式必须与编辑器类型匹配():
    from pydantic import ValidationError

    from contracts.report_library import ReportDocument

    dataset = {"kind": "dataset", "dataset_id": "fact_valuation", "version": None}
    assert ReportDocument(kind="graphic", binding=dataset, config=[{"a": 1}]).config == [{"a": 1}]
    with pytest.raises(ValidationError, match="分析配置格式与编辑器类型不匹配"):
        ReportDocument(kind="graphic", binding=dataset, config={"a": 1})
    with pytest.raises(ValidationError, match="分析配置格式与编辑器类型不匹配"):
        ReportDocument(kind="perspective", binding=dataset, config=[{"a": 1}])


@pytest.mark.integration
def test_绑了够不着的数据表存不下去(library):

    factory, owner, sid, _doc, *_ = library
    outsider = "t_outsider_" + uuid4().hex[:8]
    other_space = "s_" + uuid4().hex[:8]
    with factory.begin() as s:
        s.add(
            Space(
                id=other_space,
                tenant_id=owner.tenant_id,
                name="别人的空间",
                kind="team",
                owner_id="someone_else",
            )
        )
        s.flush()
        s.add(
            TableAsset(
                id=outsider,
                tenant_id=owner.tenant_id,
                name="别人空间的表",
                table_name=outsider,
                primary_key=["id"],
                columns=[{"column": "id", "type": "string"}],
                space_id=other_space,
            )
        )
        s.flush()
        with pytest.raises(InvalidRequestError, match="无权访问这张数据表"):
            create_report(
                s,
                owner,
                sid,
                {
                    "kind": "graphic",
                    "binding": {"kind": "dataset", "dataset_id": outsider, "version": None},
                    "config": None,
                },
            )
        with pytest.raises(InvalidRequestError, match="数据表不存在"):
            create_report(
                s,
                owner,
                sid,
                {
                    "kind": "graphic",
                    "binding": {"kind": "dataset", "dataset_id": "根本没有这张表", "version": None},
                    "config": None,
                },
            )
        s.query(TableAsset).filter(TableAsset.id == outsider).delete()
        s.query(Space).filter(Space.id == other_space).delete()


@pytest.mark.integration
def test_钉死版本的数据表报表会上引用_跟随当前版本的不上(library):

    from db.models import DataVersion
    from db.version_references import VersionReference

    factory, owner, sid, doc, *_ = library
    asset_id = doc["binding"]["dataset_id"]
    with factory.begin() as s:
        s.add(
            DataVersion(source_id=asset_id, version_id="v1", path="/unused/fixture", status="ready")
        )
        s.flush()

        following = create_report(s, owner, sid, doc, name="跟随当前")
        assert s.get(VersionReference, (asset_id, "v1", "report", following.id)) is None

        pinned = create_report(
            s,
            owner,
            sid,
            {
                "kind": "graphic",
                "binding": {"kind": "dataset", "dataset_id": asset_id, "version": "v1"},
                "config": None,
            },
            name="钉死 v1",
        )
        assert s.get(VersionReference, (asset_id, "v1", "report", pinned.id)) is not None


@pytest.mark.parametrize("kind", ["dashboard", "explore"])
def test_旧的看板与探索式报表种类已下线(kind):

    from pydantic import ValidationError

    from contracts.report_library import ReportDocument

    if kind == "explore":
        with pytest.raises(ValidationError):
            LibraryCreate(name="旧报表", kind=kind)
    with pytest.raises(ValidationError):
        ReportDocument(kind=kind, binding={"kind": "dataset", "dataset_id": "fact_valuation"})


def chart_doc(model_id: str, artifact_id: str, **query) -> dict:
    doc = cube_doc(model_id, artifact_id, kind="chart")
    explore = f"{model_id}__main"
    doc["config"] = {
        "tableName": explore,
        "metricQuery": {
            "exploreName": explore,
            "dimensions": ["main_category"],
            "metrics": ["main_total"],
            "filters": {},
            "sorts": [{"fieldId": "main_total", "descending": True}],
            "limit": 500,
            "tableCalculations": [],
            **query,
        },
        "chartConfig": {"type": "cartesian", "config": {}},
        "tableConfig": {"columnOrder": []},
    }
    return doc


def _published(factory, owner) -> tuple[str, str]:
    with factory.begin() as s:
        model = s.scalar(select(SemanticModel).where(SemanticModel.tenant_id == owner.tenant_id))
        return model.id, model.published_artifact_id


def test_chart_只能绑_Cube_视图且表名一致():
    with pytest.raises(ValueError, match="图表只能绑定语义模型"):
        ReportDocument.model_validate(
            {**chart_doc("m", "a"), "binding": {"kind": "dataset", "dataset_id": "t"}}
        )
    bad = chart_doc("m", "a")
    bad["config"]["tableName"] = "other__main"
    with pytest.raises(ValueError, match="Explore"):
        ReportDocument.model_validate(bad)


CUSTOM_METRIC = {
    "name": "x_cnt",
    "label": "类别数",
    "table": "main",
    "type": "count_distinct",
    "sql": "${TABLE}.category",
    "baseDimensionName": "category",
}
CUSTOM_BIN = {
    "id": "x_bin",
    "name": "分组",
    "table": "main",
    "type": "bin",
    "dimensionId": "main_category",
    "binType": "custom_group",
    "customGroups": [{"name": "甲", "values": [{"matchType": "exact", "value": "a"}]}],
}
CUSTOM_CALC = {
    "name": "x_share",
    "displayName": "占比",
    "template": {"type": "percent_of_column_total", "fieldId": "main_total"},
}


def custom_chart(model_id: str, artifact_id: str, **overrides) -> dict:
    query = {
        "dimensions": ["main_category", "x_bin"],
        "metrics": ["main_total", "main_x_cnt"],
        "sorts": [{"fieldId": "x_share", "descending": True}],
        "additionalMetrics": [CUSTOM_METRIC],
        "customDimensions": [CUSTOM_BIN],
        "tableCalculations": [CUSTOM_CALC],
    }
    return chart_doc(model_id, artifact_id, **{**query, **overrides})


def test_chart_接受可翻译为叠加模型的自定义成员():
    doc = ReportDocument.model_validate(custom_chart("m", "a"))
    parsed = ChartConfig.model_validate(doc.config).metric_query
    assert {"main_category", "main_x_cnt", "x_bin", "x_share"} <= parsed.field_ids()


POST_CALCS = [
    {"name": "x_f", "displayName": "万元", "formula": "=main_total / 10000"},
    {"name": "x_s", "displayName": "加一", "sql": "${main.total} + ${main_total} + ${x_f}"},
    {
        "name": "x_w",
        "displayName": "行号",
        "template": {
            "type": "window_function",
            "windowFunction": "row_number",
            "fieldId": None,
            "orderBy": [{"fieldId": "main_total", "order": "desc"}],
            "partitionBy": None,
        },
    },
    *[
        {
            "name": f"x_{kind}",
            "displayName": kind,
            "template": {"type": kind, "fieldId": "main_total", "orderBy": None},
        }
        for kind in ("running_total", "percent_of_previous_value", "percent_change_from_previous")
    ],
]


def test_chart_接受结果集后处理的表计算():

    doc = ReportDocument.model_validate(custom_chart("m", "a", tableCalculations=POST_CALCS))
    parsed = ChartConfig.model_validate(doc.config).metric_query
    assert {"main_total", "x_f"} <= parsed.field_ids()


@pytest.mark.parametrize(
    ("overrides", "match"),
    [
        ({"customDimensions": [{**CUSTOM_BIN, "type": "sql", "sql": "1"}]}, "1b-4"),
        ({"tableCalculations": [{"name": "x", "displayName": "x"}]}, "公式"),
        ({"additionalMetrics": [{**CUSTOM_METRIC, "type": "sum_distinct"}]}, "sum_distinct"),
        (
            {
                "additionalMetrics": [
                    {k: v for k, v in CUSTOM_METRIC.items() if k != "baseDimensionName"}
                ]
            },
            "baseDimensionName",
        ),
    ],
)
def test_chart_仍拒绝原始_SQL_维度与不可翻译的成员(overrides, match):
    with pytest.raises(ValueError, match=match):
        ReportDocument.model_validate(custom_chart("m", "a", **overrides))


def test_orm_kind_check_lists_every_library_kind():

    from typing import get_args

    from contracts.report_library import LibraryKind

    check = next(
        c
        for c in LibraryEntry.__table__.constraints
        if getattr(c, "name", None) == "workspace_file_kind_check"
    )
    for kind in get_args(LibraryKind):
        assert f"'{kind}'" in str(check.sqltext), kind


def dashboard_doc(tiles=(), charts=None) -> dict:
    return {
        "kind": "dashboard",
        "binding": None,
        "config": {"tiles": list(tiles), "filters": {}, "tabs": [], "charts": charts or {}},
    }


def chart_tile(uuid: str) -> dict:
    return {
        "uuid": f"t-{uuid}",
        "type": "saved_chart",
        "x": 0,
        "y": 0,
        "w": 6,
        "h": 3,
        "tabUuid": None,
        "properties": {"savedChartUuid": uuid, "title": ""},
    }


def test_dashboard_没有单一绑定_其他报表仍必须有():

    ReportDocument.model_validate(dashboard_doc())
    with pytest.raises(ValueError, match="看板"):
        ReportDocument.model_validate(
            {**dashboard_doc(), "binding": {"kind": "dataset", "dataset_id": "t"}}
        )
    with pytest.raises(ValueError, match="绑定"):
        ReportDocument.model_validate({**chart_doc("m", "a"), "binding": None})

    bad = chart_doc("m", "a")
    bad["config"]["tableName"] = "other__main"
    with pytest.raises(ValueError, match="Explore"):
        ReportDocument.model_validate(
            dashboard_doc(charts={"k": {"binding": bad["binding"], "config": bad["config"]}})
        )


@pytest.mark.integration
def test_dashboard_引用与内嵌图表都要校验(library):
    factory, owner, sid, graphic_doc, _, _ = library
    model_id, artifact_id = _published(factory, owner)
    with factory.begin() as s:
        chart = create_report(
            s, owner, sid, chart_doc(model_id, artifact_id), kind="chart", name="看板用图"
        )
        graphic = create_report(s, owner, sid, graphic_doc, name="明细")
    embedded = chart_doc(model_id, artifact_id)
    ok = dashboard_doc(
        tiles=[chart_tile(chart.id), chart_tile("~k")],
        charts={"k": {"binding": embedded["binding"], "config": embedded["config"]}},
    )
    with factory.begin() as s:
        saved = create_report(s, owner, sid, ok, kind="dashboard", name="看板")

        stored = saved.document.config["charts"]["k"]["binding"]["model"]
        assert stored["release_id"] and stored["timezone"] and stored["members"] == []

        again = deploy(s, owner, saved.id, saved.document.model_dump(mode="json"))
        assert again.document.config["charts"]["k"]["binding"]["model"]["members"] == []
    unknown_field = chart_doc(model_id, artifact_id, metrics=["main_gone"])
    with factory.begin() as s:
        trashed = create_report(
            s, owner, sid, chart_doc(model_id, artifact_id), kind="chart", name="已删的图"
        )
        lib.trash(s, owner, sid, trashed.id, trashed.revision)
        elsewhere = create_report(
            s, owner, sid, chart_doc(model_id, artifact_id), kind="chart", name="别处的图"
        )
        other = Space(
            id=str(uuid4()),
            tenant_id=s.info["tenant_id"],
            name="别的团队",
            kind="team",
            owner_id="x",
        )
        s.add(other)
        s.flush()
        s.get(LibraryEntry, elsewhere.id).space_id = other.id
    loom = {
        **chart_tile("v"),
        "type": "loom",
        "properties": {"url": "https://www.loom.com/share/x"},
    }
    titled = {
        **chart_tile(trashed.id),
        "properties": {"savedChartUuid": trashed.id, "title": "净值走势"},
    }
    for doc, match in (
        (dashboard_doc(tiles=[chart_tile(str(uuid4()))]), "不存在"),
        (dashboard_doc(tiles=[chart_tile(trashed.id)]), "不存在"),
        (dashboard_doc(tiles=[chart_tile(elsewhere.id)]), "不在本空间"),
        (dashboard_doc(tiles=[titled]), "「净值走势」"),
        (dashboard_doc(tiles=[loom]), "Loom"),
        (dashboard_doc(tiles=[chart_tile(graphic.id)]), "不是图表"),
        (dashboard_doc(tiles=[chart_tile("~missing")]), "内嵌图表"),
        (
            dashboard_doc(
                charts={
                    "k": {"binding": unknown_field["binding"], "config": unknown_field["config"]}
                }
            ),
            "不在所选视图",
        ),
    ):
        with factory.begin() as s, pytest.raises(InvalidRequestError, match=match):
            create_report(s, owner, sid, doc, kind="dashboard", name="坏看板")


@pytest.mark.integration
def test_chart_字段引用必须属于绑定的视图(library):
    factory, owner, sid, _, _, _ = library
    model_id, artifact_id = _published(factory, owner)
    missing_filter = {
        "dimensions": {
            "id": "g",
            "and": [
                {
                    "id": "r",
                    "target": {"fieldId": "main_gone"},
                    "operator": "equals",
                    "values": ["x"],
                }
            ],
        }
    }
    for query in (
        {"metrics": ["main_missing"]},
        {"sorts": [{"fieldId": "main_nope", "descending": False}]},
        {"filters": missing_filter},
    ):
        with factory.begin() as s, pytest.raises(InvalidRequestError, match="不在所选视图"):
            create_report(s, owner, sid, chart_doc(model_id, artifact_id, **query), kind="chart")


@pytest.mark.integration
def test_chart_自定义成员的基础字段必须属于绑定的视图(library):
    factory, owner, sid, _, _, _ = library
    model_id, artifact_id = _published(factory, owner)
    with factory.begin() as s:
        create_report(
            s, owner, sid, custom_chart(model_id, artifact_id), kind="chart", name="自定义成员"
        )
    for overrides in (
        {"additionalMetrics": [{**CUSTOM_METRIC, "baseDimensionName": "gone"}]},
        {"additionalMetrics": [{**CUSTOM_METRIC, "table": "other"}]},
        {"customDimensions": [{**CUSTOM_BIN, "dimensionId": "main_gone"}]},
        {
            "tableCalculations": [
                {**CUSTOM_CALC, "template": {"type": "rank_in_column", "fieldId": "main_gone"}}
            ]
        },
        {"tableCalculations": [{"name": "x_s", "displayName": "s", "sql": "${main.gone} + 1"}]},
    ):
        doc = custom_chart(model_id, artifact_id, **overrides)
        with factory.begin() as s, pytest.raises(InvalidRequestError, match="不在所选视图"):
            create_report(s, owner, sid, doc, kind="chart")


@pytest.mark.integration
def test_chart_保存_版本全文_恢复(library):

    factory, owner, sid, _, client, auth = library
    model_id, artifact_id = _published(factory, owner)
    base = f"/api/v1/spaces/{sid}/files"
    refused = client.post(
        base,
        json={"name": "图表", "kind": "chart", "document": chart_doc(model_id, artifact_id)},
        headers=auth(),
    )
    assert refused.status_code == 400, refused.text
    assert "代码仓库" in refused.json()["error"]["message"]
    with factory.begin() as s:
        file = create_report(s, owner, sid, chart_doc(model_id, artifact_id), kind="chart")
        deploy(s, owner, file.id)
        deploy(s, owner, file.id, chart_doc(model_id, artifact_id, limit=10))
        file_id = file.id
    detail = client.get(f"{base}/{file_id}/versions/1", headers=auth())
    assert detail.status_code == 200, detail.text
    assert detail.json()["version"] == 1
    assert detail.json()["document"]["config"]["metricQuery"]["limit"] == 500
    assert client.get(f"{base}/{file_id}/versions/99", headers=auth()).status_code == 404
    for method, path, body in (
        ("patch", f"{base}/{file_id}", {"expected_revision": 1, "name": "改名"}),
        ("delete", f"{base}/{file_id}", {"expected_revision": 1}),
    ):
        refused = client.request(method.upper(), path, json=body, headers=auth())
        assert refused.status_code == 400, (path, refused.text)

    for path in ("/draft", "/publish", "/restore-version"):
        gone = client.request(
            "PUT" if path == "/draft" else "POST",
            f"{base}/{file_id}{path}",
            json={},
            headers=auth(),
        )
        assert gone.status_code in (404, 405), (path, gone.text)

    with factory.begin() as s:
        lib.trash(s, owner, sid, file_id, s.get(LibraryEntry, file_id).revision)
        trashed = s.get(LibraryEntry, file_id).revision
    restored = client.post(
        f"{base}/{file_id}/restore", json={"expected_revision": trashed}, headers=auth()
    )
    assert restored.status_code == 400, restored.text
    purged = client.request(
        "DELETE",
        f"{base}/{file_id}",
        params={"recycle": "false", "confirmation": "确认删除"},
        json={"expected_revision": trashed},
        headers=auth(),
    )
    assert purged.status_code == 204, purged.text


@pytest.mark.integration
def test_versions_and_opened_file_carry_people_names(library):

    factory, owner, sid, _, client, auth = library
    model_id, artifact_id = _published(factory, owner)
    with factory.begin() as s:
        s.info["tenant_id"] = owner.tenant_id
        s.get(SpacePerson, (owner.tenant_id, "owner")).display_name = "负责人"
    base = f"/api/v1/spaces/{sid}/files"
    with factory.begin() as s:
        file = create_report(s, owner, sid, chart_doc(model_id, artifact_id), kind="chart")
        deploy(s, owner, file.id)
        created = {"id": file.id}
    listed = client.get(f"{base}/{created['id']}/versions", headers=auth()).json()
    assert [v["actor_name"] for v in listed] == ["负责人"]
    detail = client.get(f"{base}/{created['id']}/versions/1", headers=auth()).json()
    assert detail["actor_name"] == "负责人"
    opened = client.get(f"{base}/{created['id']}", headers=auth()).json()
    assert opened["created_by_name"] == opened["updated_by_name"] == "负责人"


@pytest.mark.integration
def test_folder_listing_carries_people_names(library):

    factory, owner, sid, _, client, auth = library
    with factory.begin() as s:
        s.info["tenant_id"] = owner.tenant_id
        s.get(SpacePerson, (owner.tenant_id, "owner")).display_name = "负责人"
    base = f"/api/v1/spaces/{sid}/files"
    created = client.post(base, json={"name": "目录", "kind": "folder"}, headers=auth())
    assert created.status_code == 201, created.text
    listed = client.get(f"{base}/folders", headers=auth()).json()
    folder = next(f for f in listed if f["id"] == created.json()["id"])
    assert folder["created_by_name"] == folder["updated_by_name"] == "负责人"


def dataapp_doc(html: str = "<h1>hi</h1>") -> dict:
    return {"kind": "dataapp", "binding": None, "config": {"html": html}}


@pytest.mark.integration
def test_dataapp_只存一份自包含_HTML_没有绑定(library):
    factory, owner, sid, *_ = library
    with factory.begin() as s:
        app = create_report(
            s, owner, sid, dataapp_doc("<script>1</script>"), kind="dataapp", name="小应用"
        )
        assert app.document.config == {"html": "<script>1</script>"}
        saved = deploy(s, owner, app.id, dataapp_doc("<p>2</p>"))
        assert saved.latest_version == 1 and saved.document.config["html"] == "<p>2</p>"


@pytest.mark.parametrize(
    ("doc", "match"),
    [
        ({"kind": "dataapp", "binding": None, "config": None}, "HTML"),
        ({"kind": "dataapp", "binding": None, "config": {"html": 1}}, "html"),
        ({"kind": "dataapp", "binding": None, "config": {"html": "x", "extra": 1}}, "extra"),
        ({"kind": "dataapp", "binding": None, "config": {"html": "x" * 1_500_001}}, "html"),
    ],
    ids=["无配置", "不是字符串", "多余字段", "过大"],
)
def test_dataapp_配置校验(doc, match):
    from pydantic import ValidationError

    from contracts.report_library import ReportDocument

    with pytest.raises(ValidationError, match=match):
        ReportDocument.model_validate(doc)


@pytest.mark.integration
def test_report_binding_uses_published_translations_instead_of_client_metadata(library):
    from db.models import CubeModelArtifact

    factory, owner, sid, *_ = library
    model_id, artifact_id = _published(factory, owner)
    with factory.begin() as s:
        artifact = s.get(CubeModelArtifact, artifact_id)
        artifact.definition = {
            **artifact.definition,
            "name": "发布名称",
            "localizations": {"en": {"name": "Published model"}},
            "member_localizations": {"main.amount": {"en": {"label": "Published amount"}}},
        }
        doc = chart_doc(model_id, artifact_id)
        doc["binding"]["model"]["localizations"] = {"en": {"name": "Forged client label"}}
        file = create_report(s, owner, sid, doc, kind="chart")
        assert file.document.binding.model.name == "发布名称"
        assert file.document.binding.model.localizations["en"].name == "Published model"
        assert "Forged client label" not in str(file.document)


def test_report_catalog_translations_follow_authorized_version_and_shared_reference(library):
    from contracts.report_library import ReportDerive, ReportShare
    from modules.governance import report_sharing as sharing

    factory, owner, sid, doc, *_ = library
    recipient = Principal(
        actor_type="user", actor_id="recipient", role="viewer", tenant_id=owner.tenant_id
    )
    pivot_doc = {
        **doc,
        "kind": "perspective",
        "config": {"plugin": "Datagrid"},
        "localizations": {"en": {"name": "Published name"}},
    }
    with factory.begin() as s:
        target = list_spaces(s, recipient)[0].id
        file = create_report(s, owner, sid, pivot_doc, kind="perspective")
        file = deploy(s, owner, file.id)
        sharing.share(
            s,
            owner,
            sid,
            file.id,
            ReportShare(expected_revision=file.revision, recipient_user_id="recipient"),
        )
        ref = sharing.derive(
            s,
            recipient,
            target,
            ReportDerive(source_space_id=sid, source_file_id=file.id, name="alias"),
        )
        assert (
            sharing.shared_with_space(s, recipient, target)[0].file.localizations["en"].name
            == "Published name"
        )
        assert (
            lib.list_items(s, recipient, target).items[0].localizations["en"].name
            == "Published name"
        )
        assert (
            lib.get_file(s, recipient, target, ref.id).localizations["en"].name == "Published name"
        )
        assert (
            lib.get_file(s, owner, sid, file.id, published=True).localizations["en"].name
            == "Published name"
        )

        sharing.revoke(
            s, owner, sid, file.id, target, lib.get_file(s, owner, sid, file.id).revision
        )
        assert lib.list_items(s, recipient, target).items[0].localizations == {}
        assert sharing.shared_with_space(s, recipient, target) == []


@pytest.mark.parametrize("can_draft", [True, False])
def test_catalog_batches_local_translation_projection_without_loading_documents(library, can_draft):
    factory, owner, sid, doc, *_ = library
    reader = Principal(
        actor_type="user", actor_id="reader", role="viewer", tenant_id=owner.tenant_id
    )
    with factory.begin() as s:
        s.get(Space, sid).kind = "team"
        s.add(SpaceMember(space_id=sid, user_id=reader.actor_id, actions=["reports.read"]))
        for index in range(3):
            doc["localizations"] = {"en": {"name": f"Published {index}"}}
            file = lib.create(
                s, owner, sid, LibraryCreate(name=f"report {index}", kind="graphic", document=doc)
            )
            deploy(s, owner, file.id)

    statements = []

    def capture(connection, cursor, statement, parameters, context, executemany):
        if statement.lstrip().startswith("SELECT"):
            statements.append(statement)

    with factory.begin() as s:
        connection = s.connection()
        event.listen(connection, "before_cursor_execute", capture)
        try:
            page = lib.list_items(s, owner if can_draft else reader, sid)
        finally:
            event.remove(connection, "before_cursor_execute", capture)

    assert [item.localizations["en"].name for item in page.items] == [
        f"Published {index}" for index in range(3)
    ]
    document_queries = [statement for statement in statements if ".document" in statement]
    assert len(document_queries) == 1
    assert "document[" in document_queries[0]


def _entry(sid, kind, name, document, **extra):

    return LibraryEntry(
        id=str(uuid4()),
        space_id=sid,
        name=name,
        kind=kind,
        created_by=extra.pop("created_by", "owner"),
        updated_by=extra.pop("updated_by", "owner"),
        document=document,
        **extra,
    )


def _chart_doc(chart_type, series=None, *, metrics=("m1",), dimensions=("d1",), view="main"):
    doc = cube_doc("model", "artifact", kind="chart")
    doc["binding"]["model"]["name"] = "估值模型"
    doc["binding"]["view_name"] = view
    doc["config"] = {
        "chartConfig": {
            "type": chart_type,
            "config": {"eChartsConfig": {"series": series or []}} if series is not None else {},
        },
        "metricQuery": {"metrics": list(metrics), "dimensions": list(dimensions)},
    }
    return doc


@pytest.mark.integration
def test_listing_carries_the_details_a_directory_needs(library):

    factory, owner, sid, doc, *_ = library
    with factory.begin() as s:
        s.info["tenant_id"] = owner.tenant_id
        other = Space(
            id=str(uuid4()),
            tenant_id=owner.tenant_id,
            name="别的空间",
            kind="team",
            owner_id="owner",
        )
        s.add(other)

        s.get(SpacePerson, (owner.tenant_id, "owner")).display_name = "负责人"
        s.flush()
        series = lambda *kinds, area=False: [  # noqa: E731
            {"type": k, **({"areaStyle": {}} if area and k == "line" else {})} for k in kinds
        ]
        charts = {
            "柱": _chart_doc("cartesian", series("bar"), metrics=("a", "b")),
            "线": _chart_doc("cartesian", series("line")),
            "面积": _chart_doc("cartesian", series("line", area=True)),
            "散点": _chart_doc("cartesian", series("scatter")),
            "组合": _chart_doc("cartesian", series("bar", "line")),
            "饼": _chart_doc("pie"),
            "表格": _chart_doc("table"),
            "数字": _chart_doc("big_number", dimensions=()),
        }
        rows = {name: _entry(sid, "chart", name, d) for name, d in charts.items()}
        graphic = _entry(sid, "graphic", "自由绘制", doc)
        dashboard = _entry(
            sid,
            "dashboard",
            "总览",
            {
                "kind": "dashboard",
                "binding": None,
                "config": {
                    "tiles": [
                        {"type": "markdown", "properties": {"content": "说明"}},
                        {"type": "saved_chart", "properties": {"savedChartUuid": rows["柱"].id}},
                        {"type": "saved_chart", "properties": {"savedChartUuid": rows["柱"].id}},
                        {"type": "saved_chart", "properties": {"savedChartUuid": rows["线"].id}},
                        {"type": "saved_chart", "properties": {"savedChartUuid": str(uuid4())}},
                    ]
                },
            },
        )
        s.add_all([*rows.values(), graphic, dashboard])
        s.flush()
        s.add(ReportShareGrant(file_id=rows["柱"].id, target_space_id=other.id, created_by="owner"))
        s.flush()

        page = lib.list_items(s, owner, sid, recursive=True)

    by_name = {i.name: i for i in page.items}
    assert {n: by_name[n].chart_type for n in charts} == {
        "柱": "bar",
        "线": "line",
        "面积": "area",
        "散点": "scatter",
        "组合": "mixed",
        "饼": "pie",
        "表格": "table",
        "数字": "big_number",
    }
    bar = by_name["柱"]
    assert (bar.metric_count, bar.dimension_count) == (2, 1)

    assert by_name["总览"].tile_count == 5
    assert [(r.kind, r.name) for r in by_name["总览"].references] == [
        ("chart", "柱"),
        ("chart", "线"),
    ]

    assert [(r.kind, r.name) for r in bar.references] == [("dashboard", "总览")]
    assert by_name["饼"].references == []

    assert bar.share_count == 1 and by_name["线"].share_count == 0
    assert bar.created_by_name == "负责人"
    assert by_name["线"].updated_by_name == "负责人"

    assert all(by_name[n].chart_type is None for n in ("自由绘制", "总览"))


@pytest.mark.integration
def test_viewers_see_the_published_details_not_the_draft(library):

    factory, owner, _, _, client, auth = library
    team = client.post(
        "/api/v1/spaces", headers=auth(scopes=("spaces.create",)), json={"name": "team"}
    ).json()
    sid = team["id"]
    client.get("/api/v1/spaces", headers=auth("reader"))
    client.put(f"/api/v1/spaces/{sid}/members/reader", headers=auth(), json={"actions": []})
    with factory.begin() as s:
        s.info["tenant_id"] = owner.tenant_id
        chart = _entry(
            sid,
            "chart",
            "图",
            _chart_doc("pie"),
            latest_version=1,
            published_version=1,
        )
        s.add(chart)
        s.flush()
        s.add(
            ReportRevision(
                file_id=chart.id,
                version=1,
                document=_chart_doc("cartesian", [{"type": "bar"}]),
                note="",
                actor_id="owner",
                reason="publish",
            )
        )
        s.flush()
        reader = Principal(
            actor_type="user", actor_id="reader", role="viewer", tenant_id=owner.tenant_id
        )
        as_editor = lib.list_items(s, owner, sid).items[0]
        as_viewer = lib.list_items(s, reader, sid).items[0]
    assert as_editor.chart_type == "pie"
    assert as_viewer.chart_type == "bar"
    assert as_editor.share_count == 0
    assert as_viewer.share_count is None
