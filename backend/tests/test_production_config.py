from __future__ import annotations

import base64
import importlib.util
import json
import os
import re
import shutil
import stat
import subprocess
from pathlib import Path
from types import ModuleType
from urllib.parse import parse_qs, unquote, urlsplit

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/production_config.py"
CONFIG_FILES = ("backend/.env", "cube/.env", "cube/api.env", "cube/scheduler.env")
FERNET = base64.urlsafe_b64encode(b"\x09" * 32).decode()
JWT = "config-existing-jwt-secret-0123456789"
CUBE = "config-existing-cube-secret-0123456789"
PASSWORDS = {
    "METADATA_PASSWORD": "config-meta@/:$'\"\\ with-spaces",
    "CUBE_WRITER_PASSWORD": "config-writer@/:$'\"\\ with-spaces",
    "CUBE_READER_PASSWORD": "config-reader@/:$'\"\\ with-spaces",
    "ASSISTANT_PASSWORD": "config-assistant@/:$'\"\\ with-spaces",
}


def _load(monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    monkeypatch.syspath_prepend(str(SCRIPT.parent))
    specification = importlib.util.spec_from_file_location("production_config_under_test", SCRIPT)
    assert specification is not None and specification.loader is not None
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    return module


def _read_fixture(path: Path) -> dict[str, str]:

    return {
        key: json.loads(value).replace("$$", "$")
        for line in path.read_text().splitlines()
        if line and not line.startswith("#")
        for key, _, value in [line.partition("=")]
    }


def _write(module: ModuleType, path: Path, values: dict[str, str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(module._dotenv(values))
    path.chmod(0o600)


def _snapshot(repo: Path) -> dict[str, tuple[bytes, int]]:
    return {
        relative: ((repo / relative).read_bytes(), stat.S_IMODE((repo / relative).stat().st_mode))
        for relative in CONFIG_FILES
    }


def _no_backups(module: ModuleType) -> None:
    assert not any(path.name.startswith("backup-") for path in module.STATE_DIR.rglob("*"))


@pytest.fixture
def configuration(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[ModuleType, Path, dict[str, str]]:
    module = _load(monkeypatch)
    repo = tmp_path / "repository"
    repo.mkdir()
    state = tmp_path / "private-state"
    monkeypatch.setattr(module, "STATE_DIR", state)
    values = {
        "PG_HOST": "project-pg.internal",
        "PG_PORT": "5432",
        "METADATA_DATABASE": "project_metadata",
        "METADATA_USER": "project_metadata_user",
        "CUBE_PG_DATABASE": "project_snapshots",
        "CUBE_WRITER_USER": "project_writer",
        "CUBE_READER_USER": "project_reader",
        "ASSISTANT_USER": "project_assistant",
        **PASSWORDS,
        "JWT_SIGNING_KEYS": "",
        "SECRET_ENCRYPTION_KEY": "",
        "CUBEJS_API_SECRET": "",
    }
    original = {
        "DATABASE_URL": "postgresql+psycopg://legacy:legacy-private-password@legacy-pg:5432/old_db",
        "DEV_SKIP_AUTH": "true",
        "DEMO_MODE": "true",
        "DEMO_ALLOW_WITH_AUTH": "true",
        "JWT_SIGNING_KEYS": JWT,
        "SECRET_ENCRYPTION_KEY": FERNET,
        "CUBEJS_API_SECRET": CUBE,
        "CUBE_SNAPSHOT_DATABASE_URL": "postgresql+psycopg://legacy:legacy-writer-password@legacy-pg:5432/old_snapshots",
        "CUBE_URL": "http://legacy-cube:4000",
        "CUBE_URLS": "http://legacy-cube:4000",
    }
    for relative in CONFIG_FILES:
        _write(module, repo / relative, {**original, "PRESERVED_SETTING": relative})
    _write(module, repo / "production.env", values)

    def compose(paths: list[Path], directory: Path, cube_env: Path) -> list[dict[str, str]]:
        assert directory.is_dir() and stat.S_IMODE(directory.stat().st_mode) == 0o700
        assert cube_env.is_file()
        return [_read_fixture(path) for path in paths]

    monkeypatch.setattr(module, "_compose_environments", compose)
    return module, repo, values


def test_production_configuration_has_a_callable_public_entrypoint(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert SCRIPT.is_file(), "The production configuration entrypoint is not implemented"
    module = _load(monkeypatch)
    assert callable(module.configure)


@pytest.mark.parametrize("apply", [False, True])
def test_missing_unified_configuration_keeps_legacy_files_untouched(
    configuration: tuple[ModuleType, Path, dict[str, str]], apply: bool
) -> None:
    module, repo, _ = configuration
    (repo / "production.env").unlink()
    before = _snapshot(repo)
    assert module.configure(repo, apply=apply) is False
    assert _snapshot(repo) == before
    assert not module.STATE_DIR.exists()


def test_check_validates_without_persistent_files(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, _ = configuration
    before, source = _snapshot(repo), (repo / "production.env").read_bytes()
    assert module.configure(repo) is True
    assert _snapshot(repo) == before
    assert (repo / "production.env").read_bytes() == source
    assert not module.STATE_DIR.exists()
    assert set(path.relative_to(repo).as_posix() for path in repo.rglob("*") if path.is_file()) == {
        "production.env",
        *CONFIG_FILES,
    }


def test_apply_separates_roles_encodes_passwords_and_preserves_settings_and_keys(
    configuration: tuple[ModuleType, Path, dict[str, str]], capsys: pytest.CaptureFixture[str]
) -> None:
    module, repo, values = configuration
    values.update(
        WEB_PORT="6180",
        API_PORT="8084",
        API_WORKERS="6",
        CUBE_BIND_HOST="127.0.0.1",
        CUBE_HTTP_PORT="4040",
        CUBE_SQL_PORT="15440",
        SHUZI_DATA_VOLUME="legacy_data",
        SHUZI_EXPORTS_VOLUME="legacy_exports",
        SHUZI_CODE_VOLUME="legacy_code",
    )
    _write(module, repo / "production.env", values)
    originals = _snapshot(repo)
    assert module.configure(repo, apply=True) is True
    environments = [_read_fixture(repo / relative) for relative in CONFIG_FILES]
    backend, cube, api, scheduler = environments
    for relative, env in zip(CONFIG_FILES, environments, strict=True):
        assert env["PRESERVED_SETTING"] == relative
        assert stat.S_IMODE((repo / relative).stat().st_mode) == 0o600
    for env in (backend, api, scheduler):
        parsed = urlsplit(env["DATABASE_URL"])
        assert (parsed.hostname, parsed.port, unquote(parsed.path)) == (
            values["PG_HOST"],
            5432,
            "/project_metadata",
        )
        assert unquote(parsed.username or "") == values["METADATA_USER"]
        assert unquote(parsed.password or "") == PASSWORDS["METADATA_PASSWORD"]
        assert PASSWORDS["METADATA_PASSWORD"] not in env["DATABASE_URL"]
        assert env["DEV_SKIP_AUTH"] == env["DEMO_MODE"] == env["DEMO_ALLOW_WITH_AUTH"] == "false"
        assert env["CUBE_URL"] == "http://cube:4000"
        assert "CUBE_URLS" not in env
        assert env["JWT_SIGNING_KEYS"] == JWT
        assert env["SECRET_ENCRYPTION_KEY"] == FERNET
        assert env["CUBEJS_API_SECRET"] == CUBE
    assert "CUBE_SNAPSHOT_DATABASE_URL" not in backend
    assert "CUBE_SNAPSHOT_DATABASE_URL" not in api
    writer = urlsplit(scheduler["CUBE_SNAPSHOT_DATABASE_URL"])
    assert (writer.hostname, writer.port, unquote(writer.path)) == (
        values["PG_HOST"],
        5432,
        "/project_snapshots",
    )
    assert unquote(writer.username or "") == values["CUBE_WRITER_USER"]
    assert unquote(writer.password or "") == PASSWORDS["CUBE_WRITER_PASSWORD"]
    assert scheduler["CUBE_SNAPSHOT_READER"] == values["CUBE_READER_USER"]
    assert cube["CUBE_PG_HOST"] == values["PG_HOST"]
    assert cube["CUBE_PG_DATABASE"] == values["CUBE_PG_DATABASE"]
    assert cube["CUBE_READER_USER"] == values["CUBE_READER_USER"]
    assert cube["CUBE_READER_PASSWORD"] == PASSWORDS["CUBE_READER_PASSWORD"]
    assert (
        cube["SHUZI_DATA_VOLUME"],
        cube["SHUZI_EXPORTS_VOLUME"],
        cube["SHUZI_CODE_VOLUME"],
    ) == ("legacy_data", "legacy_exports", "legacy_code")

    assistant = urlsplit(cube["ASSISTANT_DATABASE_URL"])
    assert (assistant.hostname, unquote(assistant.path)) == (values["PG_HOST"], "/project_metadata")
    assert unquote(assistant.username or "") == values["ASSISTANT_USER"]
    assert unquote(assistant.password or "") == PASSWORDS["ASSISTANT_PASSWORD"]
    assert all("ASSISTANT_DATABASE_URL" not in env for env in (backend, api, scheduler))
    for key in (
        "WEB_PORT",
        "API_PORT",
        "API_WORKERS",
        "CUBE_BIND_HOST",
        "CUBE_HTTP_PORT",
        "CUBE_SQL_PORT",
    ):
        assert cube[key] == values[key]
    output = capsys.readouterr()
    assert all(
        secret not in output.out + output.err for secret in (*PASSWORDS.values(), JWT, FERNET, CUBE)
    )
    backups = [path for path in module.STATE_DIR.rglob("*") if path.is_file()]
    assert {content for content, _ in originals.values()} <= {path.read_bytes() for path in backups}
    assert all(stat.S_IMODE(path.stat().st_mode) == 0o600 for path in backups)
    assert all(
        stat.S_IMODE(path.stat().st_mode) == 0o700
        for path in [module.STATE_DIR, *module.STATE_DIR.rglob("*")]
        if path.is_dir()
    )
    after = _snapshot(repo)
    backup_names = {path.relative_to(module.STATE_DIR) for path in backups}
    assert module.configure(repo, apply=True) is True
    assert _snapshot(repo) == after
    assert {
        path.relative_to(module.STATE_DIR) for path in module.STATE_DIR.rglob("*") if path.is_file()
    } == backup_names


def test_PG_对外加密入口写进后端配置_格式不对就拒绝(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, values = configuration
    values["CUBE_SQL_PUBLIC_ENDPOINT"] = "https://bi.example.com"
    _write(module, repo / "production.env", values)
    with pytest.raises(module.ConfigError, match="CUBE_SQL_PUBLIC_ENDPOINT"):
        module.configure(repo, apply=True)
    values["CUBE_SQL_PUBLIC_ENDPOINT"] = "bi.example.com:15432"
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    name = "CUBE_SQL_PUBLIC_ENDPOINT"
    assert _read_fixture(repo / "backend/.env")[name] == "bi.example.com:15432"
    values[name] = ""
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    assert name not in _read_fixture(repo / "backend/.env")


def test_豆包应用插件的两项参数写进后端配置_清空就收回(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, values = configuration
    values["DOUBAO_APP_ID"] = "bad id"
    _write(module, repo / "production.env", values)
    with pytest.raises(module.ConfigError, match="DOUBAO_APP_ID"):
        module.configure(repo, apply=True)
    values.update(DOUBAO_APP_ID="app_123", DOUBAO_APP_CALLBACK_IPS="10.0.0.1,10.0.0.2")
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    written = _read_fixture(repo / "backend/.env")
    assert written["DOUBAO_APP_ID"] == "app_123"
    assert written["DOUBAO_APP_CALLBACK_IPS"] == "10.0.0.1,10.0.0.2"
    values.update(DOUBAO_APP_ID="", DOUBAO_APP_CALLBACK_IPS="")
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    assert not {"DOUBAO_APP_ID", "DOUBAO_APP_CALLBACK_IPS"} & set(
        _read_fixture(repo / "backend/.env")
    )


def test_来源IP清单按网段解析_可信网关写进编排插值(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, values = configuration
    values.update(
        DOUBAO_APP_CALLBACK_IPS="36.150.74.0/24, 10.0.0.1", WEB_TRUSTED_PROXIES="172.27.0.1"
    )
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    assert (
        _read_fixture(repo / "backend/.env")["DOUBAO_APP_CALLBACK_IPS"] == "36.150.74.0/24,10.0.0.1"
    )
    assert _read_fixture(repo / "cube/.env")["WEB_TRUSTED_PROXIES"] == "172.27.0.1"
    for name, bad in (
        ("DOUBAO_APP_CALLBACK_IPS", "1.2.3.4/99"),
        ("WEB_TRUSTED_PROXIES", "a;b"),
        ("WEB_TRUSTED_PROXIES", "172.27.0.1, 0.0.0.0/0"),
        ("WEB_TRUSTED_PROXIES", "::/0"),
    ):
        _write(module, repo / "production.env", {**values, name: bad})
        with pytest.raises(module.ConfigError, match=name):
            module.configure(repo, apply=True)


@pytest.mark.parametrize("supplied", [True, False])
def test_build_sources_are_centralized_without_changing_runtime_credentials(
    configuration: tuple[ModuleType, Path, dict[str, str]], supplied: bool
) -> None:
    module, repo, values = configuration
    sources = {
        "PYTHON_IMAGE": "docker.1ms.run/library/python:3.12-slim",
        "NODE_IMAGE": "docker.1ms.run/library/node:22-alpine",
        "NGINX_IMAGE": "docker.1ms.run/library/nginx:1.27-alpine",
        "OFFICE_EXEC_NODE_IMAGE": "docker.1ms.run/library/node:24-alpine",
        "PIP_INDEX_URL": "https://pypi.tuna.tsinghua.edu.cn/simple",
        "NPM_REGISTRY": "https://registry.npmmirror.com",
    }
    if supplied:
        values.update(sources)
    else:
        cube = _read_fixture(repo / "cube/.env") | sources
        _write(module, repo / "cube/.env", cube)
        values.update({key: "" for key in sources})
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    for name, expected in sources.items():
        assert _read_fixture(repo / "cube/.env")[name] == expected
        assert all(
            name not in _read_fixture(repo / file) for file in CONFIG_FILES if file != "cube/.env"
        )
    for file in ("backend/.env", "cube/api.env", "cube/scheduler.env"):
        assert _read_fixture(repo / file)["JWT_SIGNING_KEYS"] == JWT
        assert _read_fixture(repo / file)["SECRET_ENCRYPTION_KEY"] == FERNET


@pytest.mark.parametrize(
    "name,value",
    [
        ("PIP_INDEX_URL", "http://mirror.example/simple"),
        ("NPM_REGISTRY", "https://user:private-password@mirror.example"),
        ("PIP_INDEX_URL", "https://mirror.example/simple?token=private-token"),
        ("NPM_REGISTRY", "https://mirror.example/#fragment"),
        ("PIP_INDEX_URL", "https://mirror.example:invalid/simple"),
        ("PYTHON_IMAGE", "python:3.12-slim\nENV PRIVATE=token"),
        ("NODE_IMAGE", "https://docker.1ms.run/library/node:22-alpine"),
        ("NGINX_IMAGE", "nginx:1.27-alpine;echo unsafe"),
    ],
)
def test_unsafe_build_sources_fail_before_any_private_configuration_is_written(
    configuration: tuple[ModuleType, Path, dict[str, str]],
    name: str,
    value: str,
    capsys: pytest.CaptureFixture[str],
) -> None:
    module, repo, values = configuration
    before = _snapshot(repo)
    values[name] = value
    _write(module, repo / "production.env", values)
    with pytest.raises(module.BootstrapError):
        module.configure(repo, apply=True)
    assert _snapshot(repo) == before
    assert value not in capsys.readouterr().out


def test_initial_keys_are_strong_consistent_and_reused_on_second_apply(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, _ = configuration
    fields = ("JWT_SIGNING_KEYS", "SECRET_ENCRYPTION_KEY", "CUBEJS_API_SECRET")
    for relative in CONFIG_FILES:
        values = _read_fixture(repo / relative)
        for field in fields:
            values.pop(field)
        _write(module, repo / relative, values)
    assert module.configure(repo, apply=True) is True
    environments = [_read_fixture(repo / relative) for relative in CONFIG_FILES]
    for field in fields:
        generated = environments[0][field]
        assert len(generated) >= 32
        assert all(
            env[field] == generated for env in (environments[0], environments[2], environments[3])
        )
        if field == "SECRET_ENCRYPTION_KEY":
            assert len(base64.b64decode(generated, altchars=b"-_", validate=True)) == 32
    assert environments[1]["CUBEJS_API_SECRET"] == environments[0]["CUBEJS_API_SECRET"]
    before = _snapshot(repo)
    assert module.configure(repo, apply=True) is True
    assert _snapshot(repo) == before


def test_assistant_gets_its_own_stable_encryption_key_only_in_compose_env(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, _ = configuration
    assert module.configure(repo, apply=True) is True
    environments = [_read_fixture(repo / relative) for relative in CONFIG_FILES]
    key = environments[1]["ASSISTANT_SECRET_KEY"]
    assert len(base64.b64decode(key, altchars=b"-_", validate=True)) == 32
    assert key != environments[0]["SECRET_ENCRYPTION_KEY"]
    assert all("ASSISTANT_SECRET_KEY" not in environments[i] for i in (0, 2, 3))
    before = _snapshot(repo)
    assert module.configure(repo, apply=True) is True
    assert _snapshot(repo) == before


@pytest.mark.parametrize(
    "existing", [JWT + ",", JWT + ",," + "config-second-jwt-secret-0123456789"]
)
def test_existing_jwt_rotation_list_keeps_legal_empty_separators(
    configuration: tuple[ModuleType, Path, dict[str, str]], existing: str
) -> None:
    module, repo, _ = configuration
    for relative in CONFIG_FILES:
        values = _read_fixture(repo / relative)
        values["JWT_SIGNING_KEYS"] = existing
        _write(module, repo / relative, values)
    assert module.configure(repo, apply=True) is True
    for relative in ("backend/.env", "cube/api.env", "cube/scheduler.env"):
        values = _read_fixture(repo / relative)
        assert values["JWT_SIGNING_KEYS"] == existing
        assert values["CUBEJS_API_SECRET"] == CUBE
    before = _snapshot(repo)
    assert module.configure(repo, apply=True) is True
    assert _snapshot(repo) == before


def test_equivalent_repository_paths_share_private_state_lock(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, _ = configuration
    intermediate = repo.parent / "alias-dir"
    intermediate.mkdir()
    alias = intermediate / ".." / repo.name
    assert alias.is_dir()
    assert module.configure(repo, apply=True) is True
    locks = {path.relative_to(module.STATE_DIR) for path in module.STATE_DIR.rglob("lock")}
    assert len(locks) == 1
    before = _snapshot(repo)
    assert module.configure(alias, apply=True) is True
    assert _snapshot(repo) == before
    assert {path.relative_to(module.STATE_DIR) for path in module.STATE_DIR.rglob("lock")} == locks


@pytest.mark.parametrize(
    "kind", ["public", "other_owner", "directory", "symlink", "broken_symlink"]
)
def test_unified_configuration_requires_a_private_owned_regular_file(
    configuration: tuple[ModuleType, Path, dict[str, str]],
    kind: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module, repo, _ = configuration
    path, before = repo / "production.env", _snapshot(repo)
    if kind == "public":
        path.chmod(0o644)
    elif kind == "other_owner":
        monkeypatch.setattr(module.os, "getuid", lambda: path.stat().st_uid + 1)
    else:
        path.unlink()
        if kind == "directory":
            path.mkdir()
        else:
            target = repo.parent / "private-input-target"
            if kind == "symlink":
                target.write_text("contents-must-not-be-read")
            path.symlink_to(target)
    with pytest.raises(module.BootstrapError):
        module.configure(repo, apply=kind != "other_owner")
    assert _snapshot(repo) == before
    _no_backups(module)


@pytest.mark.parametrize(
    "field,value",
    [
        ("PG_HOST", ""),
        ("PG_HOST", "https://project-pg.internal"),
        ("METADATA_PASSWORD", "REPLACE_WITH_METADATA_PASSWORD"),
        ("CUBE_READER_PASSWORD", ""),
        ("PG_PORT", "0"),
        ("PG_PORT", "65536"),
        ("API_PORT", "not-a-port"),
        ("API_WORKERS", "33"),
        ("CUBE_BIND_HOST", "localhost"),
        ("METADATA_DATABASE", "project_snapshots"),
        ("ASSISTANT_USER", ""),
        ("ASSISTANT_PASSWORD", ""),
        ("DEMO_MODE", "yes"),
        ("API_BIND_HOST", "localhost"),
        ("API_MEM_LIMIT", "4GB"),
        ("SCHEDULER_MEM_LIMIT", "0g"),
        ("CONSOLE_BASE_URL", "demo.example.com"),
        ("CONSOLE_BASE_URL", "https://user:pass@demo.example.com"),
        ("SHUZI_DEPLOYMENT_ID", "acme prod"),
    ],
)
def test_invalid_unified_values_fail_before_any_configuration_write(
    configuration: tuple[ModuleType, Path, dict[str, str]], field: str, value: str
) -> None:
    module, repo, values = configuration
    values[field] = value
    _write(module, repo / "production.env", values)
    before = _snapshot(repo)
    with pytest.raises(module.BootstrapError):
        module.configure(repo, apply=True)
    assert _snapshot(repo) == before
    _no_backups(module)


@pytest.mark.parametrize(
    "field", ["JWT_SIGNING_KEYS", "SECRET_ENCRYPTION_KEY", "CUBEJS_API_SECRET"]
)
@pytest.mark.parametrize("location", ["production.env", "cube/api.env"])
def test_conflicting_valid_keys_are_not_silently_rotated(
    configuration: tuple[ModuleType, Path, dict[str, str]], field: str, location: str
) -> None:
    module, repo, values = configuration
    altered = values.copy() if location == "production.env" else _read_fixture(repo / location)
    altered[field] = (
        base64.urlsafe_b64encode(b"\x08" * 32).decode()
        if field == "SECRET_ENCRYPTION_KEY"
        else "config-different-valid-secret-0123456789"
    )
    _write(module, repo / location, altered)
    before = _snapshot(repo)
    with pytest.raises(module.BootstrapError):
        module.configure(repo, apply=True)
    assert _snapshot(repo) == before
    _no_backups(module)


@pytest.mark.parametrize("kind", ["file_symlink", "parent_symlink", "public"])
def test_existing_configuration_paths_are_validated_before_reading(
    configuration: tuple[ModuleType, Path, dict[str, str]],
    kind: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module, repo, _ = configuration
    if kind == "parent_symlink":
        external = repo.parent / "external-cube"
        (repo / "cube").rename(external)
        (repo / "cube").symlink_to(external, target_is_directory=True)
    elif kind == "file_symlink":
        original = repo / "backend/.env"
        external = repo.parent / "external-backend-env"
        original.rename(external)
        original.symlink_to(external)
    else:
        (repo / "cube/api.env").chmod(0o644)
    before = _snapshot(repo)
    read_bytes, read_text = Path.read_bytes, Path.read_text
    unsafe = {
        path
        for path in (repo / relative for relative in CONFIG_FILES)
        if path.is_symlink()
        or any(parent.is_symlink() for parent in path.parents)
        or stat.S_IMODE(path.stat().st_mode) != 0o600
    }

    def guard_bytes(path: Path) -> bytes:
        assert path not in unsafe, "Unsafe runtime configuration was read before validation"
        return read_bytes(path)

    def guard_text(path: Path, *args: object, **kwargs: object) -> str:
        assert path not in unsafe, "Unsafe runtime configuration was read before validation"
        return read_text(path, *args, **kwargs)

    with monkeypatch.context() as guard:
        guard.setattr(Path, "read_bytes", guard_bytes)
        guard.setattr(Path, "read_text", guard_text)
        with pytest.raises(module.BootstrapError):
            module.configure(repo, apply=True)
    assert _snapshot(repo) == before
    _no_backups(module)


@pytest.mark.parametrize("host", ["project-pg.internal", "PROJECT-PG.INTERNAL"])
@pytest.mark.parametrize("sslmode", ["require", "verify-full"])
def test_allowed_existing_query_options_survive_only_on_matching_endpoint(
    configuration: tuple[ModuleType, Path, dict[str, str]],
    host: str,
    sslmode: str,
) -> None:
    module, repo, source = configuration
    source["PG_HOST"] = host
    _write(module, repo / "production.env", source)
    query = f"sslmode={sslmode}&connect_timeout=7&application_name=shuzi"
    for relative in ("backend/.env", "cube/api.env", "cube/scheduler.env"):
        values = _read_fixture(repo / relative)
        values["DATABASE_URL"] = (
            "postgresql+psycopg://legacy:legacy-password@project-pg.internal:5432/old_db?" + query
        )
        values["CUBE_SNAPSHOT_DATABASE_URL"] = (
            "postgresql+psycopg://legacy:legacy-writer-password@project-pg.internal:5432/old_snapshots?"
            + query
        )
        _write(module, repo / relative, values)
    assert module.configure(repo, apply=True) is True
    for relative in ("backend/.env", "cube/api.env", "cube/scheduler.env"):
        values = _read_fixture(repo / relative)
        assert parse_qs(urlsplit(values["DATABASE_URL"]).query) == parse_qs(query)
    values = _read_fixture(repo / "cube/scheduler.env")
    assert parse_qs(urlsplit(values["CUBE_SNAPSHOT_DATABASE_URL"]).query) == parse_qs(query)


@pytest.mark.parametrize(
    "relative,field",
    [
        ("cube/api.env", "DATABASE_URL"),
        ("cube/scheduler.env", "CUBE_SNAPSHOT_DATABASE_URL"),
    ],
)
def test_legacy_placeholder_host_does_not_block_unified_configuration(
    configuration: tuple[ModuleType, Path, dict[str, str]], relative: str, field: str
) -> None:
    module, repo, source = configuration
    values = _read_fixture(repo / relative)
    values[field] = (
        "postgresql+psycopg://legacy:legacy-password@REPLACE_WITH_PG_HOST:5432/old_db"
        "?sslmode=require"
    )
    _write(module, repo / relative, values)
    assert module.configure(repo, apply=True) is True
    rendered = _read_fixture(repo / relative)
    connection = urlsplit(rendered[field])
    assert connection.hostname == source["PG_HOST"]
    assert (
        unquote(connection.username or "")
        == source["METADATA_USER" if field == "DATABASE_URL" else "CUBE_WRITER_USER"]
    )
    assert not connection.query
    for key, expected in (
        ("JWT_SIGNING_KEYS", JWT),
        ("SECRET_ENCRYPTION_KEY", FERNET),
        ("CUBEJS_API_SECRET", CUBE),
    ):
        assert rendered[key] == expected


@pytest.mark.parametrize("field", ["DATABASE_URL", "CUBE_SNAPSHOT_DATABASE_URL"])
def test_invalid_legacy_tls_is_rejected_before_replacing_placeholder_host(
    configuration: tuple[ModuleType, Path, dict[str, str]], field: str
) -> None:
    module, repo, _ = configuration
    path = repo / ("cube/api.env" if field == "DATABASE_URL" else "cube/scheduler.env")
    values = _read_fixture(path)
    values[field] = (
        "postgresql+psycopg://legacy:legacy-password@REPLACE_WITH_PG_HOST:5432/old_db"
        "?sslmode=not-a-tls-mode"
    )
    _write(module, path, values)
    before = _snapshot(repo)
    with pytest.raises(module.BootstrapError):
        module.configure(repo, apply=True)
    assert _snapshot(repo) == before
    _no_backups(module)


def test_unknown_existing_query_options_fail_before_writes(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, _ = configuration
    values = _read_fixture(repo / "cube/api.env")
    values["DATABASE_URL"] += "?unexpected=config-private-option"
    _write(module, repo / "cube/api.env", values)
    before = _snapshot(repo)
    with pytest.raises(module.BootstrapError):
        module.configure(repo, apply=True)
    assert _snapshot(repo) == before
    _no_backups(module)


def test_symlink_repository_is_rejected_before_reading_unified_input(
    configuration: tuple[ModuleType, Path, dict[str, str]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module, repo, _ = configuration
    alias = repo.parent / "repository-alias"
    alias.symlink_to(repo, target_is_directory=True)
    before, read_bytes = _snapshot(repo), Path.read_bytes

    def guard(path: Path) -> bytes:
        assert path != alias / "production.env", (
            "Unsafe repository input was read before validation"
        )
        return read_bytes(path)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "read_bytes", guard)
        with pytest.raises(module.BootstrapError):
            module.configure(alias)
    assert _snapshot(repo) == before


def test_apply_creates_all_runtime_envs_from_only_unified_input(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, _ = configuration
    for relative in CONFIG_FILES:
        (repo / relative).unlink()
    assert module.configure(repo, apply=True) is True
    assert all(
        (repo / relative).is_file() and stat.S_IMODE((repo / relative).stat().st_mode) == 0o600
        for relative in CONFIG_FILES
    )


def test_partial_write_failure_restores_all_original_files(
    configuration: tuple[ModuleType, Path, dict[str, str]], monkeypatch: pytest.MonkeyPatch
) -> None:
    module, repo, _ = configuration
    before, atomic_write = _snapshot(repo), module._atomic_write
    failed = False

    def fail_once(path: Path, content: bytes) -> None:
        nonlocal failed
        if path == repo / "cube/api.env" and not failed:
            failed = True
            raise OSError("config-write-secret-must-not-be-printed")
        atomic_write(path, content)

    monkeypatch.setattr(module, "_atomic_write", fail_once)
    with pytest.raises((module.BootstrapError, OSError)):
        module.configure(repo, apply=True)
    assert failed
    assert _snapshot(repo) == before


def test_cli_shows_errors_but_withholds_credentials(
    configuration: tuple[ModuleType, Path, dict[str, str]],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    module, repo, _ = configuration
    before = _snapshot(repo)

    secret = PASSWORDS["METADATA_PASSWORD"]

    def reject(*args: object, **kwargs: object) -> object:
        error = module.BootstrapError("compose failed postgresql://private:private@internal/db")
        error.detail = f"env file line 3: {secret}"
        raise error

    monkeypatch.setattr(module, "_compose_environments", reject)
    assert module.main(["--repo-path", str(repo), "--apply"]) == 1
    output = capsys.readouterr()

    assert "compose failed postgresql://***@internal/db" in output.err
    assert "env file line 3: ***" in output.err
    assert "private:private" not in output.out + output.err
    assert secret not in output.out + output.err
    assert "Traceback" not in output.out + output.err
    assert _snapshot(repo) == before


def test_init_cli_creates_an_owned_private_template_copy(
    configuration: tuple[ModuleType, Path, dict[str, str]], capsys: pytest.CaptureFixture[str]
) -> None:
    module, repo, _ = configuration
    source = repo / "production.env"
    source.unlink()
    template = b"PG_HOST=REPLACE_WITH_POSTGRES_HOST\n"
    (repo / "production.env.example").write_bytes(template)
    assert module.main(["--repo-path", str(repo), "--init"]) == 0
    assert source.read_bytes() == template
    assert stat.S_IMODE(source.stat().st_mode) == 0o600
    assert source.stat().st_uid == os.getuid()
    assert "Traceback" not in capsys.readouterr().err


@pytest.mark.parametrize("symlink", [False, True])
def test_init_cli_never_overwrites_existing_input_or_symlink_target(
    configuration: tuple[ModuleType, Path, dict[str, str]],
    symlink: bool,
    capsys: pytest.CaptureFixture[str],
) -> None:
    module, repo, _ = configuration
    source = repo / "production.env"
    if symlink:
        source.unlink()
        external = repo.parent / "private-unified-input"
        external.write_bytes(b"config-init-private-secret\n")
        source.symlink_to(external)
    before = source.read_bytes()
    assert module.main(["--repo-path", str(repo), "--init"]) == 1
    assert source.read_bytes() == before
    output = capsys.readouterr()
    assert "config-init-private-secret" not in output.out + output.err
    assert "Traceback" not in output.out + output.err
    assert all(secret not in output.out + output.err for secret in PASSWORDS.values())


@pytest.mark.skipif(
    os.environ.get("SHUZI_TEST_PRODUCTION_CONFIG_DOCKER") != "1",
    reason="opt-in isolated native Compose roundtrip",
)
def test_real_compose_roundtrips_generated_dotenv_with_special_passwords(
    configuration: tuple[ModuleType, Path, dict[str, str]],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    docker = shutil.which("docker")
    if not docker:
        pytest.skip("Docker CLI unavailable")
    check = subprocess.run([docker, "compose", "version"], capture_output=True, check=False)
    if check.returncode:
        pytest.skip("Docker Compose unavailable")
    module, repo, _ = configuration
    bootstrap = __import__("production_bootstrap")
    monkeypatch.setattr(module, "_compose_environments", bootstrap._compose_environments)
    assert module.configure(repo, apply=True) is True
    private = tmp_path / "native-roundtrip"
    private.mkdir(mode=0o700)
    actual = bootstrap._compose_environments(
        [repo / relative for relative in CONFIG_FILES], private, repo / "cube/.env"
    )
    assert actual == [_read_fixture(repo / relative) for relative in CONFIG_FILES]
    assert actual[1]["CUBE_READER_PASSWORD"] == PASSWORDS["CUBE_READER_PASSWORD"]
    assert (
        unquote(urlsplit(actual[3]["CUBE_SNAPSHOT_DATABASE_URL"]).password or "")
        == PASSWORDS["CUBE_WRITER_PASSWORD"]
    )


OLD_CUBE = "cubejs/cube:v1.7.8@sha256:" + "1" * 64
NEW_CUBE = "cubejs/cube:v1.7.8-jdk@sha256:" + "2" * 64
CUBESTORE = "cubejs/cubestore:v1.7.8@sha256:" + "3" * 64


def _pinned_compose(repo: Path, cube: str = NEW_CUBE) -> None:
    (repo / "docker-compose.prod.yml").write_text(
        f"services:\n  cube:\n    image: ${{CUBE_IMAGE:-{cube}}}\n"
        f"  cubestore:\n    image: ${{CUBESTORE_IMAGE:-{CUBESTORE}}}\n"
    )


def test_stale_cube_image_override_keeps_registry_and_follows_new_pinned_image(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, _ = configuration
    _pinned_compose(repo)
    cube_env = _read_fixture(repo / "cube/.env")
    cube_env.update(
        CUBE_IMAGE="docker.1ms.run/" + OLD_CUBE, CUBESTORE_IMAGE="docker.1ms.run/" + CUBESTORE
    )
    _write(module, repo / "cube/.env", cube_env)
    assert module.configure(repo, apply=True) is True
    cube = _read_fixture(repo / "cube/.env")
    assert cube["CUBE_IMAGE"] == "docker.1ms.run/" + NEW_CUBE
    assert cube["CUBESTORE_IMAGE"] == "docker.1ms.run/" + CUBESTORE

    cube_env = _read_fixture(repo / "cube/.env")
    cube_env.update(CUBE_IMAGE=OLD_CUBE)
    _write(module, repo / "cube/.env", cube_env)
    assert module.configure(repo, apply=True) is True
    assert _read_fixture(repo / "cube/.env")["CUBE_IMAGE"] == NEW_CUBE
    values = _read_fixture(repo / "production.env")
    _write(module, repo / "production.env", {**values, "CUBE_IMAGE": OLD_CUBE})
    with pytest.raises(module.BootstrapError):
        module.configure(repo, apply=True)


def test_demo_environment_options_are_part_of_unified_configuration(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, values = configuration
    values.update(
        DEMO_MODE="true",
        CONSOLE_BASE_URL="https://demo.example.com/",
        SHUZI_DEPLOYMENT_ID="acme-prod-1",
        API_BIND_HOST="10.0.0.5",
        FORWARDED_ALLOW_IPS="172.20.0.0/16",
        API_MEM_LIMIT="8g",
        CUBESTORE_MEM_LIMIT="2048m",
    )
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    backend, cube, api, scheduler = (_read_fixture(repo / relative) for relative in CONFIG_FILES)
    for env in (backend, api, scheduler):
        assert (env["DEMO_MODE"], env["DEMO_ALLOW_WITH_AUTH"], env["DEV_SKIP_AUTH"]) == (
            "true",
            "true",
            "false",
        )
        assert env["CONSOLE_BASE_URL"] == "https://demo.example.com"
        assert env["SHUZI_DEPLOYMENT_ID"] == "acme-prod-1"
    assert (
        cube["API_BIND_HOST"],
        cube["FORWARDED_ALLOW_IPS"],
        cube["API_MEM_LIMIT"],
        cube["CUBESTORE_MEM_LIMIT"],
    ) == (
        "10.0.0.5",
        "172.20.0.0/16",
        "8g",
        "2048m",
    )
    assert "SCHEDULER_MEM_LIMIT" not in cube


def test_smtp_for_mail_alerts_is_part_of_unified_configuration(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, values = configuration
    values.update(
        SMTP_HOST="smtp.example.com",
        SMTP_PORT="465",
        SMTP_USER="alerts@example.com",
        SMTP_PASSWORD="p@ss word#1",
        SMTP_FROM="数据平台 <alerts@example.com>",
        SMTP_SECURITY="ssl",
    )
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    backend, cube, api, scheduler = (_read_fixture(repo / relative) for relative in CONFIG_FILES)
    for env in (backend, api, scheduler):
        assert env["SMTP_HOST"] == "smtp.example.com"
        assert env["SMTP_PORT"] == "465"
        assert env["SMTP_USER"] == "alerts@example.com"
        assert env["SMTP_PASSWORD"] == "p@ss word#1"
        assert env["SMTP_FROM"] == "数据平台 <alerts@example.com>"
        assert env["SMTP_SECURITY"] == "ssl"
    assert not any(name.startswith("SMTP_") for name in cube)

    for name in (
        "SMTP_HOST",
        "SMTP_PORT",
        "SMTP_USER",
        "SMTP_PASSWORD",
        "SMTP_FROM",
        "SMTP_SECURITY",
    ):
        values.pop(name)
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    for relative in CONFIG_FILES:
        assert not any(name.startswith("SMTP_") for name in _read_fixture(repo / relative))


def test_invalid_smtp_values_fail_before_any_configuration_write(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, values = configuration
    for bad in (
        {"SMTP_HOST": "smtp.example.com", "SMTP_PORT": "70000"},
        {"SMTP_HOST": "smtp.example.com", "SMTP_SECURITY": "tls"},
        {"SMTP_HOST": "smtp example.com"},
        {"SMTP_FROM": "a@example.com"},
    ):
        attempt = {**values, **bad}
        _write(module, repo / "production.env", attempt)
        with pytest.raises(module.ConfigError):
            module.configure(repo, apply=True)


def test_cube_store_cluster_exposure_is_part_of_unified_configuration(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, values = configuration
    values.update(
        CUBESTORE_BIND_HOST="10.0.0.5",
        CUBESTORE_PORT="3030",
        CUBESTORE_NODE_ADDRESS="10.0.0.5:3030",
    )
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    cube = _read_fixture(repo / "cube/.env")
    assert (cube["CUBESTORE_BIND_HOST"], cube["CUBESTORE_PORT"]) == ("10.0.0.5", "3030")
    assert cube["CUBESTORE_NODE_ADDRESS"] == "10.0.0.5:3030"
    for name, bad in (
        ("CUBESTORE_BIND_HOST", "not-an-ip"),
        ("CUBESTORE_PORT", "99999"),
        ("CUBESTORE_NODE_ADDRESS", "10.0.0.5"),
        ("CUBESTORE_NODE_ADDRESS", "10.0.0.5:3030;id"),
        ("FORWARDED_ALLOW_IPS", "*"),
        ("FORWARDED_ALLOW_IPS", "web"),
    ):
        _write(module, repo / "production.env", {**values, name: bad})
        with pytest.raises(module.BootstrapError):
            module.configure(repo, apply=True)


def test_volume_names_are_validated_before_configuration_is_written(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, values = configuration
    before = _snapshot(repo)
    _write(module, repo / "production.env", {**values, "SHUZI_DATA_VOLUME": "../metadata"})
    with pytest.raises(module.BootstrapError):
        module.configure(repo, apply=True)
    assert _snapshot(repo) == before


def test_image_registry_pulls_application_and_cube_images_from_it(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, values = configuration
    _pinned_compose(repo)
    values.update(IMAGE_REGISTRY="registry.example.com/bigdata/")
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    cube = _read_fixture(repo / "cube/.env")
    api = _read_fixture(repo / "cube/api.env")
    assert cube["IMAGE_REGISTRY"] == "registry.example.com/bigdata"
    assert cube["CUBE_IMAGE"] == "registry.example.com/bigdata/" + NEW_CUBE
    assert cube["CUBESTORE_IMAGE"] == "registry.example.com/bigdata/" + CUBESTORE
    assert api["CUBE_IMAGE_MIRROR"] == "registry.example.com/bigdata"

    values["IMAGE_REGISTRY"] = ""
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    cube = _read_fixture(repo / "cube/.env")
    assert "IMAGE_REGISTRY" not in cube
    assert cube["CUBE_IMAGE"] == "registry.example.com/bigdata/" + NEW_CUBE


def test_cube_images_can_live_in_a_separate_public_project(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, values = configuration
    _pinned_compose(repo)
    values.update(
        IMAGE_REGISTRY="registry.example.com/bigdata",
        CUBE_IMAGE_REGISTRY="registry.example.com/public",
    )
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    cube = _read_fixture(repo / "cube/.env")
    api = _read_fixture(repo / "cube/api.env")
    assert cube["IMAGE_REGISTRY"] == "registry.example.com/bigdata"
    assert cube["CUBE_IMAGE_REGISTRY"] == "registry.example.com/public"
    assert cube["CUBE_IMAGE"] == "registry.example.com/public/" + NEW_CUBE
    assert cube["CUBESTORE_IMAGE"] == "registry.example.com/public/" + CUBESTORE
    assert api["CUBE_IMAGE_MIRROR"] == "registry.example.com/public"


def test_build_only_parameters_are_accepted_but_not_written_anywhere(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, values = configuration
    values.update(
        BASE_IMAGE_REGISTRY="harbor.example.com/public",
        AGENT_NODE_IMAGE="node:22-alpine",
        APK_MIRROR="https://mirror.example.com/alpine",
        APT_MIRROR="https://mirror.example.com",
        CUBE_SOURCE_REGISTRY="mirror.example.com",
        CRAFT_GITHUB_PROXY="https://proxy.example.com/",
    )
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    for name in ("backend/.env", "cube/.env", "cube/api.env", "cube/scheduler.env"):
        text = (repo / name).read_text()
        assert "example.com" not in text and "AGENT_NODE_IMAGE" not in text


def test_unknown_parameters_only_warn_and_are_not_written(
    configuration: tuple[ModuleType, Path, dict[str, str]],
    capsys: pytest.CaptureFixture[str],
) -> None:

    module, repo, values = configuration
    values.update(SOME_FUTURE_BUILD_ARG="https://proxy.example.com/")
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    assert "production_configuration_ignored: SOME_FUTURE_BUILD_ARG" in capsys.readouterr().err
    for name in ("backend/.env", "cube/.env", "cube/api.env", "cube/scheduler.env"):
        assert "SOME_FUTURE_BUILD_ARG" not in (repo / name).read_text()


def test_push_images_asks_apollo_only_for_parameters_deploy_accepts(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, _, _ = configuration
    script = (Path(__file__).resolve().parents[2] / "scripts/push_images.sh").read_text()
    asked = re.search(r"apollo_env\.py --exports (.*?)\)", script, re.S)
    assert asked
    names = set(asked.group(1).replace("\\", " ").split())
    assert names and names <= module.ALLOWED, names - module.ALLOWED


def test_stale_cube_override_on_a_registry_with_a_project_path_follows_the_new_image(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, _ = configuration
    _pinned_compose(repo)
    cube_env = _read_fixture(repo / "cube/.env")
    cube_env.update(CUBE_IMAGE="registry.example.com/bigdata/" + OLD_CUBE)
    _write(module, repo / "cube/.env", cube_env)
    assert module.configure(repo, apply=True) is True
    assert (
        _read_fixture(repo / "cube/.env")["CUBE_IMAGE"]
        == "registry.example.com/bigdata/" + NEW_CUBE
    )


def test_cube_version_chosen_on_the_page_survives_a_deploy_with_a_cube_registry(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, values = configuration
    _pinned_compose(repo)
    old = "cubejs/cube:v1.8.21-jdk@sha256:" + "5" * 64
    old_store = "cubejs/cubestore:v1.8.21@sha256:" + "6" * 64
    cube_env = _read_fixture(repo / "cube/.env")
    cube_env.update(
        CUBE_VERSION="1.8.21",
        CUBE_IMAGE="old.example.com/public/" + old,
        CUBESTORE_IMAGE="old.example.com/public/" + old_store,
    )
    _write(module, repo / "cube/.env", cube_env)
    values.update(CUBE_IMAGE_REGISTRY="registry.example.com/public")
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    cube = _read_fixture(repo / "cube/.env")
    assert cube["CUBE_IMAGE"] == "registry.example.com/public/" + old
    assert cube["CUBESTORE_IMAGE"] == "registry.example.com/public/" + old_store
    assert cube["CUBE_VERSION"] == "1.8.21"

    cube.update(CUBE_VERSION="1.8.30")
    _write(module, repo / "cube/.env", cube)
    assert module.configure(repo, apply=True) is True
    assert (
        _read_fixture(repo / "cube/.env")["CUBE_IMAGE"] == "registry.example.com/public/" + NEW_CUBE
    )


@pytest.mark.parametrize(
    "registry",
    [
        "bigdata",
        "https://registry.example.com/bigdata",
        "registry.example.com/BigData",
        "registry.example.com/a b",
    ],
)
def test_image_registry_must_be_a_plain_registry_prefix(
    configuration: tuple[ModuleType, Path, dict[str, str]], registry: str
) -> None:
    module, repo, values = configuration
    _pinned_compose(repo)
    _write(module, repo / "production.env", {**values, "IMAGE_REGISTRY": registry})
    with pytest.raises(module.BootstrapError):
        module.configure(repo, apply=True)


def test_log_directory_and_retention_are_passed_to_compose(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, values = configuration
    values.update(SHUZI_LOG_DIR="/data/logs/shuzi/", LOG_RETENTION_DAYS="030")
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    cube = _read_fixture(repo / "cube/.env")
    assert (cube["SHUZI_LOG_DIR"], cube["LOG_RETENTION_DAYS"]) == ("/data/logs/shuzi", "30")
    for name, bad in (
        ("SHUZI_LOG_DIR", "logs/shuzi"),
        ("SHUZI_LOG_DIR", "/data/../etc"),
        ("SHUZI_LOG_DIR", "/"),
        ("LOG_RETENTION_DAYS", "0"),
        ("LOG_RETENTION_DAYS", "30d"),
    ):
        _write(module, repo / "production.env", {**values, name: bad})
        with pytest.raises(module.BootstrapError):
            module.configure(repo, apply=True)


def test_every_parameter_in_the_template_is_accepted(monkeypatch: pytest.MonkeyPatch) -> None:

    module = _load(monkeypatch)
    template = (SCRIPT.parents[1] / "production.env.example").read_text()
    names = {line.split("=", 1)[0] for line in template.splitlines() if line[:1].isupper()}
    assert names - module.ALLOWED == set()


def test_cube_and_assistant_databases_can_name_their_own_host_port_and_database(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, values = configuration
    values.update(
        CUBE_PG_HOST="snapshot-pg.internal",
        CUBE_PG_PORT="6432",
        ASSISTANT_PG_HOST="assistant-pg.internal",
        ASSISTANT_PG_PORT="7432",
        ASSISTANT_DATABASE="assistant_db",
    )
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    _, cube, _, scheduler = [_read_fixture(repo / relative) for relative in CONFIG_FILES]
    writer = urlsplit(scheduler["CUBE_SNAPSHOT_DATABASE_URL"])
    assert (writer.hostname, writer.port) == ("snapshot-pg.internal", 6432)
    assert (cube["CUBE_PG_HOST"], cube["CUBE_PG_PORT"]) == ("snapshot-pg.internal", "6432")
    assistant = urlsplit(cube["ASSISTANT_DATABASE_URL"])
    assert (assistant.hostname, assistant.port, assistant.path) == (
        "assistant-pg.internal",
        7432,
        "/assistant_db",
    )
    assert unquote(assistant.username or "") == values["ASSISTANT_USER"]


def test_assistant_database_defaults_to_the_metadata_endpoint(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:
    module, repo, values = configuration
    assert module.configure(repo, apply=True) is True
    cube = _read_fixture(repo / "cube/.env")
    assistant = urlsplit(cube["ASSISTANT_DATABASE_URL"])
    assert (assistant.hostname, assistant.port, assistant.path) == (
        values["PG_HOST"],
        5432,
        "/" + values["METADATA_DATABASE"],
    )


def test_failures_name_the_parameter_but_never_its_value(
    configuration: tuple[ModuleType, Path, dict[str, str]],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:

    module, repo, values = configuration
    values.update(UNKNOWN_SETTING="private-value", ASSISTANT_PASSWORD="")
    _write(module, repo / "production.env", values)
    monkeypatch.chdir(repo)
    assert module.main(["--check"]) == 1
    error = capsys.readouterr().err
    assert "UNKNOWN_SETTING" in error and "private-value" not in error
    del values["UNKNOWN_SETTING"]
    _write(module, repo / "production.env", values)
    assert module.main(["--check"]) == 1
    error = capsys.readouterr().err
    assert "missing production parameter: ASSISTANT_PASSWORD" in error
    assert not any(password in error for password in PASSWORDS.values() if password)


def test_a_config_file_with_loose_permissions_is_named_in_the_error(
    configuration: tuple[ModuleType, Path, dict[str, str]], capsys: pytest.CaptureFixture[str]
) -> None:

    module, repo, _ = configuration
    (repo / "cube/.env").chmod(0o644)
    assert module.main(["--repo-path", str(repo), "--check"]) == 1
    error = capsys.readouterr().err
    assert "cube/.env" in error and "mode 644" in error and "chmod 600" in error


def test_one_account_may_serve_every_database(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, values = configuration
    for name in ("CUBE_WRITER", "CUBE_READER", "ASSISTANT"):
        values[f"{name}_USER"] = values["METADATA_USER"]
        values[f"{name}_PASSWORD"] = PASSWORDS["METADATA_PASSWORD"]
    _write(module, repo / "production.env", values)
    assert module.configure(repo, apply=True) is True
    cube = _read_fixture(repo / "cube/.env")
    assert (
        unquote(urlsplit(cube["ASSISTANT_DATABASE_URL"]).username or "") == values["METADATA_USER"]
    )
    assert cube["CUBE_READER_USER"] == values["METADATA_USER"]


def test_losing_the_generated_files_does_not_change_the_encryption_key(
    configuration: tuple[ModuleType, Path, dict[str, str]],
) -> None:

    module, repo, _ = configuration
    assert module.configure(repo, apply=True) is True
    first = _read_fixture(repo / "backend/.env")
    for relative in CONFIG_FILES:
        (repo / relative).unlink()
    assert module.configure(repo, apply=True) is True
    second = _read_fixture(repo / "backend/.env")
    for name in ("SECRET_ENCRYPTION_KEY", "JWT_SIGNING_KEYS", "CUBEJS_API_SECRET"):
        assert second[name] == first[name], name
    assert (
        _read_fixture(repo / "cube/.env")["ASSISTANT_SECRET_KEY"]
        == json.loads(next(module.STATE_DIR.rglob("keys.json")).read_text())["ASSISTANT_SECRET_KEY"]
    )
    keys = next(module.STATE_DIR.rglob("keys.json"))
    assert stat.S_IMODE(keys.stat().st_mode) == 0o600
    assert not keys.is_relative_to(repo)
