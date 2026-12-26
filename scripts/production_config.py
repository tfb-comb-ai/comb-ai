"""Render private runtime configuration from one production.env; never provision databases."""

from __future__ import annotations

import argparse
import base64
import contextlib
import fcntl
import hashlib
import ipaddress
import json
import os
import re
import secrets
import sys
import tempfile
import uuid
from pathlib import Path
from subprocess import SubprocessError
from urllib.parse import quote, urlsplit, urlunsplit

from production_bootstrap import (
    CONFIG_FILES,
    BootstrapError,
    _atomic_write,
    _compose_environments,
    _dotenv,
    _mirror_images,
    _pg_environment,
    _private_directory,
    _read_private,
    _strong_key,
    _valid_fernet_key,
)

STATE_DIR = Path.home() / ".local/state/shuzi-production-config"


class ConfigError(BootstrapError):
    ...



REQUIRED = (
    "PG_HOST",
    "METADATA_DATABASE",
    "METADATA_USER",
    "METADATA_PASSWORD",
    "CUBE_PG_DATABASE",
    "CUBE_WRITER_USER",
    "CUBE_WRITER_PASSWORD",
    "CUBE_READER_USER",
    "CUBE_READER_PASSWORD",

    "ASSISTANT_USER",
    "ASSISTANT_PASSWORD",
)
DEFAULTS = {
    "PG_PORT": "5432",
    "WEB_PORT": "5175",
    "API_PORT": "8024",
    "API_WORKERS": "4",


    "FORWARDED_ALLOW_IPS": "172.16.0.0/12",
    "CUBE_BIND_HOST": "127.0.0.1",
    "CUBE_HTTP_PORT": "4000",
    "CUBE_SQL_PORT": "15432",
}
KEYS = ("JWT_SIGNING_KEYS", "SECRET_ENCRYPTION_KEY", "CUBEJS_API_SECRET")

FERNET_KEYS = ("SECRET_ENCRYPTION_KEY", "ASSISTANT_SECRET_KEY")


BUILD_IMAGES = ("PYTHON_IMAGE", "NODE_IMAGE", "NGINX_IMAGE", "OFFICE_EXEC_NODE_IMAGE")


BUILD_REGISTRIES = ("PIP_INDEX_URL", "NPM_REGISTRY", "CRAFT_MIRROR")

CUBE_CLUSTER = ("CUBESTORE_BIND_HOST", "CUBESTORE_PORT", "CUBESTORE_NODE_ADDRESS")

MEM_LIMITS = ("API_MEM_LIMIT", "SCHEDULER_MEM_LIMIT", "CUBE_MEM_LIMIT", "CUBESTORE_MEM_LIMIT")
VOLUME_NAMES = ("SHUZI_DATA_VOLUME", "SHUZI_EXPORTS_VOLUME", "SHUZI_CODE_VOLUME")

DEPLOY_OPTIONS = ("IMAGE_REGISTRY", "CUBE_IMAGE_REGISTRY", "SHUZI_LOG_DIR", "LOG_RETENTION_DAYS")



BUILD_ONLY = (
    "BASE_IMAGE_REGISTRY",
    "AGENT_NODE_IMAGE",
    "APK_MIRROR",
    "APT_MIRROR",
    "CUBE_SOURCE_REGISTRY",
    "CRAFT_GITHUB_PROXY",
)

SMTP = ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM", "SMTP_SECURITY")
ALLOWED = (
    set(REQUIRED)
    | set(SMTP)
    | set(CUBE_CLUSTER)
    | set(DEFAULTS)
    | set(KEYS)
    | set(BUILD_IMAGES)
    | set(BUILD_REGISTRIES)
    | set(MEM_LIMITS)
    | set(BUILD_ONLY)
    | {
        "CUBE_IMAGE",
        "CUBESTORE_IMAGE",
        "API_BIND_HOST",
        "DEMO_MODE",
        "CONSOLE_BASE_URL",
        "CUBE_SQL_PUBLIC_ENDPOINT",
        "DOUBAO_APP_ID",
        "DOUBAO_APP_CALLBACK_IPS",
        "WEB_TRUSTED_PROXIES",
        "SHUZI_DEPLOYMENT_ID",
        "ASSISTANT_SECRET_KEY",

        "CUBE_PG_HOST",
        "CUBE_PG_PORT",
        "ASSISTANT_PG_HOST",
        "ASSISTANT_PG_PORT",
        "ASSISTANT_DATABASE",
        *VOLUME_NAMES,
        *DEPLOY_OPTIONS,
    }
)


def _build_source(name: str, value: str) -> str:
    valid = value.isascii() and not any(
        character.isspace() or ord(character) < 32 for character in value
    )
    if name in BUILD_IMAGES:
        valid = (
            valid
            and "://" not in value
            and "//" not in value
            and bool(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9./:_-]*(?:@sha256:[0-9a-f]{64})?", value))
        )
    else:
        try:
            url = urlsplit(value)
            valid = (
                valid and url.scheme == "https" and bool(url.hostname) and url.port in (None, 443)
            )
            valid = (
                valid
                and url.username is None
                and url.password is None
                and not (url.query or url.fragment)
            )
        except ValueError:
            valid = False
    if not valid:
        raise ConfigError(f"invalid production build source: {name}")
    return value


def _console_url(value: str) -> str:
    try:
        url = urlsplit(value)
        valid = (
            value.isascii()
            and not any(character.isspace() for character in value)
            and url.scheme in ("http", "https")
            and bool(url.hostname)
            and not (url.username or url.password or url.query or url.fragment)
            and url.port != 0
        )
    except ValueError:
        valid = False
    if not valid:
        raise ConfigError("CONSOLE_BASE_URL must be a plain http(s) address")
    return value.rstrip("/")


def _registry(value: str) -> str:


    value = value.strip().rstrip("/")
    host = value.split("/", 1)[0]
    if not (
        re.fullmatch(
            r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]{1,5})?(?:/[a-z0-9][a-z0-9._-]*)*", value
        )
        and ("." in host or ":" in host)
    ):
        raise ConfigError("IMAGE_REGISTRY must look like registry.example.com/project")
    return value


def _log_dir(value: str) -> str:
    path = value.rstrip("/")
    if not (
        re.fullmatch(r"(?:/[A-Za-z0-9_.-]+)+", path)
        and not any(part in (".", "..") for part in path.split("/"))
    ):
        raise ConfigError("SHUZI_LOG_DIR must be an absolute path such as /data/logs/shuzi")
    return path


def _host(value: str) -> str:
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        if not re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?", value):
            raise ConfigError("invalid PostgreSQL or bind host") from None
        return value
    return f"[{address}]" if address.version == 6 else str(address)


def _smtp(values: dict[str, str]) -> dict[str, str]:

    given = {name: values[name] for name in SMTP if values.get(name)}
    if not given:
        return {}
    if not given.get("SMTP_HOST"):
        raise ConfigError("SMTP_HOST is required when other SMTP_* parameters are set")
    if not given.get("SMTP_FROM"):
        raise ConfigError("SMTP_FROM is required when SMTP_HOST is set")
    if any(ord(character) < 32 for value in given.values() for character in value):
        raise ConfigError("invalid SMTP parameter")
    if not re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?", given["SMTP_HOST"]):
        raise ConfigError("invalid SMTP_HOST")
    if "SMTP_PORT" in given:
        port = given["SMTP_PORT"]
        if not re.fullmatch(r"[0-9]+", port) or not 1 <= int(port) <= 65535:
            raise ConfigError("invalid numeric production parameter: SMTP_PORT")
        given["SMTP_PORT"] = str(int(port))
    if given.get("SMTP_SECURITY", "starttls").lower() not in ("starttls", "ssl", "none"):
        raise ConfigError("SMTP_SECURITY must be starttls, ssl or none")
    return given


def _number(values: dict[str, str], name: str, maximum: int = 65535) -> str:
    value = values.get(name) or DEFAULTS[name]
    if not re.fullmatch(r"[0-9]+", value) or not 1 <= int(value) <= maximum:
        raise ConfigError(f"invalid numeric production parameter: {name}")
    return str(int(value))


def _volume_name(value: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", value):
        raise ConfigError(
            "volume names must contain only letters, digits, dots, underscores, or hyphens"
        )
    return value


def _forwarded_allow_ips(value: str) -> str:





    parts = [part.strip() for part in value.split(",") if part.strip()]
    if not parts or "*" in parts:
        raise ConfigError("FORWARDED_ALLOW_IPS must contain IP addresses or CIDR networks")
    try:
        for part in parts:
            ipaddress.ip_network(part, strict=False)
    except ValueError:
        raise ConfigError(
            "FORWARDED_ALLOW_IPS must contain IP addresses or CIDR networks"
        ) from None
    return ",".join(parts)


def _ip_list(name: str, value: str, *, allow_any: bool = True) -> str:


    parts = [part.strip() for part in value.split(",") if part.strip()]
    try:
        networks = [ipaddress.ip_network(part, strict=False) for part in parts]
    except ValueError:
        raise ConfigError(f"{name} must contain IP addresses or CIDR networks") from None
    if not allow_any and any(network.prefixlen == 0 for network in networks):
        raise ConfigError(f"{name} must not trust every address (/0)")
    return ",".join(parts)


def _endpoint(values: dict[str, str], prefix: str) -> tuple[str, str]:

    host = values.get(f"{prefix}_PG_HOST") or values["PG_HOST"]
    _host(host)
    port = values.get(f"{prefix}_PG_PORT") or values["PG_PORT"]
    if not re.fullmatch(r"[0-9]+", port) or not 1 <= int(port) <= 65535:
        raise ConfigError(f"invalid numeric production parameter: {prefix}_PG_PORT")
    return host, str(int(port))


def _database_url(
    values: dict[str, str],
    database: str,
    user: str,
    password: str,
    existing: str,
    endpoint: tuple[str, str] | None = None,
) -> str:
    pg_host, pg_port = endpoint or (values["PG_HOST"], values["PG_PORT"])
    query = ""
    if existing:
        parsed = urlsplit(existing)
        if parsed.scheme in {"postgres", "postgresql", "postgresql+psycopg"} and all(
            (parsed.hostname, parsed.username, parsed.password, parsed.path.strip("/"))
        ):
            previous = _pg_environment(existing)
            try:
                previous_host = _host(previous["PGHOST"]).lower()
            except BootstrapError:

                previous_host = None
            if previous_host == _host(pg_host).lower() and previous["PGPORT"] == pg_port:
                query = parsed.query
    netloc = (
        f"{quote(values[user], safe='')}:{quote(values[password], safe='')}"
        f"@{_host(pg_host)}:{pg_port}"
    )
    return urlunsplit(
        (
            "postgresql+psycopg",
            netloc,
            "/" + quote(values[database], safe=""),
            query,
            "",
        )
    )


def _key(
    name: str,
    source: dict[str, str],
    environments: list[dict[str, str]],
    remembered: dict[str, str] | None = None,
) -> str:
    def valid(value: str) -> bool:
        if name in FERNET_KEYS:
            return _valid_fernet_key(value)
        if name == "JWT_SIGNING_KEYS":
            parts = [part.strip() for part in value.split(",") if part.strip()]
            return bool(parts) and all(_strong_key(part) for part in parts)
        return _strong_key(value)

    existing = {env[name] for env in environments if env.get(name) and valid(env[name])}
    supplied = source.get(name, "")
    if len(existing) > 1 or (supplied and existing and supplied not in existing):
        raise ConfigError(f"existing production keys disagree: {name}")
    if supplied:
        if not valid(supplied):
            raise ConfigError(f"invalid production key: {name}")
        return supplied
    if existing:
        return existing.pop()



    if remembered and remembered.get(name) and valid(remembered[name]):
        return remembered[name]
    if name in FERNET_KEYS:
        if any(env.get(name) for env in environments):
            raise ConfigError("existing encryption key is invalid; automatic replacement refused")
        return base64.urlsafe_b64encode(secrets.token_bytes(32)).decode()
    return secrets.token_urlsafe(48)


def _render(
    repo: Path,
    source: dict[str, str],
    existing: list[dict[str, str]],
    remembered: dict[str, str] | None = None,
) -> list[dict[str, str]]:



    unknown = sorted(set(source) - ALLOWED)
    if unknown:

        print("production_configuration_ignored: " + ", ".join(unknown), file=sys.stderr)
    values = {name: value for name, value in source.items() if name in ALLOWED}
    for name in REQUIRED:
        value = values.get(name, "")
        if not value or any(ord(character) < 32 for character in value):
            raise ConfigError(f"missing production parameter: {name}")
        if any(marker in value.upper() for marker in ("REPLACE_WITH", "REPLACE_ME", "CHANGE_ME")):
            raise ConfigError(f"placeholder production parameter: {name}")
    _host(values["PG_HOST"])
    values["PG_PORT"] = _number(values, "PG_PORT")
    cube_endpoint = _endpoint(values, "CUBE")
    assistant_endpoint = _endpoint(values, "ASSISTANT")
    values["ASSISTANT_DATABASE"] = values.get("ASSISTANT_DATABASE") or values["METADATA_DATABASE"]
    if values["METADATA_DATABASE"] == values["CUBE_PG_DATABASE"] and cube_endpoint == (
        values["PG_HOST"],
        values["PG_PORT"],
    ):
        raise ConfigError("metadata and Cube snapshot databases must be separate")



    demo = values.get("DEMO_MODE") or "false"
    if demo not in ("true", "false"):
        raise ConfigError("DEMO_MODE must be true or false")
    backend, cube, api, scheduler = [env.copy() for env in existing]
    metadata = _database_url(
        values,
        "METADATA_DATABASE",
        "METADATA_USER",
        "METADATA_PASSWORD",
        (backend | api).get("DATABASE_URL", ""),
    )
    writer = _database_url(
        values,
        "CUBE_PG_DATABASE",
        "CUBE_WRITER_USER",
        "CUBE_WRITER_PASSWORD",
        scheduler.get("CUBE_SNAPSHOT_DATABASE_URL", ""),
        cube_endpoint,
    )
    keys = {name: _key(name, values, existing, remembered) for name in KEYS}
    for env in (backend, api, scheduler):
        env.update(keys)
        env.update(
            DATABASE_URL=metadata,
            DEV_SKIP_AUTH="false",
            DEMO_MODE=demo,
            DEMO_ALLOW_WITH_AUTH=demo,
            CUBE_URL="http://cube:4000",
        )
        env.pop("CUBE_URLS", None)
        if values.get("CONSOLE_BASE_URL"):
            env["CONSOLE_BASE_URL"] = _console_url(values["CONSOLE_BASE_URL"])
        env.pop("CUBE_SQL_PUBLIC_ENDPOINT", None)
        if values.get("CUBE_SQL_PUBLIC_ENDPOINT"):
            if not re.fullmatch(r"[A-Za-z0-9.-]+:[0-9]{1,5}", values["CUBE_SQL_PUBLIC_ENDPOINT"]):
                raise ConfigError("CUBE_SQL_PUBLIC_ENDPOINT must be host:port")
            env["CUBE_SQL_PUBLIC_ENDPOINT"] = values["CUBE_SQL_PUBLIC_ENDPOINT"]

        env.pop("DOUBAO_APP_ID", None)
        if values.get("DOUBAO_APP_ID"):
            if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", values["DOUBAO_APP_ID"]):
                raise ConfigError("DOUBAO_APP_ID has an invalid value")
            env["DOUBAO_APP_ID"] = values["DOUBAO_APP_ID"]
        env.pop("DOUBAO_APP_CALLBACK_IPS", None)
        if values.get("DOUBAO_APP_CALLBACK_IPS"):
            env["DOUBAO_APP_CALLBACK_IPS"] = _ip_list(
                "DOUBAO_APP_CALLBACK_IPS", values["DOUBAO_APP_CALLBACK_IPS"]
            )
        if values.get("SHUZI_DEPLOYMENT_ID"):
            if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", values["SHUZI_DEPLOYMENT_ID"]):
                raise ConfigError("SHUZI_DEPLOYMENT_ID must be 1-64 letters, digits, . _ -")
            env["SHUZI_DEPLOYMENT_ID"] = values["SHUZI_DEPLOYMENT_ID"]
    smtp = _smtp(values)
    for env in (backend, api, scheduler):
        for name in SMTP:
            env.pop(name, None)
        env.update(smtp)
    for env in (backend, api):
        env.pop("CUBE_SNAPSHOT_DATABASE_URL", None)
        env.pop("CUBE_SNAPSHOT_READER", None)
    scheduler.update(
        CUBE_SNAPSHOT_DATABASE_URL=writer,
        CUBE_SNAPSHOT_READER=values["CUBE_READER_USER"],
    )
    cube.update(
        CUBE_PG_HOST=cube_endpoint[0],
        CUBE_PG_PORT=cube_endpoint[1],
        CUBE_PG_DATABASE=values["CUBE_PG_DATABASE"],
        CUBE_READER_USER=values["CUBE_READER_USER"],
        CUBE_READER_PASSWORD=values["CUBE_READER_PASSWORD"],
        CUBEJS_API_SECRET=keys["CUBEJS_API_SECRET"],

        ASSISTANT_DATABASE_URL=_database_url(
            values,
            "ASSISTANT_DATABASE",
            "ASSISTANT_USER",
            "ASSISTANT_PASSWORD",
            cube.get("ASSISTANT_DATABASE_URL", ""),
            assistant_endpoint,
        ),

        ASSISTANT_SECRET_KEY=_key("ASSISTANT_SECRET_KEY", values, existing, remembered),
    )

    cube["CONSOLE_BASE_URL"] = (
        _console_url(values["CONSOLE_BASE_URL"]) if values.get("CONSOLE_BASE_URL") else ""
    )

    cube["WEB_TRUSTED_PROXIES"] = _ip_list(
        "WEB_TRUSTED_PROXIES", values.get("WEB_TRUSTED_PROXIES", ""), allow_any=False
    )
    cube["FORWARDED_ALLOW_IPS"] = _forwarded_allow_ips(
        values.get("FORWARDED_ALLOW_IPS") or DEFAULTS["FORWARDED_ALLOW_IPS"]
    )
    for name in (
        "WEB_PORT",
        "API_PORT",
        "CUBE_HTTP_PORT",
        "CUBE_SQL_PORT",
        "API_WORKERS",
    ):
        cube[name] = _number(values, name, 32 if name == "API_WORKERS" else 65535)
    bind = values.get("CUBE_BIND_HOST") or DEFAULTS["CUBE_BIND_HOST"]
    try:
        cube["CUBE_BIND_HOST"] = str(ipaddress.ip_address(bind))
    except ValueError:
        raise ConfigError("Cube bind host must be an IP address") from None



    registry = _registry(values["IMAGE_REGISTRY"]) if values.get("IMAGE_REGISTRY") else ""
    if registry:
        cube["IMAGE_REGISTRY"] = registry
    else:
        cube.pop("IMAGE_REGISTRY", None)

    cube_registry = (
        _registry(values["CUBE_IMAGE_REGISTRY"]) if values.get("CUBE_IMAGE_REGISTRY") else ""
    )
    if cube_registry:
        cube["CUBE_IMAGE_REGISTRY"] = cube_registry
    else:
        cube.pop("CUBE_IMAGE_REGISTRY", None)
    if cube_registry or registry:
        api["CUBE_IMAGE_MIRROR"] = cube_registry or registry
    registry = cube_registry or registry
    for name in ("CUBE_IMAGE", "CUBESTORE_IMAGE"):
        kept = _kept_cube_image(name, cube)
        supplied = values.get(name, "")
        if not supplied and registry:



            supplied = f"{registry}/" + (
                kept or _mirror_images(repo)[name].removeprefix("docker.1ms.run/")
            )
        image = supplied or cube.get(name, "")
        if image:
            default = _mirror_images(repo)[name].removeprefix("docker.1ms.run/")
            known = {default, kept} - {""}
            digests = "|".join(re.escape(item.split("@")[-1]) for item in sorted(known))
            if not re.fullmatch(r"[A-Za-z0-9./:_-]+@(?:" + digests + ")", image):

                prefix, separator, _ = image.partition("/cubejs/")
                host = prefix.split("/", 1)[0]
                mirrored = (
                    bool(separator)
                    and ("." in host or ":" in host)
                    and bool(re.fullmatch(r"[A-Za-z0-9.:-]+(?:/[A-Za-z0-9._-]+)*", prefix))
                )
                if supplied or not (mirrored or image.startswith("cubejs/")):
                    raise ConfigError("Cube image override must retain the pinned digest")


                image = f"{prefix}/{default}" if mirrored else default
            cube[name] = image
    if values.get("SHUZI_LOG_DIR"):
        cube["SHUZI_LOG_DIR"] = _log_dir(values["SHUZI_LOG_DIR"])
    if values.get("LOG_RETENTION_DAYS"):
        days = values["LOG_RETENTION_DAYS"]
        if not re.fullmatch(r"[0-9]+", days) or not 1 <= int(days) <= 3650:
            raise ConfigError("LOG_RETENTION_DAYS must be a number of days")
        cube["LOG_RETENTION_DAYS"] = str(int(days))
    for name in VOLUME_NAMES:
        if values.get(name):
            cube[name] = _volume_name(values[name])
    for name in ("API_BIND_HOST", "CUBESTORE_BIND_HOST"):
        if values.get(name):
            try:
                cube[name] = str(ipaddress.ip_address(values[name]))
            except ValueError:
                raise ConfigError(f"{name} must be an IP address") from None
    for name in MEM_LIMITS:
        if values.get(name):
            if not re.fullmatch(r"[1-9][0-9]*[mg]", values[name]):
                raise ConfigError(f"invalid memory limit: {name}")
            cube[name] = values[name]
    if values.get("CUBESTORE_PORT"):
        cube["CUBESTORE_PORT"] = _number(values, "CUBESTORE_PORT")
    if values.get("CUBESTORE_NODE_ADDRESS"):
        host, separator, port = values["CUBESTORE_NODE_ADDRESS"].rpartition(":")
        if not separator or not re.fullmatch(r"[0-9]+", port) or not 1 <= int(port) <= 65535:
            raise ConfigError("Cube Store node address must be host:port")
        cube["CUBESTORE_NODE_ADDRESS"] = f"{_host(host.strip('[]'))}:{int(port)}"
    for name in (*BUILD_IMAGES, *BUILD_REGISTRIES):
        value = values.get(name) or cube.get(name, "")
        if value:
            cube[name] = _build_source(name, value)
    return [backend, cube, api, scheduler]


def _paths(repo: Path) -> list[Path]:
    if not repo.is_dir() or any(path.is_symlink() for path in (repo, *repo.parents)):
        raise ConfigError("production repository must not contain symlink parents")
    paths = [repo / name for name in CONFIG_FILES]
    for path in paths:
        if any(parent.is_symlink() for parent in path.parents):
            raise ConfigError("runtime configuration path must not contain symlinks")
        if path.exists() or path.is_symlink():
            _read_private(path)
    return paths


REMEMBERED_KEYS = (*KEYS, "ASSISTANT_SECRET_KEY")


def _load_keys(state: Path) -> dict[str, str]:
    path = state / "keys.json"
    if not path.exists() and not path.is_symlink():
        return {}
    loaded = json.loads(_read_private(path))
    return {k: v for k, v in loaded.items() if k in REMEMBERED_KEYS and isinstance(v, str)}


def _remember_keys(state: Path, rendered: list[dict[str, str]]) -> None:
    keys = {name: value for name in REMEMBERED_KEYS for env in rendered if (value := env.get(name))}
    content = json.dumps(keys, sort_keys=True).encode()
    path = state / "keys.json"
    if (path.exists() or path.is_symlink()) and _read_private(path) == content:
        return
    _atomic_write(path, content)
    path.chmod(0o600)


def _configure(
    repo: Path, *, apply: bool, state: Path | None, remembered: dict[str, str] | None = None
) -> bool:
    source = repo / "production.env"
    if not source.exists() and not source.is_symlink():
        return False
    paths = _paths(repo)
    _read_private(source)
    originals = {path: _read_private(path) for path in paths if path.exists()}
    with tempfile.TemporaryDirectory(prefix="shuzi-config-") as temporary:
        directory = Path(temporary)
        present = [path for path in paths if path in originals]
        parsed = _compose_environments([source, *present], directory, source)
        mapping = dict(zip(present, parsed[1:], strict=True))
        environments = [mapping.get(path, {}) for path in paths]
        rendered = _render(repo, parsed[0], environments, remembered)
        candidates = [directory / str(index) for index in range(len(paths))]
        contents = [_dotenv(env) for env in rendered]
        for path, content in zip(candidates, contents, strict=True):
            _atomic_write(path, content)
        if _compose_environments(candidates, directory, source) != rendered:
            raise ConfigError("generated production configuration failed round-trip validation")
        if apply:
            assert state is not None

            _remember_keys(state, rendered)
        if not apply or all(
            originals.get(path) == content for path, content in zip(paths, contents, strict=True)
        ):
            return True
        assert state is not None
        backup = state / ("backup-" + uuid.uuid4().hex)
        _private_directory(backup)
        for path, content in originals.items():
            _atomic_write(backup / path.relative_to(repo).as_posix().replace("/", "_"), content)
        for path in paths:
            current = _read_private(path) if path.exists() or path.is_symlink() else None
            if current != originals.get(path):
                raise ConfigError("runtime configuration changed during preparation")
        changed: list[tuple[Path, bytes]] = []
        try:
            for path, content in zip(paths, contents, strict=True):
                path.parent.mkdir(parents=True, exist_ok=True)
                _atomic_write(path, content)
                changed.append((path, content))
        except (OSError, BootstrapError):
            for path, content in reversed(changed):
                if _read_private(path) != content:
                    raise ConfigError(
                        "configuration recovery stopped after concurrent modification"
                    ) from None
                if path in originals:
                    _atomic_write(path, originals[path])
                else:
                    path.unlink()
            raise ConfigError("configuration write failed; previous files restored") from None
    return True


def _cube_tail(image: str) -> str:

    if image.startswith("cubejs/"):
        return image
    _, separator, rest = image.partition("/cubejs/")
    return "cubejs/" + rest if separator else ""


def _kept_cube_image(name: str, existing: dict[str, str]) -> str:


    if name == "CUBE_IMAGE":
        version = existing.get("CUBE_VERSION", "")
        pattern = r"cubejs/cube:v{}-jdk@sha256:[0-9a-f]{{64}}"
    else:
        version = existing.get("CUBESTORE_VERSION") or existing.get("CUBE_VERSION", "")
        pattern = r"cubejs/cubestore:v{}@sha256:[0-9a-f]{{64}}"
    tail = _cube_tail(existing.get(name, ""))
    if re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version) and re.fullmatch(
        pattern.format(re.escape(version)), tail
    ):
        return tail
    return ""


def configure(repo: Path, *, apply: bool = False) -> bool:
    repo = repo.absolute()
    if not (repo / "production.env").exists() and not (repo / "production.env").is_symlink():
        return False
    _paths(repo)
    repo = Path(os.path.abspath(repo))
    state = STATE_DIR / hashlib.sha256(str(repo).encode()).hexdigest()[:16]
    if state.is_relative_to(repo):
        raise ConfigError("private configuration state must be outside the repository")
    if not apply:
        return _configure(
            repo, apply=False, state=None, remembered=_load_keys(state) if state.is_dir() else {}
        )
    _private_directory(STATE_DIR)
    _private_directory(state)
    lock = state / "lock"
    if lock.exists() or lock.is_symlink():
        _read_private(lock)
    descriptor = os.open(lock, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "r+b") as stream:
        fcntl.flock(stream, fcntl.LOCK_EX)
        return _configure(repo, apply=True, state=state, remembered=_load_keys(state))


def initialize(repo: Path) -> None:
    if not repo.is_dir() or any(path.is_symlink() for path in (repo, *repo.parents)):
        raise ConfigError("production repository must not contain symlink parents")
    template = repo / "production.env.example"
    if template.is_symlink() or not template.is_file():
        raise ConfigError("production configuration template is unavailable")
    content = template.read_bytes()
    descriptor = os.open(
        repo / "production.env",
        os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW,
        0o600,
    )
    with os.fdopen(descriptor, "wb") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())


def _redact(message: str, repo: Path) -> str:

    message = re.sub(r"(://)[^/@\s]*@", r"\1***@", message)
    secrets_ = []
    for path in (repo / name for name in ("production.env", *CONFIG_FILES)):
        try:
            lines = path.read_text().splitlines()
        except (OSError, UnicodeDecodeError):
            continue
        for line in lines:
            name, separator, raw = line.partition("=")
            if not separator or not re.search(r"PASSWORD|SECRET|KEY|TOKEN|URL", name):
                continue
            raw = raw.strip()

            candidates = {raw, raw.strip("'\""), raw.strip("'").replace("\\'", "'")}
            if raw.startswith('"'):
                with contextlib.suppress(ValueError):
                    candidates.add(json.loads(raw).replace("$$", "$"))
            secrets_.extend(value for value in candidates if len(value) >= 4)
    for value in sorted(set(secrets_), key=len, reverse=True):
        message = message.replace(value, "***")
    return message


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-path", type=Path, default=Path.cwd())
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true")
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--init", action="store_true")
    arguments = parser.parse_args(argv)
    try:
        if arguments.init:
            initialize(arguments.repo_path.absolute())
            print("production_configuration_template_created")
        else:
            configured = configure(arguments.repo_path, apply=arguments.apply)
            if configured:
                print(
                    "production_configuration_applied"
                    if arguments.apply
                    else "production_configuration_valid"
                )
            else:
                print("production_configuration_skipped: production.env not provided")
        return 0
    except (BootstrapError, OSError, ValueError, TypeError, KeyError, SubprocessError) as error:

        detail = getattr(error, "detail", "")
        message = f"{type(error).__name__}: {error}" + (f"\n{detail.strip()}" if detail else "")
        print(
            f"production_configuration_failed: {_redact(message, arguments.repo_path)}",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
