from __future__ import annotations

import io
import re
import tarfile
from contextlib import suppress
from datetime import datetime, timedelta
from urllib.parse import urlsplit

import httpx
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.cube_cluster import ReleaseNotesOut, VersionOut, VersionsOut
from contracts.errors import InvalidRequestError, OutboundHostDeniedError
from contracts.semantic_server import SERVICES, DefaultChange, ParamCheck, ParamSpec, normalize
from core.settings import get_settings
from db.models import CubeCluster, CubeRelease
from modules.cube_gateway import versions
from modules.data_platform import outbound_policy
from modules.data_platform.guard import check_outbound_url, outbound_denial_message

GITHUB = "https://api.github.com/repos/cube-js/cube/releases?per_page=100"


REFRESH_EVERY = timedelta(hours=1)
NOTES_LIMIT = 20000

LISTED = 40

IMAGES = (("cube_image", "cubejs/cube", "v{}-jdk"), ("cubestore_image", "cubejs/cubestore", "v{}"))
MANIFEST_TYPES = ", ".join(
    (
        "application/vnd.oci.image.index.v1+json",
        "application/vnd.docker.distribution.manifest.list.v2+json",
        "application/vnd.docker.distribution.manifest.v2+json",
        "application/vnd.oci.image.manifest.v1+json",
    )
)
_VERSION = re.compile(r"^v(\d+\.\d+\.\d+)$")

SOURCE = "https://codeload.github.com/cube-js/cube/tar.gz/v{}"
SOURCE_LIMIT = 64 * 1024**2

CHECK_NEWEST = 3

_SOURCE_FILES = (".ts", ".js", ".rs")
_ENV_TS = "packages/cubejs-backend-shared/src/env.ts"
_ENV_NAME = re.compile(rb"\b(?:CUBEJS|CUBESQL|CUBESTORE)_[A-Z0-9_]+\b")

_ENV_DEFAULT = re.compile(
    r"get\(\s*(?:keyByDataSource\(\s*)?'([A-Z0-9_]+)'[^)]*\)\)?\s*\.default\(([^()]*)\)"
)

_ENV_OR = re.compile(r"process\.env\.([A-Z0-9_]+)\s*\|\|\s*'([^']*)'")
_DIGEST = re.compile(r"^sha256:[0-9a-f]{64}$")


def _client() -> httpx.Client:

    return httpx.Client(timeout=15.0, follow_redirects=False)


def _cluster(session: Session, *, lock: bool = False) -> CubeCluster | None:
    return session.get(CubeCluster, "default", with_for_update=lock)


def refresh(session: Session, *, now: datetime) -> None:

    row = _cluster(session, lock=True)
    try:
        check_outbound_url(GITHUB, outbound_policy.rules(session))
        with _client() as http:
            response = http.get(GITHUB, headers={"Accept": "application/vnd.github+json"})
            response.raise_for_status()
            items = response.json()
        for item in items if isinstance(items, list) else []:
            match = _VERSION.match(str(item.get("tag_name", "")))
            if not match or item.get("draft") or item.get("prerelease"):
                continue
            values = {
                "published_at": item.get("published_at"),
                "notes": str(item.get("body") or "")[:NOTES_LIMIT],
                "url": str(item.get("html_url") or "")[:255],
                "fetched_at": now,
            }
            statement = insert(CubeRelease).values(version=match.group(1), **values)
            session.execute(
                statement.on_conflict_do_update(index_elements=[CubeRelease.version], set_=values)
            )
        error = ""
    except OutboundHostDeniedError as exc:
        error = outbound_denial_message(GITHUB, exc)
    except httpx.HTTPError as exc:
        error = f"获取 Cube 官方发布失败：{_http_error(exc, 'api.github.com')}"
    except ValueError as exc:
        error = f"获取 Cube 官方发布失败：{type(exc).__name__}"
    if row is not None:
        row.releases_fetched_at = now
        row.releases_error = error
    session.flush()


def _stale(session: Session, attempted_at: datetime | None) -> bool:

    changed = outbound_policy.changed_at(session)
    return attempted_at is not None and changed is not None and changed > attempted_at


def due(session: Session, *, now: datetime) -> bool:

    row = _cluster(session)
    if row is None or row.releases_fetched_at is None:
        return True
    if row.releases_error and _stale(session, row.releases_fetched_at):
        return True
    return now - row.releases_fetched_at >= REFRESH_EVERY


def listing(session: Session) -> VersionsOut:
    row = _cluster(session)
    current = row.target_version if row else versions.DEFAULT_VERSION
    official = {
        item.version: item
        for item in session.scalars(select(CubeRelease)).all()
        if re.fullmatch(r"\d+\.\d+\.\d+", item.version)
    }
    newest = sorted(official, key=versions.key, reverse=True)[:LISTED]
    out: dict[str, VersionOut] = {}
    for name in newest:
        item = official[name]
        out[name] = VersionOut(
            version=name,
            status="unverified",
            removed_params=_removed(name),
            current=name == current,
            published_at=item.published_at,
            url=item.url,
            param_check=param_check(session, name, current=current),
        )
    for manifest in versions.load():
        release = official.get(manifest.version)
        out[manifest.version] = VersionOut(
            version=manifest.version,
            status=manifest.status,
            removed_params=_removed(manifest.version),
            current=manifest.version == current,
            published_at=release.published_at if release else None,
            url=release.url if release else "",
            param_check=param_check(session, manifest.version, current=current),
        )
    ordered = sorted(out.values(), key=lambda item: versions.key(item.version), reverse=True)
    error = row.releases_error if row else ""
    blocked = False
    if error and row is not None and _stale(session, row.releases_fetched_at):
        error = "出站访问规则在上次同步失败后改过：点「刷新官方版本」按新规则重新获取"
    elif "未命中站点规则" in error:
        blocked, error = True, ""
    return VersionsOut(
        versions=ordered,
        fetched_at=row.releases_fetched_at if row else None,
        error=error,
        outbound_blocked=blocked,
    )


def _removed(version: str) -> list[str]:

    catalog = versions.catalog(version)
    renamed = {(group, old) for (group, _), olds in catalog.renamed.items() for old in olds}
    return [
        f"{p.group}.{p.key}"
        for p in versions.base_params()
        if (p.group, p.key) not in catalog.specs and (p.group, p.key) not in renamed
    ]


def _literal(raw: str) -> str | None:

    raw = raw.strip()
    if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "'\"":
        return raw[1:-1]
    if re.fullmatch(r"\d+(\s*\*\s*\d+)*", raw):
        product = 1
        for part in raw.split("*"):
            product *= int(part)
        return str(product)
    return None


def scan(archive: bytes) -> tuple[list[str], dict[str, str]]:

    names: set[str] = set()
    defaults: dict[str, str] = {}
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
        for member in tar:
            if not (member.isfile() and member.name.endswith(_SOURCE_FILES)):
                continue
            handle = tar.extractfile(member)
            body = handle.read() if handle else b""
            names.update(match.decode() for match in _ENV_NAME.findall(body))
            if member.name.endswith(_ENV_TS):
                text = body.decode(errors="ignore")
                for name, raw in _ENV_DEFAULT.findall(text):
                    value = _literal(raw)
                    if value is not None:
                        defaults.setdefault(name, value)
                for name, value in _ENV_OR.findall(text):
                    defaults.setdefault(name, value)
    return sorted(names), defaults


def _download(url: str, rules: object) -> bytes:
    check_outbound_url(url, rules)  # type: ignore[arg-type]
    chunks: list[bytes] = []
    size = 0
    with _client() as http, http.stream("GET", url) as response:
        response.raise_for_status()
        for chunk in response.iter_bytes():
            size += len(chunk)
            if size > SOURCE_LIMIT:
                raise ValueError("源码包超过大小上限")
            chunks.append(chunk)
    return b"".join(chunks)


def check_params(session: Session, version: str, *, now: datetime) -> None:

    url = SOURCE.format(version)
    values: dict[str, object] = {"params_checked_at": now}
    try:
        names, defaults = scan(_download(url, outbound_policy.rules(session)))
        values |= {"env_names": names, "env_defaults": defaults, "params_error": ""}
    except OutboundHostDeniedError as exc:
        values["params_error"] = outbound_denial_message(url, exc)
    except httpx.HTTPError as exc:
        values["params_error"] = (
            f"获取 Cube {version} 源码失败：{_http_error(exc, 'codeload.github.com')}"
        )
    except (ValueError, tarfile.TarError, OSError) as exc:
        values["params_error"] = f"读取 Cube {version} 源码失败：{type(exc).__name__}"
    statement = insert(CubeRelease).values(version=version, **values)
    session.execute(
        statement.on_conflict_do_update(index_elements=[CubeRelease.version], set_=values)
    )
    session.flush()


def unchecked(session: Session, *, now: datetime) -> list[str]:

    row = _cluster(session)
    official = sorted(
        (
            v
            for v in session.scalars(select(CubeRelease.version))
            if re.fullmatch(r"\d+\.\d+\.\d+", v)
        ),
        key=versions.key,
        reverse=True,
    )
    wanted = dict.fromkeys(
        [
            row.target_version if row else versions.DEFAULT_VERSION,
            versions.DEFAULT_VERSION,
            versions.BASE_PARAMS_VERSION,
            *official[:CHECK_NEWEST],
        ]
    )
    result = []
    for name in wanted:
        item = session.get(CubeRelease, name)
        if item is not None and item.env_names is not None:
            continue
        if (
            item is not None
            and item.params_checked_at
            and now - item.params_checked_at < REFRESH_EVERY
            and not _stale(session, item.params_checked_at)
        ):
            continue
        result.append(name)
    return result


def param_check(session: Session, version: str, *, current: str | None = None) -> ParamCheck:

    item = session.get(CubeRelease, version)
    if item is None or item.env_names is None:
        stale = item is not None and _stale(session, item.params_checked_at)
        error = item.params_error if item and not stale else ""
        blocked = "未命中站点规则" in error
        return ParamCheck(
            checked_at=item.params_checked_at if item else None,
            error="" if blocked else error,
            outbound_blocked=blocked,
        )
    names = set(item.env_names)
    specs = {k: s for k, s in versions.catalog(version).specs.items() if s.group in SERVICES}
    base = session.get(CubeRelease, versions.BASE_PARAMS_VERSION)
    base_defaults = base.env_defaults if base and base.env_names is not None else {}
    originals: dict[tuple[str, str], ParamSpec] = {
        (p.group, p.key): p for p in versions.base_params()
    }
    defaults: dict[str, DefaultChange] = {}
    for (group, key), spec in specs.items():
        original = originals.get((group, key))
        old, new = base_defaults.get(key), item.env_defaults.get(key)
        if spec.default is None or original is None or original.default != spec.default:
            continue
        if old is None or new is None or old == new:
            continue
        with suppress(ValueError):
            if normalize(spec, old) == spec.default and normalize(spec, new) != spec.default:
                defaults[f"{group}.{key}"] = DefaultChange(
                    previous=spec.default, current=normalize(spec, new)
                )
    reference = session.get(CubeRelease, current) if current and current != version else None
    added = (
        sorted(names - set(reference.env_names))
        if reference is not None and reference.env_names is not None
        else []
    )
    return ParamCheck(
        checked=True,
        checked_at=item.params_checked_at,
        missing=[f"{group}.{key}" for (group, key) in specs if key not in names],
        defaults=defaults,
        added=added,
    )


def notes(session: Session, version: str) -> ReleaseNotesOut:
    item = session.get(CubeRelease, version)
    if item is None:
        raise InvalidRequestError(f"没有 Cube {version} 的官方发布说明（先刷新官方版本）")
    return ReleaseNotesOut(version=version, notes=item.notes, url=item.url)


def _unverified(version: str, item: CubeRelease) -> versions.Version:
    base = versions.inherited(version)
    return versions.Version(
        version=version,
        status="unverified",
        cube_image=item.cube_image or "",
        cubestore_image=item.cubestore_image or "",
        behavior=base.behavior,
    )


def version(session: Session, version: str) -> versions.Version:

    try:
        return versions.get(version)
    except InvalidRequestError:
        pass
    item = session.get(CubeRelease, version)
    if item is None or not (item.cube_image and item.cubestore_image):
        raise InvalidRequestError(f"Cube {version} 还没解析出镜像：从页面上选它发起升级")
    return _unverified(version, item)


def prepare(session: Session, version: str, *, now: datetime) -> versions.Version:

    try:
        return versions.get(version)
    except InvalidRequestError:
        pass
    item = session.get(CubeRelease, version, with_for_update=True)
    if item is None:
        raise InvalidRequestError(f"Cube {version} 不在官方正式发布里（先刷新官方版本）")
    if not (item.cube_image and item.cubestore_image):
        rules = outbound_policy.rules(session)
        for field, repository, tag in IMAGES:
            digest = _digest(repository, tag.format(version), rules)
            setattr(item, field, f"{repository}:{tag.format(version)}@{digest}")
        item.fetched_at = now
        session.flush()
    return _unverified(version, item)


def _digest(repository: str, tag: str, rules: object) -> str:

    mirror = get_settings().cube_image_mirror.strip().rstrip("/")

    host, _, prefix = (mirror or "registry-1.docker.io").partition("/")
    path = f"{prefix}/{repository}" if prefix else repository
    url = f"https://{host}/v2/{path}/manifests/{tag}"
    try:
        check_outbound_url(url, rules)  # type: ignore[arg-type]
        with _client() as http:
            headers = {"Accept": MANIFEST_TYPES}
            response = http.head(url, headers=headers)
            if response.status_code == 401 and "www-authenticate" not in response.headers:
                response = http.get(url, headers=headers)
            if response.status_code == 401:
                headers["Authorization"] = f"Bearer {_token(http, response, host, rules)}"
                response = http.head(url, headers=headers)
            response.raise_for_status()
    except OutboundHostDeniedError as exc:
        raise InvalidRequestError(outbound_denial_message(url, exc)) from exc
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        on_registry = exc.request.url.host == host
        if on_registry and status in (401, 403):
            raise InvalidRequestError(
                f"镜像仓库 {host} 不让匿名读 {path}:{tag}（HTTP {status}）："
                "平台查镜像摘要不带账号，请把放 Cube 镜像的项目设为公开（Cube 是公开镜像）"
            ) from exc
        if on_registry and status == 404:
            raise InvalidRequestError(
                f"镜像仓库 {host} 里没有 {path}:{tag}：先把这个版本的 Cube 镜像复制进去"
                "（scripts/push_images.sh --cube-version <版本>）"
            ) from exc
        raise InvalidRequestError(
            f"解析 {repository}:{tag} 的镜像摘要失败：{_http_error(exc, host)}"
        ) from exc
    except httpx.HTTPError as exc:
        raise InvalidRequestError(
            f"解析 {repository}:{tag} 的镜像摘要失败：{_http_error(exc, host)}"
        ) from exc
    digest = str(response.headers.get("docker-content-digest", ""))
    if not _DIGEST.match(digest):
        raise InvalidRequestError(
            f"镜像仓库 {host} 没给出 {path}:{tag} 的摘要（{url} 返回 HTTP {response.status_code}，"
            "多半不是镜像仓库的接口地址）"
        )
    return digest


def _http_error(exc: httpx.HTTPError, fallback_host: str) -> str:

    host = fallback_host
    if isinstance(exc, (httpx.RequestError, httpx.HTTPStatusError)):
        with suppress(RuntimeError):
            host = exc.request.url.host
    if isinstance(exc, httpx.HTTPStatusError):
        status = exc.response.status_code
        if 300 <= status < 400:
            return f"{host}：返回 HTTP {status} 重定向，出于安全原因未跟随"
        if status in (403, 429) and exc.response.headers.get("x-ratelimit-remaining") == "0":
            return f"{host}：返回 HTTP {status}，触发了接口频率限制，约一小时后自动恢复"
        return f"{host}：返回 HTTP {status}"
    return f"{host}：网络请求失败（{type(exc).__name__}），请检查服务器网络或代理"


def _token(http: httpx.Client, challenge: httpx.Response, registry: str, rules: object) -> str:
    header = challenge.headers.get("www-authenticate", "")
    fields = dict(re.findall(r'(\w+)="([^"]*)"', header))
    realm = fields.pop("realm", "")
    if not header.lower().startswith("bearer ") or not realm.startswith(("https://", "http://")):
        scheme = header.split(" ", 1)[0] or "没有 WWW-Authenticate 头"
        shown = f"，认证地址 {realm}" if realm else ""
        raise InvalidRequestError(
            f"镜像仓库 {registry} 要求的认证方式不支持（它回的是 {scheme}{shown}）："
            "平台只会匿名要 Bearer 令牌，请把放 Cube 镜像的项目设为公开"
        )
    candidates = [realm]
    if realm.startswith("http://"):
        candidates.insert(0, f"https://{registry}{urlsplit(realm).path}")
    failure: Exception | None = None
    for url in candidates:
        try:
            return _fetch_token(http, url, fields, rules)
        except (InvalidRequestError, httpx.HTTPError) as exc:
            failure = exc
    assert failure is not None
    raise failure


def _fetch_token(http: httpx.Client, realm: str, fields: dict[str, str], rules: object) -> str:
    try:
        check_outbound_url(realm, rules)  # type: ignore[arg-type]
    except OutboundHostDeniedError as exc:
        raise InvalidRequestError(outbound_denial_message(realm, exc)) from exc
    response = http.get(realm, params=fields)
    response.raise_for_status()
    host = urlsplit(realm).hostname or "未知主机"
    try:
        body = response.json()
    except ValueError as exc:
        raise InvalidRequestError(f"镜像仓库认证服务 {host} 返回的令牌响应不是有效 JSON") from exc
    if not isinstance(body, dict):
        raise InvalidRequestError(f"镜像仓库认证服务 {host} 返回的令牌响应不是对象")
    token = body.get("token") or body.get("access_token")
    if not isinstance(token, str) or not token:
        raise InvalidRequestError(f"镜像仓库认证服务 {host} 未给出有效令牌")
    return str(token)
