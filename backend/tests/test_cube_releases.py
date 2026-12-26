from __future__ import annotations

import io
import tarfile
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

import httpx
import pytest
from sqlalchemy import create_engine, delete, update
from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError, OutboundHostDeniedError
from core.settings import get_settings
from db.models import (
    CubeCluster,
    CubeJoinToken,
    CubeNode,
    CubeRelease,
    CubeRollingJob,
    SystemOutboundPolicy,
)
from modules.cube_gateway import cluster, releases, rolling, versions

pytestmark = pytest.mark.integration

NOW = datetime(2026, 10, 10, 12, 0, tzinfo=timezone.utc)
DIGEST = {"cubejs/cube": "sha256:" + "c" * 64, "cubejs/cubestore": "sha256:" + "d" * 64}


def _release(tag: str, body: str = "notes", **extra: object) -> dict[str, object]:
    return {
        "tag_name": tag,
        "draft": False,
        "prerelease": False,
        "body": body,
        "html_url": f"https://github.com/cube-js/cube/releases/tag/{tag}",
        "published_at": "2026-10-07T10:00:00Z",
        **extra,
    }


GITHUB = [
    _release("v1.8.3", "## 1.8.3\n- fix"),
    _release("v1.6.74"),
    _release("v1.8.0", "x" * 30000),
    _release("v1.8.4-beta.1", prerelease=True),
    _release("v1.9.0", draft=True),
    _release("nightly"),
]


def _tgz(files: dict[str, str]) -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
        for name, text in files.items():
            data = text.encode()
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


ENV_TS = """
  dbQueryTimeout: () => {
    const value = get(keyByDataSource('CUBEJS_DB_QUERY_TIMEOUT', dataSource, preAggregations)).default('10m').asString();
  },
  dbQueryLimit: (): number => get('CUBEJS_DB_QUERY_LIMIT')
    .default(50000)
    .asInt(),
  touchPreAggregationTimeout: (): number => get('CUBEJS_TOUCH_PRE_AGG_TIMEOUT')
    .default(60 * 60 * 24)
    .asIntPositive(),
  maxAge: () => get('CUBEJS_PRE_AGGREGATIONS_MAX_AGE')
      .default(Math.round(touchPreAggregationTimeout / 2)),
  maxRequestSize: () => {
    const value = process.env.CUBEJS_MAX_REQUEST_SIZE || '50mb';
  },
  concurrency: () => get(keyByDataSource('CUBEJS_CONCURRENCY', dataSource)).asInt(),
"""
SOURCE = _tgz(
    {
        "cube-1.8.3/packages/cubejs-backend-shared/src/env.ts": ENV_TS,
        "cube-1.8.3/rust/cubestore/cubestore/src/config/mod.rs": 'env_parse("CUBESTORE_LOG_LEVEL", 1)',
        "cube-1.8.3/packages/cubejs-server/src/x.js": "get('CUBEJS_ELSEWHERE').default('7')",
        "cube-1.8.3/docs/pages/env.md": "CUBEJS_ONLY_IN_DOCS",
    }
)


class Fake:
    def __init__(self, allowed: set[str]) -> None:
        self.allowed = allowed
        self.requests: list[httpx.Request] = []
        self.realm_scheme = "https"
        self.realm = ""
        self.head_challenge = True

    def check(self, url: str, policy: object) -> None:
        host = urlsplit(url).hostname
        if host not in self.allowed:
            raise OutboundHostDeniedError(f"主机 {host} 未命中站点规则")

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        host, path = request.url.host, request.url.path
        if host == "api.github.com":
            return httpx.Response(200, json=GITHUB)
        if host == "codeload.github.com":
            return httpx.Response(200, content=SOURCE)
        if path == "/token":
            return httpx.Response(200, json={"token": "t0ken"})
        if "/manifests/" in path:
            repo = path.removeprefix("/v2/").split("/manifests/")[0]
            if request.headers.get("authorization") != "Bearer t0ken":
                realm = self.realm or f"{self.realm_scheme}://{host}/token"
                challenge = (
                    f'Bearer realm="{realm}",service="registry",scope="repository:{repo}:pull"'
                )
                if request.method == "HEAD" and not self.head_challenge:
                    return httpx.Response(401)
                return httpx.Response(401, headers={"www-authenticate": challenge})
            return httpx.Response(200, headers={"docker-content-digest": DIGEST[repo]})
        return httpx.Response(404)


@pytest.fixture(autouse=True)
def _manifest_1_7(monkeypatch):

    listed = tuple(v for v in versions.parse(versions.MANIFEST) if versions.key(v.version) < (1, 8))
    monkeypatch.setattr(versions, "load", lambda: listed)
    monkeypatch.setattr(versions, "DEFAULT_VERSION", "1.7.8")


@pytest.fixture
def fake(monkeypatch):
    stub = Fake({"api.github.com", "docker.1ms.run"})
    monkeypatch.setattr(releases, "check_outbound_url", stub.check)
    monkeypatch.setattr(
        releases, "_client", lambda: httpx.Client(transport=httpx.MockTransport(stub.handle))
    )
    mirrored = get_settings().model_copy(update={"cube_image_mirror": "docker.1ms.run"})
    monkeypatch.setattr(releases, "get_settings", lambda: mirrored)
    monkeypatch.setattr(cluster, "get_settings", lambda: mirrored)
    return stub


@pytest.fixture
def session():
    cluster.clear_cache()
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        with Session(connection) as db:
            for model in (CubeRollingJob, CubeNode, CubeJoinToken, CubeRelease):
                db.execute(delete(model))

            db.merge(SystemOutboundPolicy(id=1, updated_at=NOW - timedelta(days=1)))

            db.execute(
                update(CubeCluster)
                .where(CubeCluster.id == "default")
                .values(target_version="1.7.8")
            )
            db.flush()
            yield db
        transaction.rollback()
    engine.dispose()
    cluster.clear_cache()


def test_同步官方正式版_按版本号排序_跳过草稿预发布与非版本标签(session: Session, fake) -> None:
    releases.refresh(session, now=NOW)
    listed = releases.listing(session)
    assert listed.error == "" and listed.fetched_at == NOW and not listed.outbound_blocked
    names = [v.version for v in listed.versions]

    assert names == ["1.8.3", "1.8.0", "1.7.50", "1.7.32", "1.7.8", "1.6.74"]
    by_name = {v.version: v for v in listed.versions}
    assert by_name["1.7.8"].status == "stable" and by_name["1.7.8"].current
    assert by_name["1.8.3"].status == "unverified" and not by_name["1.8.3"].current
    assert by_name["1.7.32"].status == "unverified"
    assert by_name["1.7.50"].status == "trial"
    notes = releases.notes(session, "1.8.0")
    assert len(notes.notes) <= releases.NOTES_LIMIT and notes.url.endswith("/v1.8.0")
    assert releases.notes(session, "1.8.3").notes == "## 1.8.3\n- fix"


def test_出站策略不放行时记下原因_保留已同步的版本(session: Session, fake) -> None:
    releases.refresh(session, now=NOW)
    fake.allowed.clear()
    releases.refresh(session, now=NOW)
    listed = releases.listing(session)

    assert listed.outbound_blocked and listed.error == ""
    assert "1.8.3" in [v.version for v in listed.versions]


@pytest.mark.parametrize(
    ("reason", "denial", "expected"),
    [
        ("private_address", "解析到未授权的私网或回环地址", "* 仅允许公网"),
        ("dns_failure", "无法解析", "DNS"),
        ("restricted_address", "解析到受限地址（云元数据端点）", "始终禁止"),
    ],
)
def test_刷新官方版本的拒绝原因不能误导增加域名规则(
    session: Session, fake, monkeypatch, reason, denial, expected
) -> None:
    releases.refresh(session, now=NOW)
    previous_requests = len(fake.requests)

    def denied(_url, _rules) -> None:
        raise OutboundHostDeniedError(
            f"主机 api.github.com {denial}",
            params={"reason": reason, "host": "api.github.com", "address": "198.18.0.42"},
        )

    monkeypatch.setattr(releases, "check_outbound_url", denied)
    releases.refresh(session, now=NOW)
    listed = releases.listing(session)
    assert "api.github.com" in listed.error and expected in listed.error
    assert "放行" not in listed.error
    assert "1.8.3" in [v.version for v in listed.versions]
    assert len(fake.requests) == previous_requests


def test_升级到官方新版本时按镜像站解析摘要_行为开关沿用最近的已验证版本(
    session: Session, fake
) -> None:
    releases.refresh(session, now=NOW)
    with pytest.raises(InvalidRequestError, match="1.8.3"):
        releases.version(session, "1.8.3")
    item = releases.prepare(session, "1.8.3", now=NOW)
    assert item.status == "unverified"
    assert item.cube_image == "cubejs/cube:v1.8.3-jdk@" + DIGEST["cubejs/cube"]
    assert item.cubestore_image == "cubejs/cubestore:v1.8.3@" + DIGEST["cubejs/cubestore"]
    assert item.behavior == versions.get("1.7.50").behavior
    hosts = {r.url.host for r in fake.requests if "/v2/" in r.url.path or r.url.path == "/token"}
    assert hosts == {"docker.1ms.run"}

    fake.allowed.clear()
    assert releases.version(session, "1.8.3").cube_image == item.cube_image

    fake.allowed.add("api.github.com")
    releases.refresh(session, now=NOW)
    assert releases.version(session, "1.8.3").cube_image == item.cube_image


def test_不在官方发布里的版本不能升级(session: Session, fake) -> None:
    releases.refresh(session, now=NOW)
    with pytest.raises(InvalidRequestError):
        releases.prepare(session, "9.9.9", now=NOW)


def test_滚动升级到官方新版本_试点下发解析出的镜像(session: Session, fake) -> None:
    releases.refresh(session, now=NOW)
    session.add(CubeNode(id="ext-a", cluster_id="default", role="extension", last_seen_at=NOW))
    session.flush()
    session.add(
        cluster.CubeInstance(
            id="ext-a:cube",
            node_id="ext-a",
            service="cube",
            url="http://ext-a:4000",
            version="1.7.8",
            ready=True,
            ever_ready=True,
            reported_at=NOW,
        )
    )
    session.flush()
    rolling.start(session, kind="upgrade", target_version="1.8.3", actor="admin", now=NOW)
    session.get(cluster.CubeInstance, "ext-a:cube").target_version = "1.8.3"
    caller = cluster.Caller(role="extension", cluster_id="default", token_id=None, local=False)
    session.get(CubeNode, "ext-a").token_id = None
    image = cluster.node_runtime(session, caller, "ext-a").services["cube"].image
    assert image == "docker.1ms.run/cubejs/cube:v1.8.3-jdk@" + DIGEST["cubejs/cube"]
    assert session.get(CubeCluster, "default").target_version == "1.7.8"


def test_未验证版本的行为开关沿用不高于它的最近已验证版本() -> None:
    assert versions.behavior("1.8.3", "tesseract_view_raw_time_double_tz") is False
    assert versions.behavior("1.8.3", "tesseract_view_raw_time_single_tz") is True
    assert versions.behavior("1.0.0", "tesseract_view_raw_time_double_tz") is True
    assert versions.inherited("1.8.3").version == "1.7.50"


def test_扫源码包_变量名取全部源码_默认值只认_env_ts_的字面量() -> None:
    names, defaults = releases.scan(SOURCE)
    assert names == [
        "CUBEJS_CONCURRENCY",
        "CUBEJS_DB_QUERY_LIMIT",
        "CUBEJS_DB_QUERY_TIMEOUT",
        "CUBEJS_ELSEWHERE",
        "CUBEJS_MAX_REQUEST_SIZE",
        "CUBEJS_PRE_AGGREGATIONS_MAX_AGE",
        "CUBEJS_TOUCH_PRE_AGG_TIMEOUT",
        "CUBESTORE_LOG_LEVEL",
    ]
    assert defaults == {
        "CUBEJS_DB_QUERY_TIMEOUT": "10m",
        "CUBEJS_DB_QUERY_LIMIT": "50000",
        "CUBEJS_TOUCH_PRE_AGG_TIMEOUT": "86400",
        "CUBEJS_MAX_REQUEST_SIZE": "50mb",
    }


def test_核对参数_出站不放行标未核对不报错_放行后只核对一次(session: Session, fake) -> None:
    releases.refresh(session, now=NOW)
    assert "1.8.3" in releases.unchecked(session, now=NOW)
    releases.check_params(session, "1.8.3", now=NOW)
    check = releases.param_check(session, "1.8.3")

    assert not check.checked and check.outbound_blocked and check.error == ""

    assert "1.8.3" not in releases.unchecked(session, now=NOW)
    assert "1.8.3" in releases.unchecked(session, now=NOW + timedelta(hours=7))

    fake.allowed.add("codeload.github.com")
    releases.check_params(session, "1.8.3", now=NOW)
    check = releases.param_check(session, "1.8.3")
    assert check.checked and check.error == "" and check.checked_at == NOW
    assert not check.outbound_blocked

    assert "cube.CUBESQL_STREAM_MODE" in check.missing
    assert "cubestore.CUBESTORE_LOG_LEVEL" not in check.missing
    assert not any(name.startswith(("pg.", "platform.")) for name in check.missing)
    assert "1.8.3" not in releases.unchecked(session, now=NOW + timedelta(days=30))
    downloads = [r for r in fake.requests if r.url.host == "codeload.github.com"]
    assert [str(r.url) for r in downloads] == [
        "https://codeload.github.com/cube-js/cube/tar.gz/v1.8.3"
    ]
    listed = {v.version: v for v in releases.listing(session).versions}
    assert listed["1.8.3"].param_check.checked and not listed["1.8.0"].param_check.checked


def test_自动核对当前目标版本_基础版本和最新三个官方版本(session: Session, fake) -> None:
    releases.refresh(session, now=NOW)
    session.get(CubeCluster, "default").target_version = "1.7.50"
    session.flush()
    wanted = releases.unchecked(session, now=NOW)
    assert wanted == ["1.7.50", "1.7.8", "1.8.3", "1.8.0", "1.6.74"]


def test_改了出站规则后_上次的拒绝不再当作当前结果_并且重新尝试(session: Session, fake) -> None:

    fake.allowed.discard("api.github.com")
    releases.refresh(session, now=NOW)
    releases.check_params(session, "1.7.8", now=NOW)
    soon = NOW + timedelta(minutes=5)
    assert releases.listing(session).outbound_blocked
    assert releases.param_check(session, "1.7.8").outbound_blocked
    assert not releases.due(session, now=soon)
    assert "1.7.8" not in releases.unchecked(session, now=soon)

    session.merge(
        SystemOutboundPolicy(id=1, site_rules=["*"], updated_at=NOW + timedelta(minutes=1))
    )
    session.flush()
    listed = releases.listing(session)
    assert not listed.outbound_blocked and "刷新官方版本" in listed.error
    check = releases.param_check(session, "1.7.8")
    assert not check.checked and check.error == "" and not check.outbound_blocked
    assert releases.due(session, now=soon)
    assert "1.7.8" in releases.unchecked(session, now=soon)


def test_GitHub_频率限制要说出来_不能只写异常类型(session: Session, fake, monkeypatch) -> None:
    def limited(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, headers={"x-ratelimit-remaining": "0"}, request=request)

    monkeypatch.setattr(
        releases, "_client", lambda: httpx.Client(transport=httpx.MockTransport(limited))
    )
    releases.refresh(session, now=NOW)
    error = releases.listing(session).error
    assert "HTTPStatusError" not in error
    assert "403" in error and "频率限制" in error


def _github_calls(fake: Fake) -> int:
    return sum(1 for request in fake.requests if request.url.host == "api.github.com")


def test_打开页面时一小时内最多问一次_GitHub_点刷新照样去拉(session: Session, fake) -> None:

    from apps.api.routers import semantic_server

    semantic_server.refresh_versions(session, None, only_if_due=True)  # type: ignore[arg-type]
    assert _github_calls(fake) == 1
    for _ in range(3):
        listed = semantic_server.refresh_versions(session, None, only_if_due=True)  # type: ignore[arg-type]
    assert _github_calls(fake) == 1, "一小时内再进页面不该再问 GitHub"
    assert any(v.version == "1.8.3" for v in listed.versions), "照样返回已同步的版本"

    semantic_server.refresh_versions(session, None)  # type: ignore[arg-type]
    assert _github_calls(fake) == 2


def test_失败也是一小时后再试_不再等六小时(session: Session, fake, monkeypatch) -> None:

    def limited(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, headers={"x-ratelimit-remaining": "0"}, request=request)

    monkeypatch.setattr(
        releases, "_client", lambda: httpx.Client(transport=httpx.MockTransport(limited))
    )
    releases.refresh(session, now=NOW)
    assert "频率限制" in releases.listing(session).error
    assert not releases.due(session, now=NOW + timedelta(minutes=59))
    assert releases.due(session, now=NOW + timedelta(minutes=61))


def test_调度器不再定时拉官方版本_只核对新版本的参数(monkeypatch) -> None:
    from apps.scheduler.main import SchedulerApp

    def forbidden(*args: object, **kwargs: object) -> None:
        raise AssertionError("调度器不该定时访问 api.github.com")

    checked: list[str] = []
    monkeypatch.setattr(releases, "refresh", forbidden)
    monkeypatch.setattr(releases, "unchecked", lambda session, now: ["1.8.3"])
    monkeypatch.setattr(releases, "check_params", lambda session, v, now: checked.append(v))

    class _Session:
        def __enter__(self) -> _Session:
            return self

        def __exit__(self, *exc: object) -> None:
            return None

        def commit(self) -> None:
            return None

    app = SchedulerApp.__new__(SchedulerApp)
    app.session_factory = _Session  # type: ignore[assignment]
    app.refresh_cube_releases()
    assert checked == ["1.8.3"]


@pytest.mark.parametrize(("realm_scheme", "head_challenge"), [("http", True), ("https", False)])
def test_内网_harbor_http_认证地址或_head_丢了质询头也能取到摘要(
    session: Session, fake, realm_scheme: str, head_challenge: bool
) -> None:

    fake.realm_scheme, fake.head_challenge = realm_scheme, head_challenge
    repository = next(iter(DIGEST))
    assert releases._digest(repository, "v1", None) == DIGEST[repository]
    token_calls = [r.url for r in fake.requests if r.url.path == "/token"]
    assert token_calls and all(u.scheme == "https" for u in token_calls)


def test_basic_认证的镜像仓库说清它回了什么(session: Session, fake, monkeypatch) -> None:
    original = fake.handle

    def basic(request: httpx.Request) -> httpx.Response:
        if "/manifests/" in request.url.path:
            return httpx.Response(401, headers={"www-authenticate": 'Basic realm="harbor"'})
        return original(request)

    monkeypatch.setattr(fake, "handle", basic)
    monkeypatch.setattr(
        releases, "_client", lambda: httpx.Client(transport=httpx.MockTransport(basic))
    )
    with pytest.raises(InvalidRequestError, match="Basic.*设为公开"):
        releases._digest(next(iter(DIGEST)), "v1", None)


def test_内网_harbor_给内部主机的_http_认证地址时改去镜像仓库自己的_https_取令牌(
    session: Session, fake
) -> None:

    fake.realm = "http://hub.internal.example:180/token"
    repository = next(iter(DIGEST))
    assert releases._digest(repository, "v1", None) == DIGEST[repository]
    asked = [str(r.url).split("?")[0] for r in fake.requests if r.url.path == "/token"]
    assert asked == ["https://docker.1ms.run/token"]
