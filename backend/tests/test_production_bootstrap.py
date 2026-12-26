from __future__ import annotations

import base64
import importlib.util
import json
import os
import re
import secrets
import shlex
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path
from types import ModuleType

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/production_bootstrap.py"
REAL_DOCKER = shutil.which("docker")
CONFIG_FILES = ("backend/.env", "cube/.env", "cube/api.env", "cube/scheduler.env")
ROLES = ("shuzi_metadata", "shuzi_snapshot_writer", "shuzi_snapshot_reader")
DATABASES = ("shuzi_metadata", "shuzi_snapshots")
IMAGE_ID = "sha256:" + "b" * 64
FERNET_KEY = base64.urlsafe_b64encode(b"\x07" * 32).decode()
JWT_KEY = "bootstrap-existing-jwt-secret-0123456789"
CUBE_KEY = "bootstrap-existing-cube-secret-0123456789"
OLD_PASSWORD = "bootstrap-old-admin-secret"
ADMIN_PASSWORD = "bootstrap-private-admin-secret"
PINNED_IMAGES = {
    "CUBE_IMAGE": "cubejs/cube:v1.7.8@sha256:" + "c" * 64,
    "CUBESTORE_IMAGE": "cubejs/cubestore:v1.7.8@sha256:" + "d" * 64,
}


BOUNDARY_SCRIPT = r"""
import json, os, re, shlex, sys
from pathlib import Path

name, args = Path(sys.argv[0]).name, sys.argv[1:]
sql = sys.stdin.read() if name == 'psql' or args[:1] == ['run'] else ''
with Path(os.environ['TEST_CALLS']).open('a') as stream:
    stream.write(json.dumps({'command': name, 'args': args, 'sql': sql,
        'database': os.environ.get('PGDATABASE'), 'user': os.environ.get('PGUSER'),
        'host': os.environ.get('PGHOST'), 'port': os.environ.get('PGPORT')}) + '\n')
if name == 'hostname':
    print(os.environ.get('TEST_HOST', 'comb-ai-prod'))
    raise SystemExit(0)
if name == 'docker' and args[:1] == ['compose']:
    repo = Path(os.environ['TEST_REPO'])
    assert args[5] == '-f' and args[7:] == ['config', '--format', 'json']
    configuration = Path(args[6])
    if args[:4] == ['compose', '--project-name', 'shuzi', '--env-file']:
        assert configuration == repo / 'docker-compose.prod.yml'
        assert Path(args[4]).is_relative_to(Path(os.environ['TEST_STATE']))
        print(json.dumps({'services': {'api': {}, 'scheduler': {}, 'cube': {}}}))
        raise SystemExit(0)
    assert args[:4] == ['compose', '--project-name', 'shuzi-bootstrap', '--env-file']
    assert (
        Path(args[4]).is_relative_to(repo)
        or Path(args[4]).is_relative_to(Path(os.environ['TEST_STATE']))
    )
    assert configuration.is_relative_to(Path(os.environ['TEST_STATE']))
    services = json.loads(configuration.read_text())['services']
    result = {}
    for index in range(len(services)):
        key = 'env' + str(index)
        files = services[key]['env_file']
        files = [files] if isinstance(files, str) else files
        assert len(files) == 1
        file = Path(files[0])
        assert file.is_relative_to(repo) or file.is_relative_to(Path(os.environ['TEST_STATE']))
        env = {}
        pattern = r"(?m)^([A-Za-z_]\w*)=('(?:\\'|[^'])*'|\"(?:\\.|[^\"])*\"|[^\n]*)"
        for match in re.finditer(pattern, file.read_text()):
            field, value = match.groups()
            if value.startswith("'"):
                value = value[1:-1].replace("\\'", "'")
            elif value.startswith('"'):
                value = json.loads(value).replace('$$', '$')
            else:
                value = shlex.split(value, comments=True)[0]
            env[field] = value.replace('$', '$$')
        result[key] = {'environment': env}
    print(json.dumps({'services': result}))
    raise SystemExit(0)
if name == 'docker' and args[:2] == ['image', 'inspect']:
    assert args == ['image', 'inspect', 'ankane/pgvector:latest', '--format', '{{.Id}}']
    print(os.environ.get('TEST_IMAGE_ID', 'sha256:' + 'b' * 64))
    raise SystemExit(0)
if name == 'docker':
    expected = [
        'run', '--rm', '-i', '--read-only', '--tmpfs', '/tmp', '--network', 'host',
        '--entrypoint', 'psql',
    ]
    for field in ('PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGCONNECT_TIMEOUT'):
        expected += ['--env', field]
    expected += ['sha256:' + 'b' * 64, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1']
    assert args == expected
else:
    assert name == 'psql' and args == ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1']
assert os.environ['PGHOST'] == 'existing-pg'
server_file = Path(os.environ['TEST_SERVER'])
server = json.loads(server_file.read_text())
if sql.strip() == 'SELECT 1;':
    role = os.environ['PGUSER']
    assert role in server['roles']
    saved = json.loads((Path(os.environ['TEST_STATE']) / 'state.json').read_text())
    assert os.environ['PGPASSWORD'] == saved['passwords'][role]
    assert os.environ['PGDATABASE'] == (
        'shuzi_metadata' if role == 'shuzi_metadata' else 'shuzi_snapshots'
    )
    print('1')
    raise SystemExit(0)
if os.environ['PGUSER'] == 'shuzi_metadata':
    saved = json.loads((Path(os.environ['TEST_STATE']) / 'state.json').read_text())
    assert os.environ['PGPASSWORD'] == saved['passwords']['shuzi_metadata']
    assert os.environ['PGDATABASE'] == 'shuzi_metadata'
else:
    assert os.environ['PGUSER'] in ('legacy_admin', 'bootstrap_admin')
    expected_password = (
        'bootstrap-old-admin-secret' if os.environ['PGUSER'] == 'legacy_admin'
        else 'bootstrap-private-admin-secret'
    )
    assert os.environ['PGPASSWORD'] == expected_password
if 'pg_roles' in sql and 'pg_database' in sql:
    assert not re.search(
        r'\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE)\s', sql, re.I
    )
    inventory = server.copy()
    inventory.update({'current_user': os.environ['PGUSER'], 'database': os.environ['PGDATABASE']})
    if os.environ['PGUSER'] == 'bootstrap_admin':
        privileged = os.environ.get('TEST_ADMIN_PRIVILEGED', '1') == '1'
        inventory.update({
            'superuser': privileged, 'createdb': privileged, 'createrole': privileged,
        })
    elif os.environ['PGUSER'] == 'shuzi_metadata':
        inventory.update({'superuser': False, 'createdb': False, 'createrole': False})
    print(json.dumps(inventory))
    raise SystemExit(0)
if os.environ.get('TEST_DDL_FAILURE') == '1':
    print('bootstrap-old-admin-secret', file=sys.stderr)
    raise SystemExit(42)
for kind, target in re.findall(r'CREATE\s+(ROLE|DATABASE)\s+"?([a-z_]+)"?', sql, re.I):
    if kind.upper() == 'ROLE':
        assert target in server['roles'] and server['roles'][target] is None
        server['roles'][target] = {'comment': None, 'login': True, 'superuser': False,
            'createdb': False, 'createrole': False, 'replication': False,
            'bypassrls': False, 'inherit': False}
    else:
        assert target in server['databases'] and server['databases'][target] is None
        server['databases'][target] = {'comment': None, 'owner': os.environ['PGUSER']}
for kind, target, marker in re.findall(
    r"COMMENT ON (ROLE|DATABASE)\s+\"?([a-z_]+)\"?\s+IS\s+'([^']+)'", sql, re.I
):
    server['roles' if kind.upper() == 'ROLE' else 'databases'][target]['comment'] = marker
server_file.write_text(json.dumps(server))
"""


@pytest.fixture
def bootstrap(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[ModuleType, Path, Path, Path, Path, Path]:
    repo, state, commands = (tmp_path / name for name in ("repository", "private-state", "bin"))
    repo.mkdir()
    (repo / ".git").mkdir()
    (repo / "docker-compose.prod.yml").write_text(
        "services:\n"
        + "".join(
            f"  {field.lower()}:\n    image: ${{{field}:-{image}}}\n"
            for field, image in PINNED_IMAGES.items()
        )
    )
    commands.mkdir()
    configurations = (
        f"DATABASE_URL='postgresql+psycopg://legacy_admin:{OLD_PASSWORD}@existing-pg:5432/legacy_db'\n"
        f"SECRET_ENCRYPTION_KEY='{FERNET_KEY}' # preserve the existing Fernet key\n"
        f"JWT_SIGNING_KEYS='{JWT_KEY}'\nDEV_SKIP_AUTH=true\nDEMO_MODE=true\n"
        "DEMO_ALLOW_WITH_AUTH=true\n"
        "CUBE_SNAPSHOT_DATABASE_URL='postgresql+psycopg://old_writer:old-writer-secret@existing-pg:5432/legacy_snapshots'\n",
        "CUBE_PG_HOST=existing-pg\nCUBE_PG_PORT=5432\nCUBE_PG_DATABASE=legacy_snapshots\n"
        f"CUBE_READER_USER=old_reader\nCUBE_READER_PASSWORD=old-reader-secret\nCUBEJS_API_SECRET='{CUBE_KEY}'\n",
        f"CUBE_URL=http://cube:4000\nCUBEJS_API_SECRET='{CUBE_KEY}'\n",
        "CUBE_SNAPSHOT_DATABASE_URL='postgresql+psycopg://old_writer:old-writer-secret@existing-pg:5432/legacy_snapshots'\n"
        "CUBE_SNAPSHOT_READER=old_reader\n",
    )
    for relative, content in zip(CONFIG_FILES, configurations, strict=True):
        file = repo / relative
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(content)
    _admin_file(repo)
    server = tmp_path / "database-state.json"
    server.write_text(
        json.dumps(
            {
                "superuser": True,
                "createdb": True,
                "createrole": True,
                "current_user": "legacy_admin",
                "database": "legacy_db",
                "roles": dict.fromkeys(ROLES),
                "databases": dict.fromkeys(DATABASES),
            }
        )
    )
    calls = tmp_path / "external-calls.jsonl"
    for command in ("hostname", "docker", "psql"):
        executable = commands / command
        executable.write_text(f"#!{sys.executable}\n" + BOUNDARY_SCRIPT)
        executable.chmod(0o755)
    monkeypatch.setenv("PATH", str(commands))
    for field, value in {
        "TEST_REPO": repo,
        "TEST_STATE": state,
        "TEST_SERVER": server,
        "TEST_CALLS": calls,
    }.items():
        monkeypatch.setenv(field, str(value))
    spec = importlib.util.spec_from_file_location("production_bootstrap_under_test", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)

    if os.environ.get("BOOTSTRAP_TEST_LEAK_WRITER") == "1":
        source = SCRIPT.read_text()
        removal = '    backend.pop("CUBE_SNAPSHOT_DATABASE_URL", None)\n'
        assert source.count(removal) == 1
        exec(compile(source.replace(removal, "", 1), str(SCRIPT), "exec"), module.__dict__)
    else:
        spec.loader.exec_module(module)
    monkeypatch.setattr(module, "REPO_PATH", repo)
    monkeypatch.setattr(module, "EXPECTED_REPO", repo)
    monkeypatch.setattr(module, "STATE_DIR", state)
    monkeypatch.setattr(module.socket, "gethostname", lambda: "comb-ai-prod.internal")
    return module, repo, state, server, calls, commands


def _environment(file: Path) -> dict[str, str]:
    result = {}
    pattern = r"(?m)^([A-Za-z_]\w*)=('(?:\\'|[^'])*'|\"(?:\\.|[^\"])*\"|[^\n]*)"
    for match in re.finditer(pattern, file.read_text()):
        key, value = match.groups()
        if value.startswith("'"):
            value = value[1:-1].replace("\\'", "'")
        elif value.startswith('"'):
            value = json.loads(value).replace("$$", "$")
        else:
            value = shlex.split(value, comments=True)[0]
        result[key] = value
    return result


def _calls(file: Path) -> list[dict[str, object]]:
    return [json.loads(line) for line in file.read_text().splitlines()] if file.exists() else []


def _private_state(directory: Path) -> tuple[Path, dict[str, object]]:
    for file in directory.glob("*.json"):
        content = json.loads(file.read_text())
        if content.get("version") == 1 and "passwords" in content:
            return file, content
    raise AssertionError("Bootstrap did not persist its private ownership state")


def _limited_legacy_account(server: Path) -> None:
    inventory = json.loads(server.read_text())
    inventory.update({"superuser": False, "createdb": False, "createrole": False})
    server.write_text(json.dumps(inventory))


def _admin_file(repo: Path, *, host: str = "existing-pg", port: int = 5432) -> Path:
    file = repo / ".production-db-admin.env"
    file.write_text(
        f"DATABASE_URL='postgresql+psycopg://bootstrap_admin:{ADMIN_PASSWORD}@{host}:{port}/postgres'\n"
    )
    file.chmod(0o600)
    return file


def test_wrong_host_is_rejected_without_database_or_compose_calls(tmp_path: Path) -> None:
    commands = tmp_path / "bin"
    commands.mkdir()
    calls = tmp_path / "external-calls"
    for command in ("hostname", "docker", "psql"):
        executable = commands / command
        executable.write_text(
            f"#!{sys.executable}\n"
            "import os\n"
            "from pathlib import Path\n"
            "name = Path(__file__).name\n"
            "if name == 'hostname':\n"
            "    print('not-the-production-host')\n"
            "else:\n"
            "    Path(os.environ['TEST_CALLS']).write_text(name)\n"
            "    raise SystemExit(99)\n"
        )
        executable.chmod(0o755)
    result = subprocess.run(
        [
            sys.executable,
            "-c",
            "import runpy, socket, sys; "
            "script = sys.argv[1]; sys.argv = [script]; "
            "socket.gethostname = lambda: 'not-the-production-host'; "
            "runpy.run_path(script, run_name='__main__')",
            str(SCRIPT),
        ],
        env={"PATH": str(commands), "HOME": str(tmp_path), "TEST_CALLS": str(calls)},
        capture_output=True,
        text=True,
        check=False,
        timeout=10,
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert not calls.exists()
    assert not (tmp_path / ".local").exists()


def test_wrong_canonical_directory_is_rejected_before_external_operations(
    bootstrap: tuple, monkeypatch: pytest.MonkeyPatch
) -> None:
    module, repo, state, _, calls, _ = bootstrap
    original = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    monkeypatch.setattr(module, "EXPECTED_REPO", repo.parent / "different-repository")
    assert module.main() == 1
    assert all(call["command"] == "hostname" for call in _calls(calls))
    assert not state.exists()
    assert original == {file: (repo / file).read_bytes() for file in CONFIG_FILES}


@pytest.mark.parametrize(
    "kind,name", [("roles", role) for role in ROLES] + [("databases", db) for db in DATABASES]
)
def test_existing_unowned_database_or_role_is_not_taken_over(
    bootstrap: tuple, kind: str, name: str
) -> None:
    module, repo, _, server, calls, _ = bootstrap
    original = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    remote = json.loads(server.read_text())
    remote[kind][name] = {"comment": "owned-by-another-deployment", "owner": "legacy_admin"}
    server.write_text(json.dumps(remote))
    before = server.read_bytes()
    assert module.main() == 1
    assert server.read_bytes() == before
    assert original == {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert not any(
        "CREATE ROLE" in str(call["sql"]).upper() or "CREATE DATABASE" in str(call["sql"]).upper()
        for call in _calls(calls)
    )


def test_bootstrap_owns_only_new_resources_and_preserves_strong_keys(
    bootstrap: tuple, capsys: pytest.CaptureFixture[str]
) -> None:
    module, repo, state, server, calls, _ = bootstrap
    original = [(repo / file).read_bytes() for file in CONFIG_FILES]
    assert module.main() == 0
    configs = [_environment(repo / file) for file in CONFIG_FILES]
    backend, cube, api, scheduler = configs
    assert backend["SECRET_ENCRYPTION_KEY"] == FERNET_KEY
    assert backend["JWT_SIGNING_KEYS"] == JWT_KEY
    assert cube["CUBEJS_API_SECRET"] == api["CUBEJS_API_SECRET"] == CUBE_KEY
    for values in (backend, api, scheduler):
        assert all(
            values[field] == "false"
            for field in ("DEV_SKIP_AUTH", "DEMO_MODE", "DEMO_ALLOW_WITH_AUTH")
        )
        assert values["DATABASE_URL"] == backend["DATABASE_URL"]
    assert "CUBE_SNAPSHOT_DATABASE_URL" not in backend
    assert "CUBE_SNAPSHOT_DATABASE_URL" not in api
    assert backend["DATABASE_URL"].endswith("/shuzi_metadata")
    assert scheduler["CUBE_SNAPSHOT_DATABASE_URL"].endswith("/shuzi_snapshots")
    assert scheduler["CUBE_SNAPSHOT_READER"] == cube["CUBE_READER_USER"] == "shuzi_snapshot_reader"
    assert cube["CUBE_PG_DATABASE"] == "shuzi_snapshots"
    for field, image in PINNED_IMAGES.items():
        assert cube[field] == "docker.1ms.run/" + image
    state_file, saved = _private_state(state)
    assert saved["repo"] == str(repo) and saved["host"] == "comb-ai-prod"
    assert str(saved["marker"]).startswith("shuzi-production-bootstrap:")
    assert set(saved["passwords"]) == set(ROLES)
    assert "original_database_url" not in saved and "admin_database_url" not in saved
    assert (
        OLD_PASSWORD not in state_file.read_text() and ADMIN_PASSWORD not in state_file.read_text()
    )
    remote = json.loads(server.read_text())
    assert all(
        remote[kind][name]["comment"] == saved["marker"]
        for kind, names in (("roles", ROLES), ("databases", DATABASES))
        for name in names
    )
    assert state.stat().st_mode & 0o777 == 0o700
    assert state_file.stat().st_mode & 0o777 == 0o600
    assert all((repo / file).stat().st_mode & 0o777 == 0o600 for file in CONFIG_FILES)
    private_files = [file for file in state.rglob("*") if file.is_file()]
    assert all(
        any(
            file.read_bytes() == content and file.stat().st_mode & 0o777 == 0o600
            for file in private_files
        )
        for content in original
    )
    for call in _calls(calls):
        sql = str(call["sql"]).upper()
        assert "DROP " not in sql and "TRUNCATE " not in sql
        assert not re.search(
            r'ALTER ROLE "?(LEGACY_ADMIN|BOOTSTRAP_ADMIN|OLD_WRITER|OLD_READER)"?', sql
        )
        assert not re.search(r'ON DATABASE "?(LEGACY_DB|LEGACY_SNAPSHOTS)"?', sql)
        if call["database"] == "legacy_db":
            assert "ON SCHEMA" not in sql and "CREATE TABLE" not in sql
        assert not any(
            secret in str(call["args"]) for secret in (OLD_PASSWORD, *saved["passwords"].values())
        )
    output = capsys.readouterr()
    assert not any(
        secret in output.out + output.err
        for secret in (
            OLD_PASSWORD,
            "old-writer-secret",
            "old-reader-secret",
            FERNET_KEY,
            JWT_KEY,
            CUBE_KEY,
            *saved["passwords"].values(),
        )
    )


def test_second_bootstrap_reuses_ownership_credentials_and_configuration(bootstrap: tuple) -> None:
    module, repo, state, server, calls, _ = bootstrap
    assert module.main() == 0
    first_files = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    _, first_state = _private_state(state)
    first_remote = server.read_bytes()
    first_call_count = len(_calls(calls))
    assert module.main() == 0
    assert first_files == {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert _private_state(state)[1] == first_state
    assert server.read_bytes() == first_remote
    later = _calls(calls)[first_call_count:]
    assert not any(
        "CREATE ROLE" in str(call["sql"]).upper() or "CREATE DATABASE" in str(call["sql"]).upper()
        for call in later
    )


def test_second_bootstrap_refuses_to_overwrite_user_rotated_strong_keys(bootstrap: tuple) -> None:
    module, repo, _, _, _, _ = bootstrap
    assert module.main() == 0
    for relative in CONFIG_FILES:
        file = repo / relative
        file.write_text(
            file.read_text()
            .replace(JWT_KEY, "bootstrap-user-rotated-jwt-secret-0123456789")
            .replace(CUBE_KEY, "bootstrap-user-rotated-cube-secret-0123456789")
        )
    rotated = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert module.main() == 1
    assert rotated == {file: (repo / file).read_bytes() for file in CONFIG_FILES}


def test_repeated_bootstrap_requires_fresh_admin_authorization(bootstrap: tuple) -> None:
    module, repo, state, _, calls, _ = bootstrap
    assert module.main() == 0
    original = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    state_file, _ = _private_state(state)
    original_state = state_file.read_bytes()
    first_call_count = len(_calls(calls))
    (repo / ".production-db-admin.env").unlink()
    assert module.main() == 1
    assert original == {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert state_file.read_bytes() == original_state
    attempted_users = [call["user"] for call in _calls(calls)[first_call_count:] if call["sql"]]
    assert attempted_users == ["shuzi_metadata"]


def test_weak_keys_are_replaced_without_replacing_fernet(bootstrap: tuple) -> None:
    module, repo, state, _, _, _ = bootstrap
    for relative in CONFIG_FILES:
        file = repo / relative
        file.write_text(
            file.read_text().replace(JWT_KEY, "dev-only-change-me").replace(CUBE_KEY, "weak")
        )
    assert module.main() == 0
    backend, cube, api, _ = [_environment(repo / file) for file in CONFIG_FILES]
    assert backend["SECRET_ENCRYPTION_KEY"] == FERNET_KEY
    assert backend["JWT_SIGNING_KEYS"] != "dev-only-change-me"
    assert len(backend["JWT_SIGNING_KEYS"]) >= 32
    assert cube["CUBEJS_API_SECRET"] == api["CUBEJS_API_SECRET"] != "weak"
    assert len(cube["CUBEJS_API_SECRET"]) >= 32
    saved = _private_state(state)[1]
    assert saved["keys"] == {
        "jwt": backend["JWT_SIGNING_KEYS"],
        "cube": cube["CUBEJS_API_SECRET"],
        "fernet": FERNET_KEY,
    }


def test_valid_fernet_key_is_preserved_in_all_backend_consumers_and_state(bootstrap: tuple) -> None:
    module, repo, state, _, _, _ = bootstrap
    assert len(base64.b64decode(FERNET_KEY, altchars=b"-_", validate=True)) == 32
    assert module.main() == 0
    assert all(
        _environment(repo / file).get("SECRET_ENCRYPTION_KEY") == FERNET_KEY
        for file in ("backend/.env", "cube/api.env", "cube/scheduler.env")
    )
    assert _private_state(state)[1]["keys"]["fernet"] == FERNET_KEY


@pytest.mark.parametrize("invalid", ["", "REPLACE_WITH_SECRET_ENCRYPTION_KEY", "not-valid-base64!"])
def test_invalid_fernet_key_is_generated_once_and_shared_by_backend_consumers(
    bootstrap: tuple, invalid: str
) -> None:
    module, repo, state, _, _, _ = bootstrap
    consumers = ("backend/.env", "cube/api.env", "cube/scheduler.env")
    for relative in consumers:
        file = repo / relative
        content = file.read_text()
        if FERNET_KEY in content:
            file.write_text(content.replace(FERNET_KEY, invalid))
        else:
            file.write_text(content + f"SECRET_ENCRYPTION_KEY='{invalid}'\n")
    assert module.main() == 0
    generated = _private_state(state)[1]["keys"]["fernet"]
    assert generated != invalid
    assert re.fullmatch(r"[A-Za-z0-9_-]{43}=", generated)
    assert len(base64.b64decode(generated, altchars=b"-_", validate=True)) == 32
    assert all(
        _environment(repo / file)["SECRET_ENCRYPTION_KEY"] == generated for file in consumers
    )
    first = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    saved = _private_state(state)[1]
    assert module.main() == 0
    assert first == {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert _private_state(state)[1] == saved


@pytest.mark.parametrize("stage", ["initial-conflict", "repeat-drift"])
def test_conflicting_valid_fernet_key_is_rejected_without_config_changes(
    bootstrap: tuple, stage: str
) -> None:
    module, repo, _, _, _, _ = bootstrap
    replacement = base64.urlsafe_b64encode(b"\x08" * 32).decode()
    if stage == "initial-conflict":
        api = repo / "cube/api.env"
        api.write_text(api.read_text() + f"SECRET_ENCRYPTION_KEY='{replacement}'\n")
    else:
        assert module.main() == 0
        for relative in ("backend/.env", "cube/api.env", "cube/scheduler.env"):
            file = repo / relative
            content = file.read_text()
            if FERNET_KEY in content:
                file.write_text(content.replace(FERNET_KEY, replacement))
            else:
                file.write_text(content + f"SECRET_ENCRYPTION_KEY='{replacement}'\n")
    original = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert module.main() == 1
    assert original == {file: (repo / file).read_bytes() for file in CONFIG_FILES}


def test_failed_database_statement_does_not_rewrite_configuration_or_print_credentials(
    bootstrap: tuple, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    module, repo, state, _, _, _ = bootstrap
    original = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    monkeypatch.setenv("TEST_DDL_FAILURE", "1")
    assert module.main() == 1
    assert original == {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    output = capsys.readouterr()
    saved = _private_state(state)[1]
    assert not any(
        secret in output.out + output.err
        for secret in (OLD_PASSWORD, *saved["passwords"].values(), *saved["keys"].values())
    )


def test_native_psql_is_preferred_over_container_client(bootstrap: tuple) -> None:
    module, _, _, _, calls, _ = bootstrap
    assert module.main() == 0
    operations = _calls(calls)
    assert any(call["command"] == "psql" for call in operations)
    assert not any(
        call["command"] == "docker" and call["args"][0] in ("run", "image") for call in operations
    )


def test_missing_psql_uses_only_readonly_local_image_id_without_credentials_in_arguments(
    bootstrap: tuple,
) -> None:
    module, _, _, _, calls, commands = bootstrap
    (commands / "psql").unlink()
    assert module.main() == 0
    operations = _calls(calls)
    clients = [
        call for call in operations if call["command"] == "docker" and call["args"][0] == "run"
    ]
    assert clients
    for call in clients:
        args = call["args"]
        assert IMAGE_ID in args and "--read-only" in args
        assert "--tmpfs" in args and "--network" in args
        assert OLD_PASSWORD not in str(args)
        assert not any(value.startswith("PGPASSWORD=") for value in args)
        runtime_args = args[: args.index(IMAGE_ID)]
        assert not any(
            value in runtime_args for value in ("--mount", "-v", "--volume", "exec", "pull")
        )
    assert not any(
        call["command"] == "docker" and call["args"][0] in ("exec", "pull") for call in operations
    )


@pytest.mark.parametrize("image_id", ["ankane/pgvector:latest", "sha256:abc", "sha256:" + "g" * 64])
def test_unverified_local_image_is_rejected_before_database_or_config_changes(
    bootstrap: tuple, monkeypatch: pytest.MonkeyPatch, image_id: str
) -> None:
    module, repo, _, server, calls, commands = bootstrap
    original = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    remote = server.read_bytes()
    (commands / "psql").unlink()
    monkeypatch.setenv("TEST_IMAGE_ID", image_id)
    assert module.main() == 1
    assert original == {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert server.read_bytes() == remote
    assert not any(
        call["command"] == "docker" and call["args"][0] == "run" for call in _calls(calls)
    )


def test_unprivileged_legacy_account_without_admin_override_does_not_change_configuration(
    bootstrap: tuple,
    capsys: pytest.CaptureFixture[str],
) -> None:
    module, repo, _, server, calls, _ = bootstrap
    _limited_legacy_account(server)
    (repo / ".production-db-admin.env").unlink()
    before = server.read_bytes()
    original = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert module.main() == 1
    assert "postgresql_initialization_permission_missing" in capsys.readouterr().out
    assert server.read_bytes() == before
    assert original == {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert not any("CREATE ROLE" in str(call["sql"]).upper() for call in _calls(calls))


def test_private_admin_override_initializes_same_host_without_leaking_admin_connection(
    bootstrap: tuple, capsys: pytest.CaptureFixture[str]
) -> None:
    module, repo, state, server, calls, _ = bootstrap
    _limited_legacy_account(server)
    admin = _admin_file(repo)
    original_admin = admin.read_bytes()
    assert module.main() == 0
    saved = _private_state(state)[1]
    assert "original_database_url" not in saved and "admin_database_url" not in saved
    serialized = json.dumps(saved)
    assert OLD_PASSWORD not in serialized and ADMIN_PASSWORD not in serialized
    assert "legacy_admin:" not in serialized and "bootstrap_admin:" not in serialized
    assert admin.read_bytes() == original_admin
    for relative in CONFIG_FILES:
        content = (repo / relative).read_text()
        assert ADMIN_PASSWORD not in content and "bootstrap_admin" not in content
    assert any(call["user"] == "bootstrap_admin" for call in _calls(calls))
    assert all(
        details["owner"] == "bootstrap_admin"
        for details in json.loads(server.read_text())["databases"].values()
    )
    first = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert module.main() == 0
    assert first == {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert _private_state(state)[1] == saved
    output = capsys.readouterr()
    assert ADMIN_PASSWORD not in output.out + output.err
    assert not any(ADMIN_PASSWORD in str(call["args"]) for call in _calls(calls))


def test_admin_override_without_creation_privileges_does_not_change_configuration(
    bootstrap: tuple, monkeypatch: pytest.MonkeyPatch
) -> None:
    module, repo, _, server, _, _ = bootstrap
    _limited_legacy_account(server)
    _admin_file(repo)
    monkeypatch.setenv("TEST_ADMIN_PRIVILEGED", "0")
    original = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    before = server.read_bytes()
    assert module.main() == 1
    assert server.read_bytes() == before
    assert original == {file: (repo / file).read_bytes() for file in CONFIG_FILES}


@pytest.mark.parametrize("unsafe", ["permissions", "symlink", "directory"])
def test_unsafe_admin_override_is_rejected_before_database_access(
    bootstrap: tuple, unsafe: str
) -> None:
    module, repo, _, server, calls, _ = bootstrap
    _limited_legacy_account(server)
    admin = _admin_file(repo)
    if unsafe == "permissions":
        admin.chmod(0o644)
    elif unsafe == "symlink":
        target = repo.parent / "other-private-admin.env"
        admin.rename(target)
        admin.symlink_to(target)
    else:
        admin.unlink()
        admin.mkdir(mode=0o700)
    original = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    before = server.read_bytes()
    assert module.main() == 1
    assert server.read_bytes() == before
    assert original == {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert not any(call["user"] == "bootstrap_admin" for call in _calls(calls))


@pytest.mark.parametrize("host,port", [("different-pg", 5432), ("existing-pg", 5433)])
def test_admin_override_for_another_pg_host_or_port_is_rejected_before_connecting(
    bootstrap: tuple, host: str, port: int
) -> None:
    module, repo, _, server, calls, _ = bootstrap
    _limited_legacy_account(server)
    _admin_file(repo, host=host, port=port)
    original = {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    before = server.read_bytes()
    assert module.main() == 1
    assert server.read_bytes() == before
    assert original == {file: (repo / file).read_bytes() for file in CONFIG_FILES}
    assert not any(call["user"] == "bootstrap_admin" for call in _calls(calls))


def test_real_compose_roundtrip_preserves_literal_dollars_quotes_backslashes_and_newlines(
    bootstrap: tuple, tmp_path: Path
) -> None:
    if REAL_DOCKER is None:
        pytest.skip("Docker Compose CLI is not installed; this test never requires a daemon")

    version = subprocess.run(
        [REAL_DOCKER, "compose", "version"], capture_output=True, check=False, timeout=60
    )
    if version.returncode:
        pytest.skip("Docker Compose plugin is unavailable; this test never requires a daemon")
    module, _, state, _, _, commands = bootstrap
    executable = commands / "docker"
    executable.write_text(
        f"#!{sys.executable}\n"
        "import os, sys\n"
        "assert sys.argv[1] == 'compose' and sys.argv[-3:] == ['config', '--format', 'json']\n"
        f"os.execv({REAL_DOCKER!r}, [{REAL_DOCKER!r}, *sys.argv[1:]])\n"
    )
    work = state / "renderer"
    work.mkdir(parents=True)
    candidate = work / "literal.env"
    values = {
        "LITERAL_DOLLAR": "$5 and ${UNSET_BOOTSTRAP_VARIABLE}",
        "BACKSLASH": r"one\two\\three",
        "QUOTES": "single ' and double \" quotes",
        "NEWLINES": "first\nsecond\tlast",
    }
    candidate.write_bytes(module._dotenv(values))
    assert module._compose_environments([candidate], work, candidate) == [values]


@pytest.mark.skipif(
    os.environ.get("SHUZI_BOOTSTRAP_REAL_PG") != "1",
    reason="Opt-in isolated PG test; set SHUZI_BOOTSTRAP_REAL_PG=1 for a new tmpfs container",
)
@pytest.mark.parametrize("operator", ["superuser", "non_superuser"])
def test_real_postgresql_bootstrap_is_idempotent_and_reader_acl_is_read_only(
    monkeypatch: pytest.MonkeyPatch, request: pytest.FixtureRequest, operator: str
) -> None:
    assert REAL_DOCKER is not None, "Opt-in PostgreSQL verification requires the Docker CLI"
    inspected = subprocess.run(
        [REAL_DOCKER, "image", "inspect", "postgres:16-alpine", "--format", "{{.Id}}"],
        capture_output=True,
        text=True,
        check=False,
        timeout=15,
    )
    assert inspected.returncode == 0, (
        "Cached postgres:16-alpine image is required; no pull attempted"
    )
    image_id = inspected.stdout.strip()
    assert re.fullmatch(r"sha256:[0-9a-f]{64}", image_id), "Cached image ID is invalid"
    token = uuid.uuid4().hex
    name = "shuzi-bootstrap-test-" + token
    secret = secrets.token_urlsafe(48)
    docker_env = os.environ.copy()
    docker_env["POSTGRES_PASSWORD"] = secret
    container_id = ""
    try:
        started = subprocess.run(
            [
                REAL_DOCKER,
                "run",
                "--detach",
                "--name",
                name,
                "--label",
                "shuzi.bootstrap-test=" + token,
                "--pull",
                "never",
                "--tmpfs",
                "/var/lib/postgresql/data",
                "--network",
                "none",
                "--env",
                "POSTGRES_PASSWORD",
                image_id,
            ],
            env=docker_env,
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
        assert started.returncode == 0, (
            "Isolated PostgreSQL container creation failed; details withheld"
        )
        new_id = started.stdout.strip()
        assert re.fullmatch(r"[0-9a-f]{64}", new_id), "New container ID is invalid"
        container_id = new_id
        request.node.user_properties.extend(
            [("isolated_pg_container_id", container_id), ("isolated_pg_container_name", name)]
        )
        spec = importlib.util.spec_from_file_location("bootstrap_real_pg_under_test", SCRIPT)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        monkeypatch.setitem(sys.modules, spec.name, module)
        spec.loader.exec_module(module)
        pg = module.Postgres.__new__(module.Postgres)
        pg.env = {key: value for key, value in os.environ.items() if not key.startswith("PG")} | {
            "PGHOST": "127.0.0.1",
            "PGPORT": "5432",
            "PGDATABASE": "postgres",
            "PGUSER": "postgres",
            "PGPASSWORD": secret,
            "PGCONNECT_TIMEOUT": "2",
        }
        pg.command = [REAL_DOCKER, "exec", "-i"]
        for field in (
            "PGHOST",
            "PGPORT",
            "PGDATABASE",
            "PGUSER",
            "PGPASSWORD",
            "PGCONNECT_TIMEOUT",
        ):
            pg.command.extend(["--env", field])
        pg.command.extend([container_id, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"])
        ready = False
        for _ in range(60):
            try:
                ready = pg.execute("SELECT 1;").strip() == "1"
            except module.BootstrapError:
                time.sleep(0.25)
            if ready:
                break
        assert ready, "Isolated PostgreSQL did not become ready; diagnostic output withheld"
        phase = "canary setup"
        try:
            pg.execute("CREATE DATABASE bootstrap_canary;")
            pg.execute(
                "CREATE TABLE canary (value text); INSERT INTO canary VALUES ('unchanged-canary');",
                database="bootstrap_canary",
            )
            canary_acl = pg.execute(
                "SELECT json_build_object('owner', pg_get_userbyid(datdba), 'acl', datacl::text) "
                "FROM pg_database WHERE datname='bootstrap_canary';"
            )
            superuser_pg = pg
            operator_name = "postgres"
            if operator == "non_superuser":
                phase = "non-superuser bootstrap operator setup"
                operator_name = "bootstrap_operator"
                operator_password = secrets.token_urlsafe(48)
                superuser_pg.execute(
                    f"CREATE ROLE {operator_name} LOGIN CREATEDB CREATEROLE NOSUPERUSER "
                    f"PASSWORD '{operator_password}';"
                )
                pg = module.Postgres.__new__(module.Postgres)
                pg.env = superuser_pg.env | {
                    "PGUSER": operator_name,
                    "PGPASSWORD": operator_password,
                }
                pg.command = superuser_pg.command.copy()
            state = {
                "marker": "shuzi-production-bootstrap:" + str(uuid.uuid4()),
                "passwords": {role: secrets.token_urlsafe(48) for role in ROLES},
            }
            phase = "initial inventory"
            initial = pg.inventory()
            assert initial["superuser"] is (operator == "superuser")
            assert initial["current_user"] == operator_name
            assert initial["createdb"] is True and initial["createrole"] is True
            assert initial["roles"] == dict.fromkeys(ROLES)
            assert initial["databases"] == dict.fromkeys(DATABASES)
            module._validate_inventory(initial, None)
            phase = "initial provisioning"
            module._provision(pg, initial, state)
            first = pg.inventory()
            module._validate_inventory(first, state)
            phase = "second provisioning"
            module._provision(pg, first, state)
            assert pg.inventory() == first
            phase = "metadata DDL"
            pg.execute(
                "CREATE TABLE public.bootstrap_metadata (id integer PRIMARY KEY); "
                "INSERT INTO public.bootstrap_metadata VALUES (1);",
                database=DATABASES[0],
                role=ROLES[0],
                password=state["passwords"][ROLES[0]],
            )
            phase = "snapshot writer DDL and COPY"
            pg.execute(
                "CREATE SCHEMA analytics_smoke; "
                "CREATE TABLE analytics_smoke.fact (id integer, amount numeric(38,6));\n"
                "COPY analytics_smoke.fact FROM STDIN;\n1\t9007199254740993.123456\n\\.\n"
                "GRANT USAGE ON SCHEMA analytics_smoke TO shuzi_snapshot_reader; "
                "GRANT SELECT ON analytics_smoke.fact TO shuzi_snapshot_reader;",
                database=DATABASES[1],
                role=ROLES[1],
                password=state["passwords"][ROLES[1]],
            )
            phase = "snapshot reader SELECT"
            assert (
                pg.execute(
                    "SELECT amount FROM analytics_smoke.fact;",
                    database=DATABASES[1],
                    role=ROLES[2],
                    password=state["passwords"][ROLES[2]],
                ).strip()
                == "9007199254740993.123456"
            )
            reader_env = pg.env | {
                "PGDATABASE": DATABASES[1],
                "PGUSER": ROLES[2],
                "PGPASSWORD": state["passwords"][ROLES[2]],
            }
            for forbidden in (
                "CREATE SCHEMA bootstrap_forbidden;",
                "INSERT INTO analytics_smoke.fact VALUES (2, 1);",
            ):
                denied = subprocess.run(
                    pg.command,
                    input="SET default_transaction_read_only=off; " + forbidden,
                    env=reader_env,
                    capture_output=True,
                    text=True,
                    check=False,
                    timeout=15,
                )
                assert denied.returncode != 0, "Reader unexpectedly acquired write access"
                assert "permission denied" in denied.stderr.lower(), (
                    "Rejection was not ACL enforcement"
                )
            phase = "canary verification"
            assert (
                superuser_pg.execute(
                    "SELECT value FROM canary;", database="bootstrap_canary"
                ).strip()
                == "unchanged-canary"
            )
            assert (
                superuser_pg.execute(
                    "SELECT json_build_object('owner', pg_get_userbyid(datdba), "
                    "'acl', datacl::text) "
                    "FROM pg_database WHERE datname='bootstrap_canary';"
                )
                == canary_acl
            )
        except module.BootstrapError:
            pytest.fail(
                f"Real PostgreSQL verification failed during {phase}; details withheld",
                pytrace=False,
            )
    finally:
        if container_id:
            removed = subprocess.run(
                [REAL_DOCKER, "rm", "-f", container_id],
                capture_output=True,
                check=False,
                timeout=15,
            )
            assert removed.returncode == 0, "Own isolated PostgreSQL container cleanup failed"
            remaining = subprocess.run(
                [REAL_DOCKER, "ps", "-a", "--filter", f"name=^/{name}$", "--format", "{{.ID}}"],
                capture_output=True,
                text=True,
                check=False,
                timeout=15,
            )
            assert remaining.returncode == 0 and not remaining.stdout.strip(), (
                "Own test container remains"
            )
