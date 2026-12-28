from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from contracts.errors import ForbiddenError, InvalidQueryError, InvalidRequestError, UpstreamError
from contracts.query import NativeQueryRequest, NativeQueryResult
from modules.cube_gateway import execution, versions
from modules.cube_gateway.registry import Artifact


@pytest.fixture(autouse=True)
def _cluster(monkeypatch):

    monkeypatch.setattr(execution.cluster, "query_urls", lambda session, fallback: ["http://cube"])
    monkeypatch.setattr(execution.cluster, "instance_version", lambda session, url: "1.7.8")


def _request(**updates):
    values = {
        "model_id": "valuation",
        "view": "report",
        "query": {
            "measures": ["report.revenue"],
            "dimensions": ["report.region"],
            "limit": 1,
        },
    }
    values.update(updates)
    return NativeQueryRequest.model_validate(values)


def _pick(statement, records, bindings, *, otherwise, model_id="valuation"):

    if statement.column_descriptions[0].get("entity") is not execution.CubeModelArtifact:
        return otherwise
    return next(
        (
            item.id
            for item in records
            if item.definition.get("semantic_model") == model_id
            and item.definition.get("snapshots") == bindings
        ),
        None,
    )


def _artifact():
    snapshots = {"fact": {"dataset_id": "dataset", "version": "v1", "snapshot_id": "a" * 64}}
    return Artifact(
        "artifact",
        "revision",
        "dataset",
        "v1",
        {"semantic_model": "valuation", "snapshots": snapshots},
        {"views": [{"name": "report"}]},
        "model-key",
        "b" * 64,
    )


def _trusted_session():
    return SimpleNamespace(
        info={
            "cube_identity": {
                "tenant": "default",
                "actor": "analyst",
                "groups": ["viewer"],
                "spaces": [],
            }
        },
        get=lambda *args, **kwargs: None,
    )


def _published_session(monkeypatch, artifact, release_timezone=None):

    model = SimpleNamespace(
        tenant_id="default",
        published_release_id="release-current",
        space_id=None,
        current_snapshot_set_id=artifact.snapshot_set_id,
    )
    release = SimpleNamespace(
        id="release-current",
        model_id="valuation",
        artifact_id=artifact.id,
        model_key=artifact.compilation_key,
        snapshot_set_id=artifact.snapshot_set_id,
        cube_metadata={"cubes": []},
        timezone=release_timezone,
    )
    snapshot_set = SimpleNamespace(tenant_id="default", bindings=artifact.definition["snapshots"])
    asset = SimpleNamespace(tenant_id="default", space_id=None)
    record = SimpleNamespace(
        id=artifact.id,
        model_key=artifact.compilation_key,
        snapshot_set_id=artifact.snapshot_set_id,
        definition=artifact.definition,
    )

    class Session:
        info = {"tenant_id": "default", **_trusted_session().info}

        def get(self, kind, identity, **kwargs):
            return {
                execution.SemanticModel: model,
                execution.CubeSnapshotSet: snapshot_set,
                execution.TableAsset: asset,
            }.get(kind)

        def scalar(self, statement):
            return _pick(statement, [record], snapshot_set.bindings, otherwise=release)

        def scalars(self, statement):
            return [record]

    monkeypatch.setattr(execution.registry, "fetch", lambda session, artifact_id: artifact)
    return Session()


@pytest.mark.parametrize("release_timezone", ["Asia/Shanghai", None])
def test_resolve_uses_current_release_and_snapshot_set(monkeypatch, release_timezone):
    artifact = _artifact()
    session = _published_session(monkeypatch, artifact, release_timezone)
    resolved, metadata, release_id, snapshot_set_id, timezone = execution.resolve(
        session, _request(), None
    )
    assert resolved == artifact
    assert metadata == {"cubes": []}
    assert (release_id, snapshot_set_id) == ("release-current", artifact.snapshot_set_id)
    assert timezone == (release_timezone or "UTC")


@pytest.mark.parametrize("view", ["fact", "draft_only"])
def test_query_cannot_bypass_the_published_views(monkeypatch, view):

    artifact = Artifact(
        "artifact",
        "revision",
        "dataset",
        "v1",
        _artifact().definition,
        {"views": [{"name": "report"}, {"name": "draft_only", "public": False}]},
        "model-key",
        "b" * 64,
    )
    session = _published_session(monkeypatch, artifact)
    monkeypatch.setattr(execution.version_references, "renew", Mock())
    metadata = {
        "cubes": [
            {"name": name, "measures": [{"name": f"{name}.secret"}], "dimensions": []}
            for name in ("report", "fact", "draft_only")
        ]
    }
    reached = []

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return metadata

        def load_response(self, query, context):
            reached.append(query)
            return {"data": [{f"{view}.secret": "1"}], "annotation": {}}

        def compile_sql(self, query, context):
            reached.append(query)
            return "SELECT 1", []

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )
    request = _request(view=view, query={"measures": [f"{view}.secret"], "limit": 1})
    for call in (execution.run, execution.compile):
        with pytest.raises(InvalidQueryError, match="语义视图"):
            call(service, session, request)
    assert reached == []


def test_resolve_rejects_cursor_identity_change():
    with pytest.raises(InvalidRequestError):
        execution.resolve(
            SimpleNamespace(),
            _request(release_id="other"),
            {"release": "release-current", "snapshot_set": "b" * 64},
        )


def test_run_preserves_cube_payload_and_pages(monkeypatch):
    artifact = _artifact()
    artifact.definition["member_localizations"] = {
        "report.revenue": {"en": {"label": "Revenue"}},
        "report.secret": {"en": {"label": "PRIVATE LABEL"}},
    }
    metadata = {
        "cubes": [
            {
                "name": "report",
                "measures": [{"name": "report.revenue"}],
                "dimensions": [{"name": "report.region"}],
            }
        ]
    }
    resolve = Mock(
        return_value=(
            artifact,
            metadata,
            "release-current",
            artifact.snapshot_set_id,
            "Asia/Shanghai",
        )
    )
    acquire = Mock()
    monkeypatch.setattr(execution, "resolve", resolve)
    monkeypatch.setattr(execution.version_references, "renew", acquire)
    calls = []
    responses = [
        {
            "data": [
                {"report.region": "CN", "report.revenue": "9007199254740993.123456"},
                {"report.region": "US", "report.revenue": "2.000000"},
            ],
            "annotation": {"measures": {"report.revenue": {"type": "number"}}},
        },
        {
            "data": [{"report.region": "US", "report.revenue": "2.000000"}],
            "annotation": {"measures": {"report.revenue": {"type": "number"}}},
        },
    ]

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return metadata

        def load_response(self, query, context):
            calls.append((query, context))
            return responses.pop(0)

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"],
            cube_api_secret="s" * 40,
            cube_timeout_seconds=10,
        )
    )
    session = _trusted_session()
    first = execution.run(service, session, _request())
    assert first.data[0]["report.revenue"] == "9007199254740993.123456"
    assert first.annotation["measures"]["report.revenue"]["type"] == "number"
    assert (
        first.annotation["measures"]["report.revenue"]["localizations"]["en"]["label"] == "Revenue"
    )
    table = execution.table_result(first, _request())
    assert table.columns[1].localizations["en"].label == "Revenue"
    assert table.columns[1].name == "revenue"
    assert "PRIVATE LABEL" not in str(first.annotation)
    assert first.next_cursor
    assert calls[0][0]["order"] == [["report.region", "asc"]]
    assert calls[0][0]["limit"] == 2
    assert calls[0][0]["offset"] == 0
    assert calls[0][0]["timezone"] == "Asia/Shanghai"

    second = execution.run(service, session, _request(cursor=first.next_cursor))
    assert second.next_cursor is None
    assert calls[1][0]["offset"] == 1
    assert resolve.call_args.args[2]["release"] == "release-current"
    assert acquire.call_count == 2
    assert calls[0][1]["actor"] == "analyst"
    assert calls[0][1]["tenant"] == "default"
    assert calls[0][1]["groups"] == ["viewer"]


def test_query_offset_timezone_and_total_reach_cube(monkeypatch):

    artifact = _artifact()
    metadata = {
        "cubes": [
            {
                "name": "report",
                "measures": [{"name": "report.revenue"}],
                "dimensions": [{"name": "report.region"}],
            }
        ]
    }
    monkeypatch.setattr(
        execution,
        "resolve",
        Mock(return_value=(artifact, metadata, "r1", artifact.snapshot_set_id, "Asia/Shanghai")),
    )
    monkeypatch.setattr(execution.version_references, "renew", Mock())
    calls = []

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return metadata

        def load_response(self, query, context):
            calls.append(query)
            return {
                "data": [{"report.region": "CN"}, {"report.region": "US"}],
                "annotation": {"measures": {}},
                "total": 42,
            }

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )
    session = _trusted_session()
    request = _request(
        query={
            "measures": ["report.revenue"],
            "dimensions": ["report.region"],
            "limit": 1,
            "offset": 5,
            "timezone": "America/New_York",
            "total": True,
        }
    )
    result = execution.run(service, session, request)
    assert calls[0]["offset"] == 5
    assert calls[0]["timezone"] == "America/New_York"
    assert calls[0]["total"] is True
    assert result.total == 42
    execution.run(service, session, request.model_copy(update={"cursor": result.next_cursor}))
    assert calls[1]["offset"] == 6


def test_sql_preview_uses_published_timezone(monkeypatch):
    artifact = _artifact()
    metadata = {
        "cubes": [
            {
                "name": "report",
                "measures": [{"name": "report.revenue"}],
                "dimensions": [{"name": "report.region"}],
            }
        ]
    }
    monkeypatch.setattr(
        execution,
        "resolve",
        Mock(
            return_value=(
                artifact,
                metadata,
                "release-current",
                artifact.snapshot_set_id,
                "America/New_York",
            )
        ),
    )
    queries = []

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return metadata

        def compile_sql(self, query, context):
            queries.append(query)
            return "SELECT 1", []

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )
    assert execution.compile(service, _trusted_session(), _request()).sql == "SELECT 1"
    assert queries[0]["timezone"] == "America/New_York"


def test_run_rejects_missing_annotation(monkeypatch):
    artifact = _artifact()
    monkeypatch.setattr(
        execution,
        "resolve",
        Mock(
            return_value=(
                artifact,
                {
                    "cubes": [
                        {
                            "name": "report",
                            "measures": [{"name": "report.revenue"}],
                            "dimensions": [{"name": "report.region"}],
                        }
                    ]
                },
                "release-current",
                artifact.snapshot_set_id,
                "UTC",
            )
        ),
    )
    monkeypatch.setattr(execution.version_references, "renew", Mock())

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return {
                "cubes": [
                    {
                        "name": "report",
                        "measures": [{"name": "report.revenue"}],
                        "dimensions": [{"name": "report.region"}],
                    }
                ]
            }

        def load_response(self, query, context):
            return {"data": []}

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"],
            cube_api_secret="s" * 40,
            cube_timeout_seconds=10,
        )
    )
    with pytest.raises(UpstreamError, match="annotation"):
        execution.run(
            service,
            _trusted_session(),
            _request(),
        )


def test_run_authorizes_members_with_current_cube_metadata(monkeypatch):
    artifact = _artifact()
    stored = {
        "cubes": [
            {
                "name": "report",
                "measures": [{"name": "report.secret", "isVisible": True}],
                "dimensions": [],
            }
        ]
    }
    current = {"cubes": [{"name": "report", "measures": [], "dimensions": []}]}
    monkeypatch.setattr(
        execution,
        "resolve",
        Mock(return_value=(artifact, stored, "release-current", artifact.snapshot_set_id, "UTC")),
    )
    monkeypatch.setattr(execution.version_references, "renew", Mock())

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return current

        def load_response(self, query, context):
            raise AssertionError("unauthorized query reached Cube load")

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"],
            cube_api_secret="s" * 40,
            cube_timeout_seconds=10,
        )
    )
    request = _request(query={"measures": ["report.secret"], "limit": 1})

    with pytest.raises(InvalidQueryError, match="未授权"):
        execution.run(service, _trusted_session(), request)


def test_resolve_rejects_incompatible_snapshot_set(monkeypatch):
    artifact = _artifact()
    model = SimpleNamespace(
        tenant_id="default",
        published_release_id="release-current",
        space_id=None,
        current_snapshot_set_id=artifact.snapshot_set_id,
    )
    release = SimpleNamespace(
        artifact_id=artifact.id,
        model_key=artifact.compilation_key,
        snapshot_set_id=artifact.snapshot_set_id,
        cube_metadata={},
    )
    snapshot_set = SimpleNamespace(tenant_id="default", bindings=artifact.definition["snapshots"])

    class Session:
        info = {"tenant_id": "default"}

        def get(self, kind, identity, **kwargs):
            return model if kind is execution.SemanticModel else snapshot_set

        def scalar(self, statement):
            return _pick(statement, [], snapshot_set.bindings, otherwise=release)

        def scalars(self, statement):
            return []

    with pytest.raises(InvalidQueryError, match="结构不兼容"):
        execution.resolve(Session(), _request(), None)


def test_resolve_rejects_dataset_outside_principal_spaces(monkeypatch):
    artifact = _artifact()
    model = SimpleNamespace(
        tenant_id="default",
        published_release_id="release-current",
        space_id=None,
        current_snapshot_set_id=artifact.snapshot_set_id,
    )
    release = SimpleNamespace(
        artifact_id=artifact.id,
        model_key=artifact.compilation_key,
        snapshot_set_id=artifact.snapshot_set_id,
        cube_metadata={"cubes": []},
    )
    snapshot_set = SimpleNamespace(tenant_id="default", bindings=artifact.definition["snapshots"])
    record = SimpleNamespace(
        id=artifact.id,
        model_key=artifact.compilation_key,
        snapshot_set_id=artifact.snapshot_set_id,
        definition=artifact.definition,
    )
    asset = SimpleNamespace(tenant_id="default", space_id="finance-private")

    class Session:
        info = {
            "tenant_id": "default",
            "cube_identity": {
                "tenant": "default",
                "actor": "outsider",
                "groups": ["viewer"],
                "spaces": [],
            },
        }

        def get(self, kind, identity, **kwargs):
            return {
                execution.SemanticModel: model,
                execution.CubeSnapshotSet: snapshot_set,
                execution.TableAsset: asset,
            }.get(kind)

        def scalar(self, statement):
            return _pick(statement, [record], snapshot_set.bindings, otherwise=release)

        def scalars(self, statement):
            return [record]

    monkeypatch.setattr(execution.registry, "fetch", lambda session, artifact_id: artifact)
    with pytest.raises(InvalidQueryError, match="不可访问"):
        execution.resolve(Session(), _request(), None)


def test_resolve_rejects_model_outside_principal_spaces(monkeypatch):

    artifact = _artifact()
    model = SimpleNamespace(
        tenant_id="default",
        published_release_id="release-current",
        space_id="finance-private",
        current_snapshot_set_id=artifact.snapshot_set_id,
    )

    class Session:
        info = {"tenant_id": "default", **_trusted_session().info}

        def get(self, kind, identity, **kwargs):
            return {execution.SemanticModel: model}.get(kind)

    with pytest.raises(InvalidQueryError, match="尚未发布或不可访问"):
        execution.resolve(Session(), _request(), None)


def test_sql_connection_uses_the_same_identity_and_snapshot_as_json_api(monkeypatch):

    artifact = _artifact()
    session = _published_session(monkeypatch, artifact)
    context, artifact_id = execution.sql_connection_context(session, "valuation")
    assert artifact_id == artifact.id
    assert context == execution._context(session, artifact)
    assert context["snapshots"] == {"fact": "a" * 64} and context["actor"] == "analyst"


def test_sql_connection_rejects_model_outside_principal_spaces():
    model = SimpleNamespace(
        tenant_id="default",
        published_release_id="release-current",
        space_id="finance-private",
        current_snapshot_set_id="b" * 64,
    )

    class Session:
        info = {"tenant_id": "default", **_trusted_session().info}

        def get(self, kind, identity, **kwargs):
            return {execution.SemanticModel: model}.get(kind)

    with pytest.raises(InvalidQueryError, match="尚未发布或不可访问"):
        execution.sql_connection_context(Session(), "valuation")


def test_sql_query_renews_the_same_snapshot_reference_as_json_api(monkeypatch):
    artifact = _artifact()
    acquire = Mock()
    monkeypatch.setattr(execution.registry, "fetch", lambda session, artifact_id: artifact)
    monkeypatch.setattr(execution.version_references, "renew", acquire)
    execution.pin_sql_snapshots(object(), artifact.id)
    acquire.assert_called_once()
    assert acquire.call_args.args[1] == [("dataset", "v1")]
    assert acquire.call_args.kwargs == {
        "kind": "query",
        "owner_id": artifact.id,
        "ttl_seconds": 86400,
    }


def test_export_table_result_keeps_number_as_text():
    request = _request()
    result = execution.table_result(
        NativeQueryResult(
            data=[{"report.region": "CN", "report.revenue": "9007199254740993.123456"}],
            annotation={
                "dimensions": {"report.region": {"type": "string"}},
                "measures": {"report.revenue": {"type": "number"}},
            },
            release_id="release-current",
            snapshot_set_id="b" * 64,
        ),
        request,
    )
    assert result.rows == [["CN", "9007199254740993.123456"]]
    assert result.columns[1].type == "string"


def test_published_models_use_current_policy_filtered_metadata(monkeypatch):
    artifact = _artifact()
    artifact.definition["native"] = {
        "cubes": [
            {
                "name": "report",
                "measures": [{"name": "allowed", "type": "sum", "sql": "{CUBE}.amount"}],
                "dimensions": [],
            }
        ],
        "views": [{"name": "report", "cubes": [{"join_path": "report", "includes": "*"}]}],
    }
    model = SimpleNamespace(
        id="valuation",
        tenant_id="default",
        draft={"name": "Valuation"},
        published_release_id="release-current",
        space_id=None,
    )
    release = SimpleNamespace(
        id="release-current",
        artifact_id=artifact.id,
        semantic_revision=artifact.semantic_revision,
        timezone="Asia/Shanghai",
    )
    asset = SimpleNamespace(tenant_id="default", space_id=None)

    class Session:
        info = {"tenant_id": "default", **_trusted_session().info}

        def scalars(self, statement):
            return [model]

        def scalar(self, statement):
            return release

        def get(self, kind, identity, **kwargs):
            return {
                execution.SemanticModelRelease: release,
                execution.TableAsset: asset,
            }.get(kind)

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return {
                "cubes": [
                    {
                        "name": "report",
                        "measures": [{"name": "report.allowed", "type": "number"}],
                        "dimensions": [],
                    }
                ]
            }

    monkeypatch.setattr(execution.registry, "fetch", lambda session, artifact_id: artifact)
    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"],
            cube_api_secret="s" * 40,
            cube_timeout_seconds=10,
        )
    )

    result = execution.published_models(service, Session())

    assert result[0].members[0].measures[0].name == "allowed"

    assert result[0].members[0].measures[0].sql == ""

    assert result[0].timezone == "Asia/Shanghai"


def test_published_models_fetch_cube_metadata_concurrently(monkeypatch):

    import threading

    from core.logging import request_id_var

    artifact = _artifact()
    artifact.definition["native"] = {
        "cubes": [
            {
                "name": "report",
                "measures": [{"name": "allowed", "type": "sum", "sql": "{CUBE}.amount"}],
                "dimensions": [],
            }
        ],
        "views": [{"name": "report", "cubes": [{"join_path": "report", "includes": "*"}]}],
    }
    models = [
        SimpleNamespace(
            id=f"m{n}",
            tenant_id="default",
            draft={"name": f"M{n}"},
            published_release_id="release-current",
            space_id=None,
        )
        for n in range(3)
    ]
    release = SimpleNamespace(
        id="release-current",
        artifact_id=artifact.id,
        semantic_revision=artifact.semantic_revision,
        timezone="UTC",
    )

    class Session:
        info = {"tenant_id": "default", **_trusted_session().info}

        def scalars(self, statement):
            return models

        def scalar(self, statement):
            return release

        def get(self, kind, identity, **kwargs):

            return {execution.SemanticModelRelease: release, execution.TableAsset: asset}.get(kind)

    asset = SimpleNamespace(tenant_id="default", space_id=None)
    barrier = threading.Barrier(3, timeout=5)
    seen_request_ids: list[str | None] = []

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            seen_request_ids.append(request_id_var.get())
            barrier.wait()
            return {
                "cubes": [
                    {
                        "name": "report",
                        "measures": [{"name": "report.allowed", "type": "number"}],
                        "dimensions": [],
                    }
                ]
            }

    monkeypatch.setattr(execution.registry, "fetch", lambda session, artifact_id: artifact)
    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )

    token = request_id_var.set("req-460")
    try:
        result = execution.published_models(service, Session())
    finally:
        request_id_var.reset(token)

    assert [item.id for item in result] == ["m0", "m1", "m2"]

    assert seen_request_ids == ["req-460"] * 3


def test_published_models_fail_fast_and_cancel_queued(monkeypatch):

    import threading
    import time

    artifact = _artifact()
    models = [
        SimpleNamespace(
            id=f"m{n}",
            tenant_id="default",
            draft={"name": f"M{n}"},
            published_release_id="release-current",
            space_id=None,
        )
        for n in range(8)
    ]
    release = SimpleNamespace(
        id="release-current",
        artifact_id=artifact.id,
        semantic_revision=artifact.semantic_revision,
        timezone="UTC",
    )
    asset = SimpleNamespace(tenant_id="default", space_id=None)

    class Session:
        info = {"tenant_id": "default", **_trusted_session().info}

        def scalars(self, statement):
            return models

        def scalar(self, statement):
            return release

        def get(self, kind, identity, **kwargs):
            return {execution.SemanticModelRelease: release, execution.TableAsset: asset}.get(kind)

    gate = threading.Event()
    called: list[int] = []

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            called.append(context["n"])
            if context["n"] == 0:
                self.instance = "cube-b"
                raise RuntimeError("cube down")
            gate.wait(5)
            return {"cubes": []}

    contexts = iter(range(8))
    monkeypatch.setattr(execution, "_context", lambda session, artifact: {"n": next(contexts)})
    monkeypatch.setattr(execution.registry, "fetch", lambda session, artifact_id: artifact)
    monkeypatch.setattr(execution, "CubeClient", Client)
    logged: list = []
    monkeypatch.setattr(
        execution.query_log, "_write", lambda session, record, *args: logged.append(record)
    )
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )

    started = time.monotonic()
    try:
        with pytest.raises(RuntimeError, match="cube down"):
            execution.published_models(service, Session())
        elapsed = time.monotonic() - started
    finally:
        gate.set()
    assert elapsed < 2
    assert not {5, 6, 7} & set(called)
    assert logged[0].instance == "cube-b"


@pytest.mark.parametrize("hidden", ["model_space", "dataset_space"])
def test_published_models_skip_unreachable_ones_instead_of_failing(monkeypatch, hidden):

    mine_artifact = _artifact()
    other_artifact = Artifact(
        "artifact-other",
        "revision",
        "dataset",
        "v1",
        {
            "semantic_model": "other",
            "snapshots": {"fact": {"dataset_id": "private-ds", "version": "v1"}},
        },
        {"views": [{"name": "report"}]},
        "model-key",
        "c" * 64,
    )
    artifacts = {mine_artifact.id: mine_artifact, other_artifact.id: other_artifact}

    def row(model_id, space_id):
        return SimpleNamespace(
            id=model_id,
            tenant_id="default",
            draft={"name": model_id},
            published_release_id=f"release-{model_id}",
            space_id=space_id,
        )

    models = [
        row("other", "finance-private" if hidden == "model_space" else None),
        row("valuation", None),
    ]
    releases = {
        "other": SimpleNamespace(
            id="release-other",
            artifact_id=other_artifact.id,
            semantic_revision="r",
            timezone="UTC",
        ),
        "valuation": SimpleNamespace(
            id="release-valuation",
            artifact_id=mine_artifact.id,
            semantic_revision="r",
            timezone="UTC",
        ),
    }

    class Session:
        info = {"tenant_id": "default", **_trusted_session().info}
        current = None

        def scalars(self, statement):
            for model in models:
                self.current = model.id
                yield model

        def scalar(self, statement):
            return releases[self.current]

        def get(self, kind, identity, **kwargs):
            if kind is execution.TableAsset:
                private = identity == "private-ds" and hidden == "dataset_space"
                return SimpleNamespace(
                    tenant_id="default", space_id="finance-private" if private else None
                )
            return None

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return {"cubes": [{"name": "report", "measures": [], "dimensions": []}]}

    monkeypatch.setattr(execution.registry, "fetch", lambda session, aid: artifacts[aid])
    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )

    result = execution.published_models(service, Session())

    assert [m.id for m in result] == ["valuation"]


def _metadata_fixture(monkeypatch, *, snapshot_available=True):
    artifact = _artifact()

    artifact.definition["native"] = {
        "cubes": [
            {
                "name": "report",
                "measures": [
                    {"name": "allowed", "type": "sum", "sql": "{CUBE}.amount"},
                    {"name": "secret", "type": "sum", "sql": "{CUBE}.secret"},
                ],
                "dimensions": [{"name": "region", "type": "string", "sql": "{CUBE}.region"}],
            }
        ],
        "views": [{"name": "report", "cubes": [{"join_path": "report", "includes": "*"}]}],
    }
    snapshot_set_id = artifact.snapshot_set_id if snapshot_available else None
    if not snapshot_available:
        artifact.definition["snapshots"]["fact"].pop("snapshot_id")
    model = SimpleNamespace(
        id="valuation",
        tenant_id="default",
        draft={"name": "Valuation"},
        published_release_id="release-current",
        space_id=None,
        current_snapshot_set_id=snapshot_set_id,
    )
    release = SimpleNamespace(
        id="release-current",
        model_id="valuation",
        artifact_id=artifact.id,
        model_key=artifact.compilation_key,
        snapshot_set_id=snapshot_set_id,
        semantic_revision=artifact.semantic_revision,
        timezone=None,
        cube_metadata={"cubes": [{"name": "report", "measures": [{"name": "report.secret"}]}]},
    )
    snapshot_set = SimpleNamespace(tenant_id="default", bindings=artifact.definition["snapshots"])
    record = SimpleNamespace(
        id=artifact.id,
        model_key=artifact.compilation_key,
        snapshot_set_id=artifact.snapshot_set_id,
        definition=artifact.definition,
    )
    asset = SimpleNamespace(tenant_id="default", space_id=None)

    class Session:
        def __init__(self):
            self.info = {"tenant_id": "default", **_trusted_session().info}
            self.resources = {
                execution.SemanticModel: model,
                execution.CubeSnapshotSet: snapshot_set if snapshot_available else None,
                execution.TableAsset: asset,
            }

        def get(self, kind, identity, **kwargs):
            if kind is execution.CubeSnapshotSet and identity != snapshot_set_id:
                return None
            return self.resources.get(kind)

        def scalar(self, statement):
            if statement.column_descriptions[0].get("entity") is execution.CubeModelArtifact:
                return _pick(
                    statement, [record], snapshot_set.bindings, otherwise=None, model_id=model.id
                )
            params = statement.compile().params.values()
            return release if release.id in params and model.id in params else None

        def scalars(self, statement):
            return [record]

    contexts = []

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            contexts.append(context)
            return {
                "cubes": [
                    {
                        "name": "report",
                        "measures": [{"name": "report.allowed", "type": "number"}],
                        "dimensions": [{"name": "report.region", "type": "string"}],
                    }
                ]
            }

    monkeypatch.setattr(execution.registry, "fetch", lambda session, artifact_id: artifact)
    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"],
            cube_api_secret="s" * 40,
            cube_timeout_seconds=10,
        )
    )
    return SimpleNamespace(
        artifact=artifact,
        service=service,
        session=Session(),
        model=model,
        release=release,
        asset=asset,
        snapshot_set=snapshot_set,
        snapshot_record=record,
        contexts=contexts,
    )


@pytest.mark.parametrize("snapshot_available", [True, False])
@pytest.mark.parametrize("release_id", [None, "release-current"])
@pytest.mark.parametrize("space_id", [None, "demo-sales", "demo-finance"])
def test_model_metadata_returns_policy_filtered_members_and_fixed_identity(
    monkeypatch, snapshot_available, release_id, space_id
):
    env = _metadata_fixture(monkeypatch, snapshot_available=snapshot_available)
    env.model.space_id = space_id
    env.session.info["cube_identity"]["spaces"] = [space_id] if space_id else []
    authorize = Mock()
    env.session.info["authorize_model_use"] = authorize
    result = execution.model_metadata(
        env.service, env.session, "valuation", view="report", release_id=release_id
    )

    assert result.snapshot_set_id == ("b" * 64 if snapshot_available else None)
    assert result.model_dump()["snapshot_set_id"] == result.snapshot_set_id
    assert result.release_id == "release-current"
    assert result.space_id == space_id
    authorize.assert_called_once_with(env.session, "valuation")
    assert [member.name for member in result.members[0].measures] == ["allowed"]
    assert result.members[0].measures[0].sql == "{CUBE}.amount"
    assert result.members[0].dimensions[0].sql == "{CUBE}.region"
    assert env.contexts[0]["groups"] == ["viewer"]
    assert env.contexts[0]["actor"] == "analyst"
    assert result.timezone == "UTC"


@pytest.mark.parametrize(
    "restriction",
    [
        "model_tenant",
        "model_space",
        "model_permission",
        "source_tenant",
        "source_space",
        "source_missing",
    ],
)
def test_metadata_without_snapshots_preserves_model_and_source_access(monkeypatch, restriction):
    env = _metadata_fixture(monkeypatch, snapshot_available=False)
    expected_error = InvalidQueryError
    if restriction == "model_tenant":
        env.model.tenant_id = "other-tenant"
    elif restriction == "model_space":
        env.model.space_id = "foreign-space"
    elif restriction == "model_permission":

        def deny_model(session, model_id):
            raise ForbiddenError("无权使用模型")

        env.session.info["authorize_model_use"] = deny_model
        expected_error = ForbiddenError
    elif restriction == "source_tenant":
        env.asset.tenant_id = "other-tenant"
    elif restriction == "source_space":
        env.asset.space_id = "foreign-space"
    else:
        env.session.resources[execution.TableAsset] = None

    with pytest.raises(expected_error):
        execution.model_metadata(env.service, env.session, "valuation", view="report")
    assert env.contexts == []


@pytest.mark.parametrize("snapshot_available", [True, False])
def test_metadata_rejects_missing_explicit_snapshot_instead_of_using_release(
    monkeypatch, snapshot_available
):
    env = _metadata_fixture(monkeypatch, snapshot_available=snapshot_available)
    with pytest.raises(InvalidQueryError, match="快照集合不存在或不可访问"):
        execution.model_metadata(
            env.service, env.session, "valuation", view="report", snapshot_set_id="c" * 64
        )
    assert env.contexts == []


@pytest.mark.parametrize("snapshot_available", [True, False])
def test_metadata_rejects_missing_explicit_release(monkeypatch, snapshot_available):
    env = _metadata_fixture(monkeypatch, snapshot_available=snapshot_available)
    with pytest.raises(InvalidQueryError, match="发布版本不存在或不属于该模型"):
        execution.model_metadata(
            env.service, env.session, "valuation", view="report", release_id="unknown"
        )
    assert env.contexts == []


@pytest.mark.parametrize("restriction", ["snapshot_tenant", "snapshot_incompatible"])
def test_metadata_preserves_existing_snapshot_validation(monkeypatch, restriction):
    env = _metadata_fixture(monkeypatch)
    if restriction == "snapshot_tenant":
        env.snapshot_set.tenant_id = "other-tenant"
    else:
        env.snapshot_record.definition = {**env.artifact.definition, "snapshots": {}}

    with pytest.raises(InvalidQueryError):
        execution.model_metadata(env.service, env.session, "valuation", view="report")
    assert env.contexts == []


@pytest.mark.parametrize("operation", [execution.run, execution.compile, execution.freeze])
def test_metadata_only_model_remains_unavailable_for_query_execution(monkeypatch, operation):
    env = _metadata_fixture(monkeypatch, snapshot_available=False)
    with pytest.raises(InvalidQueryError, match="缺少可查询的快照集合"):
        operation(env.service, env.session, _request())
    assert env.contexts == []


@pytest.mark.parametrize("status", [400, 500, 200])
def test_model_validation_sees_cube_compile_error_but_queries_do_not(status):

    import httpx

    from modules.cube_gateway.client import CubeClient

    compile_error = "Compile errors:\norders cube: " + "x" * 600
    transport = httpx.MockTransport(
        lambda request: httpx.Response(status, json={"error": compile_error})
    )
    client = CubeClient("http://cube", "s" * 40, transport=transport)
    with pytest.raises(UpstreamError) as validation:
        client.meta({"kind": "cube-query"}, detail=True)
    assert "Compile errors:\norders cube: xxx" in validation.value.message
    assert len(validation.value.message) < 540
    with pytest.raises(UpstreamError) as query:
        client.meta({"kind": "cube-query"})
    assert "Compile errors" not in query.value.message


_OVERLAY_MODEL = {
    "cubes": [
        {
            "name": "fact",
            "sql": "SELECT 1",
            "dimensions": [
                {"name": "id", "sql": "id", "type": "number", "primary_key": True},
                {"name": "region", "sql": "{CUBE}.region", "type": "string"},
                {"name": "day", "sql": "{CUBE}.day", "type": "time"},
            ],
            "measures": [{"name": "revenue", "sql": "{CUBE}.revenue", "type": "sum"}],
        }
    ],
    "views": [
        {
            "name": "report",
            "cubes": [{"join_path": "fact", "includes": ["region", "day", "revenue"]}],
        }
    ],
}
_OVERLAY = {"measures": [{"name": "x_regions", "aggregation": "count_distinct", "base": "region"}]}


def _overlay_run(monkeypatch, request):
    base = Artifact(
        "artifact",
        "revision",
        "dataset",
        "v1",
        _artifact().definition,
        _OVERLAY_MODEL,
        "k" * 64,
        "b" * 64,
    )
    monkeypatch.setattr(
        execution,
        "resolve",
        Mock(return_value=(base, {}, "release-current", base.snapshot_set_id, "UTC")),
    )
    acquire, persist = Mock(), Mock()
    monkeypatch.setattr(execution.version_references, "renew", acquire)
    monkeypatch.setattr(execution.registry, "persist", persist)
    calls = []

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return {
                "cubes": [
                    {
                        "name": "report",
                        "measures": [{"name": "report.revenue"}, {"name": "report.x_regions"}],
                        "dimensions": [{"name": "report.region"}, {"name": "report.day"}],
                    }
                ]
            }

        def load_response(self, query, context):
            calls.append((query, context))
            return {"data": [], "annotation": {}}

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )
    execution.run(service, _trusted_session(), request)
    return base, persist, acquire, calls


def test_overlay_request_persists_and_queries_overlay_model(monkeypatch):
    request = _request(
        query={"measures": ["report.x_regions"], "dimensions": ["report.region"], "limit": 1},
        overlay=_OVERLAY,
    )
    base, persist, acquire, calls = _overlay_run(monkeypatch, request)
    [(_, overlay_artifact)] = [c.args for c in persist.call_args_list]
    assert overlay_artifact.model_key != base.model_key
    assert overlay_artifact.definition["base_artifact"] == base.id
    assert calls[0][1]["model"] == overlay_artifact.compilation_key
    assert acquire.call_args.kwargs["owner_id"] == overlay_artifact.id


def test_same_overlay_twice_is_one_artifact(monkeypatch):
    request = _request(
        query={"measures": ["report.x_regions"], "dimensions": ["report.region"], "limit": 1},
        overlay=_OVERLAY,
    )
    _, first, _, _ = _overlay_run(monkeypatch, request)
    _, second, _, _ = _overlay_run(monkeypatch, request)
    assert first.call_args.args[1].id == second.call_args.args[1].id


def test_request_without_overlay_is_unchanged(monkeypatch):
    request = _request(
        query={"measures": ["report.revenue"], "dimensions": ["report.region"], "limit": 1}
    )
    base, persist, _, calls = _overlay_run(monkeypatch, request)
    persist.assert_not_called()
    assert calls[0][1]["model"] == base.compilation_key


def test_default_order_has_no_duplicate_member(monkeypatch):

    request = _request(
        query={
            "measures": ["report.revenue"],
            "timeDimensions": [
                {"dimension": "report.day", "granularity": "month"},
                {"dimension": "report.day", "granularity": "year"},
            ],
            "limit": 1,
        }
    )
    _, _, _, calls = _overlay_run(monkeypatch, request)
    members = [member for member, _ in calls[0][0]["order"]]
    assert members.count("report.day") == 1


_BIG = "123456789012345678.129"
_POST_ANNOTATION = {
    "measures": {"report.revenue": {"type": "number"}},
    "dimensions": {"report.region": {"type": "string"}},
}


def _post_run(monkeypatch, request, data):
    base = Artifact(
        "artifact", "revision", "dataset", "v1", _artifact().definition, _OVERLAY_MODEL, "k" * 64
    )
    monkeypatch.setattr(
        execution,
        "resolve",
        Mock(return_value=(base, {}, "release-current", base.snapshot_set_id, "UTC")),
    )
    monkeypatch.setattr(execution.version_references, "renew", Mock())
    monkeypatch.setattr(execution.registry, "persist", Mock())

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return {
                "cubes": [
                    {
                        "name": "report",
                        "measures": [{"name": "report.revenue"}],
                        "dimensions": [{"name": "report.region"}],
                    }
                ]
            }

        def load_response(self, query, context):
            return {"data": data, "annotation": _POST_ANNOTATION}

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )
    return execution.run(service, _trusted_session(), request)


_POST = {"calculations": [{"name": "x_c0", "sql": 'SUM("report.revenue") OVER ()'}]}


def test_post_process_runs_after_cube(monkeypatch):
    rows = [
        {"report.region": "东", "report.revenue": _BIG},
        {"report.region": "西", "report.revenue": "1.871"},
    ]
    request = _request(
        query={"measures": ["report.revenue"], "dimensions": ["report.region"], "limit": 10},
        post=_POST,
    )
    result = _post_run(monkeypatch, request, rows)
    assert [r["x_c0"] for r in result.data] == ["123456789012345680.000"] * 2
    assert result.data[0]["report.revenue"] == _BIG


def test_post_process_truncated_whole_column_rejected(monkeypatch):
    rows = [{"report.region": str(i), "report.revenue": "1"} for i in range(3)]
    request = _request(
        query={"measures": ["report.revenue"], "dimensions": ["report.region"], "limit": 2},
        post=_POST,
    )
    with pytest.raises(InvalidQueryError, match="行数上限"):
        _post_run(monkeypatch, request, rows)


@pytest.mark.parametrize(
    ("zone", "returned", "raw"),
    [
        ("Asia/Shanghai", "2026-01-01T16:00:00.000", "2026-01-01T00:00:00.000"),
        ("America/New_York", "2025-12-31T14:00:00.000", "2026-01-01T00:00:00.000"),
        ("UTC", "2026-01-01T10:30:00.000", "2026-01-01T10:30:00.000"),
    ],
)
def test_run_undoes_double_timezone_on_plain_time_dimensions(monkeypatch, zone, returned, raw):

    artifact = _artifact()
    metadata = {
        "cubes": [
            {
                "name": "report",
                "measures": [{"name": "report.revenue"}],
                "dimensions": [{"name": "report.day"}, {"name": "report.month"}],
            }
        ]
    }
    resolve = Mock(
        return_value=(artifact, metadata, "release-current", artifact.snapshot_set_id, zone)
    )
    monkeypatch.setattr(execution, "resolve", resolve)
    monkeypatch.setattr(execution.version_references, "renew", Mock())

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return metadata

        def load_response(self, query, context):
            return {
                "data": [
                    {
                        "report.day": returned,
                        "report.month.month": "2026-01-01T00:00:00.000",
                        "report.revenue": "1.000000",
                    }
                ],
                "annotation": {
                    "measures": {"report.revenue": {"type": "number"}},
                    "dimensions": {"report.day": {"type": "time"}},
                    "timeDimensions": {"report.month.month": {"type": "time"}},
                },
            }

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )
    request = _request(
        query={
            "measures": ["report.revenue"],
            "dimensions": ["report.day"],
            "timeDimensions": [{"dimension": "report.month", "granularity": "month"}],
            "limit": 5,
        }
    )
    row = execution.run(service, _trusted_session(), request).data[0]
    assert row["report.day"] == raw
    assert row["report.month.month"] == "2026-01-01T00:00:00.000"


def test_run_uses_platform_timeout_from_semantic_server_settings(monkeypatch):

    artifact = _artifact()
    metadata = {"cubes": [{"name": "report", "measures": [{"name": "report.revenue"}]}]}
    monkeypatch.setattr(
        execution,
        "resolve",
        Mock(return_value=(artifact, metadata, "r", artifact.snapshot_set_id, "UTC")),
    )
    monkeypatch.setattr(execution.version_references, "renew", Mock())
    asked = []
    monkeypatch.setattr(
        execution.runtime_config,
        "platform_timeout",
        lambda session, fallback: asked.append(fallback) or 90.0,
    )
    seen = {}

    class Client:
        def __init__(self, *args, **kwargs):
            seen.update(kwargs)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return metadata

        def load_response(self, query, context):
            return {"data": [], "annotation": {"measures": {}}}

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=60
        )
    )
    request = _request(query={"measures": ["report.revenue"], "limit": 5})
    execution.run(service, _trusted_session(), request)
    assert seen["timeout"] == 90.0
    assert asked == [60]


def _plain_time_run(
    monkeypatch,
    instance: str,
    *,
    zone: str = "Asia/Shanghai",
    returned: str = "2026-01-01T16:00:00.000",
    engine: dict | None = None,
) -> str:

    artifact = _artifact()
    metadata = {"cubes": [{"name": "report", "dimensions": [{"name": "report.day"}]}]}
    resolve = Mock(return_value=(artifact, metadata, "r", artifact.snapshot_set_id, zone))
    monkeypatch.setattr(execution, "resolve", resolve)
    monkeypatch.setattr(execution.version_references, "renew", Mock())

    class Client:
        def __init__(self, *args, **kwargs):
            self.instance = None

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return metadata

        def load_response(self, query, context):
            self.instance = instance
            return {
                "data": [{"report.day": returned}],
                "annotation": {"dimensions": {"report.day": {"type": "time"}}},
                **(engine or {}),
            }

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(cube_urls=[], cube_api_secret="s" * 40, cube_timeout_seconds=9)
    )
    request = _request(query={"dimensions": ["report.day"], "limit": 5})
    return execution.run(service, _trusted_session(), request).data[0]["report.day"]


@pytest.mark.parametrize(
    ("zone", "returned"),
    [
        ("Asia/Shanghai", "2026-12-25T00:00:00.000"),
        ("America/New_York", "2026-12-25T00:00:00.000"),
        ("Asia/Shanghai", "2026-12-25T02:00:00.000"),
    ],
)
def test_ClickHouse出的普通时间维度原样返回_不再撤时区(monkeypatch, zone, returned):

    monkeypatch.setattr(execution.cluster, "instance_version", lambda s, url: "1.8.31")
    clickhouse = {"dbType": "clickhouse", "external": False}
    assert (
        _plain_time_run(
            monkeypatch, "http://x:4000", zone=zone, returned=returned, engine=clickhouse
        )
        == returned
    )

    for engine in ({"dbType": "postgres"}, {"dbType": "clickhouse", "external": True}):
        assert (
            _plain_time_run(
                monkeypatch,
                "http://x:4000",
                zone="Asia/Shanghai",
                returned="2026-12-25T08:00:00.000",
                engine=engine,
            )
            == "2026-12-25T00:00:00.000"
        )


def test_时区修正按处理查询的实例版本生效(monkeypatch):

    current = versions.get("1.7.8")
    fixed = current.model_copy(
        update={"version": "1.9.0", "behavior": {"tesseract_view_raw_time_double_tz": False}}
    )
    monkeypatch.setattr(versions, "load", lambda: (current, fixed))
    running = {"http://old:4000": "1.7.8", "http://new:4000": "1.9.0"}
    monkeypatch.setattr(execution.cluster, "instance_version", lambda s, url: running[url])
    assert _plain_time_run(monkeypatch, "http://old:4000") == "2026-01-01T00:00:00.000"
    assert _plain_time_run(monkeypatch, "http://new:4000") == "2026-01-01T16:00:00.000"


@pytest.mark.parametrize(
    ("zone", "old_returned", "new_returned", "raw"),
    [
        (
            "Asia/Shanghai",
            "2026-01-01T16:00:00.000",
            "2026-01-01T08:00:00.000",
            "2026-01-01T00:00:00.000",
        ),
        (
            "America/New_York",
            "2025-12-31T14:00:00.000",
            "2025-12-31T19:00:00.000",
            "2026-01-01T00:00:00.000",
        ),
        (
            "America/New_York",
            "2026-06-30T16:00:00.000",
            "2026-06-30T20:00:00.000",
            "2026-07-01T00:00:00.000",
        ),
        (
            "America/New_York",
            "2026-03-07T22:30:00.000",
            "2026-03-08T03:30:00.000",
            "2026-03-08T07:30:00.000",
        ),
        (
            "America/New_York",
            "2026-10-31T23:30:00.000",
            "2026-11-01T03:30:00.000",
            "2026-11-01T08:30:00.000",
        ),
        ("UTC", "2026-01-01T10:30:00.000", "2026-01-01T10:30:00.000", "2026-01-01T10:30:00.000"),
    ],
)
def test_1_7_8与1_7_50混跑按实际实例撤回时区_负时区和DST也还原(
    monkeypatch, zone, old_returned, new_returned, raw
):
    running = {"http://old:4000": "1.7.8", "http://new:4000": "1.7.50"}
    monkeypatch.setattr(execution.cluster, "instance_version", lambda s, url: running[url])
    assert _plain_time_run(monkeypatch, "http://old:4000", zone=zone, returned=old_returned) == raw
    assert _plain_time_run(monkeypatch, "http://new:4000", zone=zone, returned=new_returned) == raw


def test_客户端用库里的在线实例_钉实例只认这份列表(monkeypatch):
    online = ["http://a:4000", "http://b:4000"]
    monkeypatch.setattr(execution.cluster, "query_urls", lambda session, fallback: online)
    monkeypatch.setattr(
        execution.runtime_config, "platform_timeout", lambda session, fallback: fallback
    )
    built = []
    monkeypatch.setattr(execution, "CubeClient", lambda *args, **kwargs: built.append(args))
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=9
        )
    )
    execution._client(service, _trusted_session())
    assert built == [(online, "s" * 40)]
    execution._check_pin(service, _trusted_session(), "http://b:4000/")
    with pytest.raises(InvalidRequestError, match="在线的查询实例"):
        execution._check_pin(service, _trusted_session(), "http://cube")


def _detail_request(**query):
    from contracts.query import NativeQueryRequest

    return NativeQueryRequest.model_validate(
        {"model_id": "m", "view": "v", "query": {"measures": ["v.a"], **query}}
    )


def test_ungrouped_needs_the_export_permission_through_the_same_callback() -> None:

    from types import SimpleNamespace

    from contracts.errors import ForbiddenError
    from modules.cube_gateway.execution import require_detail_export

    seen: list[str | None] = []

    def authorize(session, model_id):
        seen.append(session.info.get("cube_resource_action"))
        if session.info.get("deny"):
            raise ForbiddenError("没有此资源的对应操作权限")

    session = SimpleNamespace(info={"authorize_model_use": authorize})
    require_detail_export(session, _detail_request())
    assert seen == []
    require_detail_export(session, _detail_request(ungrouped=True))
    assert seen == ["export"] and "cube_resource_action" not in session.info
    session.info["deny"] = True
    with pytest.raises(ForbiddenError, match="导出"):
        require_detail_export(session, _detail_request(ungrouped=True))

    with pytest.raises(ForbiddenError):
        require_detail_export(SimpleNamespace(info={}), _detail_request(ungrouped=True))


def test_ungrouped_rows_are_capped_across_pages() -> None:
    from contracts.errors import InvalidQueryError
    from contracts.query import UNGROUPED_MAX_ROWS
    from modules.cube_gateway.execution import page_limit

    assert page_limit(_detail_request(limit=50_000), None) == 50_000
    assert page_limit(_detail_request(ungrouped=True, limit=50_000), None) == UNGROUPED_MAX_ROWS
    assert page_limit(_detail_request(ungrouped=True, limit=100), None) == 100
    near = {"offset": UNGROUPED_MAX_ROWS - 30}
    assert page_limit(_detail_request(ungrouped=True, limit=100), near) == 30
    with pytest.raises(InvalidQueryError, match="最多取前"):
        page_limit(_detail_request(ungrouped=True), {"offset": UNGROUPED_MAX_ROWS})


def test_new_cube_options_leave_old_serializations_byte_identical() -> None:

    request = _detail_request(timeDimensions=[{"dimension": "v.d", "dateRange": ["2026-01-01"]}])
    dumped = request.model_dump(mode="json", by_alias=True)
    assert "ungrouped" not in dumped["query"]
    assert "compareDateRange" not in dumped["query"]["timeDimensions"][0]
    assert _detail_request(ungrouped=True).model_dump(by_alias=True)["query"]["ungrouped"] is True


def test_timeout_translates_to_result_too_large_when_cube_log_records_queue_size_error(
    monkeypatch,
) -> None:

    from types import SimpleNamespace
    from typing import Any

    from contracts.errors import ErrorCode
    from modules.cube_gateway import engine_log, execution, runtime_config
    from modules.cube_gateway.client import (
        CubeEngineTimeoutError,
        CubeResultTooLargeError,
        CubeTimeoutError,
    )

    session: Any = SimpleNamespace(info={"cube_identity": {"tenant": "default"}})
    monkeypatch.setattr(runtime_config, "cubestore_max_message_size", lambda _s: "64MiB")

    monkeypatch.setattr(engine_log, "has_queue_size_error", lambda _s: True)
    timeout = CubeTimeoutError("查询超时", params={"timeout_seconds": 60, "running": True})
    with pytest.raises(CubeResultTooLargeError) as caught:
        execution._raise_if_result_too_large(session, timeout)
    assert caught.value.http_status == 422
    assert caught.value.code == ErrorCode.INVALID_QUERY
    assert caught.value.params == {"reason": "result_too_large", "max_message_size": "64MiB"}
    assert "64MiB" in caught.value.message and "导出" in caught.value.message
    assert "原样重试不会成功" in caught.value.message

    monkeypatch.setattr(engine_log, "has_queue_size_error", lambda _s: False)
    normal = CubeTimeoutError("查询超时", params={"timeout_seconds": 60, "running": True})
    execution._raise_if_result_too_large(session, normal)
    assert normal.queue_size_checked is True

    called = []
    monkeypatch.setattr(engine_log, "has_queue_size_error", lambda _s: called.append(True) or True)
    engine_err = CubeEngineTimeoutError("查询超时", params={"engine": True})
    execution._raise_if_result_too_large(session, engine_err)
    assert called == []
