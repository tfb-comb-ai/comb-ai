

from __future__ import annotations

import base64
import fcntl
import json
import os
import re
import secrets
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit, urlunsplit

EXPECTED_REPO = Path("/opt/comb-ai")
REPO_PATH = EXPECTED_REPO
STATE_DIR = Path.home() / ".local/state/shuzi-production"
CONFIG_FILES = ("backend/.env", "cube/.env", "cube/api.env", "cube/scheduler.env")
ROLES = ("shuzi_metadata", "shuzi_snapshot_writer", "shuzi_snapshot_reader")
DATABASES = ("shuzi_metadata", "shuzi_snapshots")
PG_VARIABLES = (
    "PGHOST",
    "PGPORT",
    "PGDATABASE",
    "PGUSER",
    "PGPASSWORD",
    "PGCONNECT_TIMEOUT",
)


class BootstrapError(Exception):

    detail = ""


def _run(command: list[str], *, stdin: str = "", env: dict[str, str] | None = None) -> str:
    result = subprocess.run(
        command,
        input=stdin,
        capture_output=True,
        text=True,
        env=env,
        timeout=120,
        check=False,
    )
    if result.returncode:
        error = BootstrapError(
            f"external command failed: {' '.join(command[:2])} (exit {result.returncode})"
        )
        error.detail = result.stderr
        raise error
    return result.stdout


def _private_directory(path: Path) -> None:
    if any(parent.is_symlink() for parent in (path, *path.parents)):
        raise BootstrapError("private state path must not contain symlinks")
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.stat()
    if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise BootstrapError(
            f"private state directory must be owned by this user and mode 0700: {path} "
            f"(owner uid {info.st_uid}, mode {stat.S_IMODE(info.st_mode):o})"
        )


def _read_private(path: Path) -> bytes:
    if path.is_symlink():
        raise BootstrapError("private file must not be a symlink")
    info = path.stat()
    if (
        not stat.S_ISREG(info.st_mode)
        or info.st_uid != os.getuid()
        or stat.S_IMODE(info.st_mode) != 0o600
    ):
        raise BootstrapError(
            f"private file must be owned by this user and mode 0600: {path} "
            f"(owner uid {info.st_uid}, mode {stat.S_IMODE(info.st_mode):o}); "
            f"fix: chown $(id -u) {path} && chmod 600 {path}"
        )
    return path.read_bytes()


def _atomic_write(path: Path, content: bytes) -> None:
    descriptor, temporary = tempfile.mkstemp(prefix=".shuzi-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def _compose_environments(
    paths: list[Path], directory: Path, cube_env: Path
) -> list[dict[str, str]]:
    compose = directory / "env-files.json"
    document = {
        "services": {
            f"env{index}": {"image": "bootstrap-env-parser", "env_file": [str(path)]}
            for index, path in enumerate(paths)
        }
    }
    _atomic_write(compose, json.dumps(document).encode())
    output = _run(
        [
            "docker",
            "compose",
            "--project-name",
            "shuzi-bootstrap",
            "--env-file",
            str(cube_env),
            "-f",
            str(compose),
            "config",
            "--format",
            "json",
        ]
    )
    services = json.loads(output)["services"]
    environments = []
    for index in range(len(paths)):
        values = services[f"env{index}"]["environment"]
        if not isinstance(values, dict) or not all(
            isinstance(key, str) and isinstance(value, str) for key, value in values.items()
        ):
            raise BootstrapError("Compose environment contains missing or non-string values")

        environments.append({key: value.replace("$$", "$") for key, value in values.items()})
    return environments


def _pg_environment(url: str) -> dict[str, str]:
    parsed = urlsplit(url)
    if (
        parsed.scheme not in {"postgres", "postgresql", "postgresql+psycopg"}
        or not parsed.hostname
        or not parsed.username
        or not parsed.password
        or not parsed.path.strip("/")
        or parsed.fragment
    ):
        raise BootstrapError("existing metadata database connection is incomplete")

    query = parse_qs(parsed.query, strict_parsing=True) if parsed.query else {}
    if set(query) - {"sslmode", "connect_timeout", "application_name"}:
        raise BootstrapError("existing database connection uses unsupported options")
    env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
    env.update(
        {
            "PGHOST": parsed.hostname,
            "PGPORT": str(parsed.port or 5432),
            "PGDATABASE": unquote(parsed.path.lstrip("/")),
            "PGUSER": unquote(parsed.username),
            "PGPASSWORD": unquote(parsed.password),
            "PGCONNECT_TIMEOUT": "10",
        }
    )
    if "sslmode" in query:
        if query["sslmode"] not in [
            [mode]
            for mode in (
                "disable",
                "allow",
                "prefer",
                "require",
                "verify-ca",
                "verify-full",
            )
        ]:
            raise BootstrapError("database TLS mode is invalid")
        env["PGSSLMODE"] = query["sslmode"][0]
    return env


class Postgres:
    def __init__(self, env: dict[str, str]) -> None:
        self.env = env
        native = shutil.which("psql")
        if native:
            self.command = [native]
        else:
            image = _run(
                [
                    "docker",
                    "image",
                    "inspect",
                    "ankane/pgvector:latest",
                    "--format",
                    "{{.Id}}",
                ]
            ).strip()
            if not re.fullmatch(r"sha256:[0-9a-f]{64}", image):
                raise BootstrapError("local PostgreSQL client image ID is invalid")
            self.command = [
                "docker",
                "run",
                "--rm",
                "-i",
                "--read-only",
                "--tmpfs",
                "/tmp",
                "--network",
                "host",
                "--entrypoint",
                "psql",
            ]
            for key in (*PG_VARIABLES, *(("PGSSLMODE",) if "PGSSLMODE" in env else ())):
                self.command.extend(["--env", key])
            self.command.append(image)
        self.command.extend(["-X", "-qAt", "-v", "ON_ERROR_STOP=1"])

    def execute(
        self,
        sql: str,
        *,
        database: str | None = None,
        role: str | None = None,
        password: str | None = None,
    ) -> str:
        env = self.env.copy()
        if database is not None:
            env["PGDATABASE"] = database
        if role is not None:
            env["PGUSER"] = role
        if password is not None:
            env["PGPASSWORD"] = password
        return _run(self.command, stdin=sql, env=env)

    def inventory(self) -> dict[str, object]:
        role_names = ",".join(_literal(role) for role in ROLES)
        database_names = ",".join(_literal(database) for database in DATABASES)
        sql = f"""
SELECT json_build_object(
 'current_user', current_user, 'database', current_database(),
 'superuser', r.rolsuper, 'createdb', r.rolcreatedb, 'createrole', r.rolcreaterole,
 'roles', (SELECT json_object_agg(name, details) FROM (
   SELECT name, CASE WHEN p.oid IS NULL THEN NULL ELSE json_build_object(
     'comment', shobj_description(p.oid, 'pg_authid'), 'login', p.rolcanlogin,
     'superuser', p.rolsuper, 'createdb', p.rolcreatedb, 'createrole', p.rolcreaterole,
     'replication', p.rolreplication, 'bypassrls', p.rolbypassrls, 'inherit', p.rolinherit
     , 'member_of', (SELECT COALESCE(json_agg(pg_get_userbyid(m.roleid)), '[]'::json)
                    FROM pg_auth_members m WHERE m.member=p.oid)
   ) END AS details
   FROM unnest(ARRAY[{role_names}]) AS requested(name)
   LEFT JOIN pg_roles p ON p.rolname=requested.name
 ) roles),
 'databases', (SELECT json_object_agg(name, details) FROM (
   SELECT name, CASE WHEN d.oid IS NULL THEN NULL ELSE json_build_object(
     'comment', shobj_description(d.oid, 'pg_database'), 'owner', pg_get_userbyid(d.datdba)
   ) END AS details
   FROM unnest(ARRAY[{database_names}]) AS requested(name)
   LEFT JOIN pg_database d ON d.datname=requested.name
 ) databases)
) FROM pg_roles r WHERE r.rolname=current_user;
"""
        return json.loads(self.execute(sql))


def _literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _identifier(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def _strong_key(value: str) -> bool:
    lowered = value.lower()
    return len(value.encode()) >= 32 and not any(
        token in lowered for token in ("replace", "change-me", "change_me", "example", "dev-only")
    )


def _valid_fernet_key(value: str) -> bool:
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}=", value):
        return False
    return len(base64.b64decode(value, altchars=b"-_", validate=True)) == 32


def _database_url(original: str, role: str, password: str, database: str) -> str:
    parsed = urlsplit(original)
    host = parsed.hostname or ""
    if ":" in host:
        host = f"[{host}]"
    netloc = f"{quote(role, safe='')}:{quote(password, safe='')}@{host}:{parsed.port or 5432}"
    return urlunsplit(("postgresql+psycopg", netloc, f"/{database}", parsed.query, ""))


def _dotenv(values: dict[str, str]) -> bytes:
    lines = []
    for key, value in values.items():
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key) or any(
            ord(character) < 32 and character not in "\n\t" for character in value
        ):
            raise BootstrapError("configuration contains an unsupported dotenv key or value")
        escaped = (
            value.replace("\\", "\\\\")
            .replace('"', '\\"')
            .replace("$", "$$")
            .replace("\n", "\\n")
            .replace("\t", "\\t")
        )
        lines.append(f'{key}="{escaped}"\n')
    return "".join(lines).encode()


def _validate_inventory(inventory: dict[str, object], state: dict[str, object] | None) -> None:
    if not inventory.get("superuser") and not (
        inventory.get("createdb") and inventory.get("createrole")
    ):
        raise BootstrapError("existing database role cannot create roles and databases")
    marker = state["marker"] if state else None
    for details in inventory["roles"].values():
        if details is not None and (
            not marker
            or details.get("comment") != marker
            or details.get("login") is not True
            or details.get("member_of", []) != []
            or any(
                details.get(key) is not False
                for key in (
                    "superuser",
                    "createdb",
                    "createrole",
                    "replication",
                    "bypassrls",
                    "inherit",
                )
            )
        ):
            raise BootstrapError("existing role is not an owned least-privilege bootstrap resource")
    for details in inventory["databases"].values():
        if details is not None and (
            not marker
            or details.get("comment") != marker
            or details.get("owner") != inventory["current_user"]
        ):
            raise BootstrapError("existing database is not owned by this bootstrap state")


def _mirror_images(repo: Path) -> dict[str, str]:
    compose = (repo / "docker-compose.prod.yml").read_text()
    result = {}
    for key, name in (
        ("CUBE_IMAGE", "cubejs/cube"),
        ("CUBESTORE_IMAGE", "cubejs/cubestore"),
    ):
        defaults = set(re.findall(r"\$\{" + key + r":-([^}]+)\}", compose))
        if len(defaults) != 1:
            raise BootstrapError("production image default is ambiguous")
        image = defaults.pop()
        if not re.fullmatch(re.escape(name) + r":[^@]+@sha256:[0-9a-f]{64}", image):
            raise BootstrapError("production Cube image must contain an immutable digest")
        result[key] = "docker.1ms.run/" + image
    return result


def _configure(
    repo: Path,
    environments: list[dict[str, str]],
    state: dict[str, object],
    original_url: str,
) -> list[dict[str, str]]:
    backend, cube, api, scheduler = [values.copy() for values in environments]
    passwords, keys = state["passwords"], state["keys"]
    metadata_url = _database_url(original_url, ROLES[0], passwords[ROLES[0]], DATABASES[0])
    for values in (backend, api, scheduler):
        values.update(
            {
                "DATABASE_URL": metadata_url,
                "DEV_SKIP_AUTH": "false",
                "DEMO_MODE": "false",
                "DEMO_ALLOW_WITH_AUTH": "false",
                "JWT_SIGNING_KEYS": keys["jwt"],
                "SECRET_ENCRYPTION_KEY": keys["fernet"],
                "CUBE_URL": "http://cube:4000",
                "CUBEJS_API_SECRET": keys["cube"],
            }
        )
        values.pop("CUBE_URLS", None)
    backend.pop("CUBE_SNAPSHOT_DATABASE_URL", None)
    api.pop("CUBE_SNAPSHOT_DATABASE_URL", None)
    scheduler.update(
        {
            "CUBE_SNAPSHOT_DATABASE_URL": _database_url(
                original_url, ROLES[1], passwords[ROLES[1]], DATABASES[1]
            ),
            "CUBE_SNAPSHOT_READER": ROLES[2],
        }
    )
    pg = _pg_environment(original_url)
    cube.update(
        {
            "CUBEJS_API_SECRET": keys["cube"],
            "CUBE_PG_HOST": pg["PGHOST"],
            "CUBE_PG_PORT": pg["PGPORT"],
            "CUBE_PG_DATABASE": DATABASES[1],
            "CUBE_READER_USER": ROLES[2],
            "CUBE_READER_PASSWORD": passwords[ROLES[2]],
            **_mirror_images(repo),
        }
    )
    return [backend, cube, api, scheduler]


def _provision(pg: Postgres, inventory: dict[str, object], state: dict[str, object]) -> None:
    marker, passwords = state["marker"], state["passwords"]
    for role in ROLES:
        if inventory["roles"][role] is None:
            pg.execute(
                f"BEGIN; CREATE ROLE {_identifier(role)} LOGIN NOSUPERUSER NOCREATEDB "
                "NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS "
                f"PASSWORD {_literal(passwords[role])}; "
                f"COMMENT ON ROLE {_identifier(role)} IS {_literal(marker)}; COMMIT;"
            )
    for database in DATABASES:
        if inventory["databases"][database] is None:
            pg.execute(
                f"CREATE DATABASE {_identifier(database)} TEMPLATE template0;\n"
                f"COMMENT ON DATABASE {_identifier(database)} IS {_literal(marker)};"
            )
    pg.execute(
        f"REVOKE ALL ON DATABASE {_identifier(DATABASES[0])} FROM PUBLIC; "
        f"REVOKE ALL ON DATABASE {_identifier(DATABASES[1])} FROM PUBLIC; "
        + " ".join(
            f"REVOKE ALL ON DATABASE {_identifier(database)} FROM "
            + ",".join(_identifier(role) for role in ROLES)
            + ";"
            for database in DATABASES
        )
        + " "
        + f"GRANT CONNECT ON DATABASE {_identifier(DATABASES[0])} TO {_identifier(ROLES[0])}; "
        f"GRANT CONNECT, CREATE ON DATABASE {_identifier(DATABASES[1])} "
        f"TO {_identifier(ROLES[1])}; "
        f"GRANT CONNECT ON DATABASE {_identifier(DATABASES[1])} TO {_identifier(ROLES[2])};"
    )
    pg.execute(
        f"REVOKE ALL ON SCHEMA public FROM PUBLIC; "
        f"GRANT USAGE, CREATE ON SCHEMA public TO {_identifier(ROLES[0])}; "
        f"ALTER ROLE {_identifier(ROLES[0])} IN DATABASE {_identifier(DATABASES[0])} "
        "SET search_path = public;",
        database=DATABASES[0],
    )
    pg.execute(
        "REVOKE ALL ON SCHEMA public FROM PUBLIC; "
        f"ALTER ROLE {_identifier(ROLES[2])} IN DATABASE {_identifier(DATABASES[1])} "
        "SET default_transaction_read_only = on; "
        f"ALTER ROLE {_identifier(ROLES[2])} IN DATABASE {_identifier(DATABASES[1])} "
        "SET statement_timeout = '60s';",
        database=DATABASES[1],
    )
    for role, database in zip(ROLES, (DATABASES[0], DATABASES[1], DATABASES[1]), strict=True):
        if (
            pg.execute("SELECT 1;", database=database, role=role, password=passwords[role]).strip()
            != "1"
        ):
            raise BootstrapError("new database role connectivity check failed")


def _bootstrap_locked(repo: Path, state_dir: Path) -> None:
    state_path = state_dir / "state.json"
    state = (
        json.loads(_read_private(state_path))
        if state_path.exists() or state_path.is_symlink()
        else None
    )
    if state is not None and (
        not isinstance(state, dict)
        or state.get("version") != 1
        or state.get("repo") != str(repo)
        or state.get("host") != "comb-ai-prod"
        or not re.fullmatch(r"shuzi-production-bootstrap:[0-9a-f-]{36}", state.get("marker", ""))
        or set(state.get("passwords", {})) != set(ROLES)
        or set(state.get("keys", {})) != {"jwt", "cube", "fernet"}
        or not all(
            isinstance(value, str) and _strong_key(value) for value in state["passwords"].values()
        )
        or not all(isinstance(value, str) for value in state["keys"].values())
        or not _valid_fernet_key(state["keys"]["fernet"])
    ):
        raise BootstrapError("private bootstrap state is invalid")
    paths = [repo / file for file in CONFIG_FILES]
    originals = [path.read_bytes() for path in paths]
    with tempfile.TemporaryDirectory(prefix="work-", dir=state_dir) as work:
        working = Path(work)
        environments = _compose_environments(paths, working, paths[1])
        if state is not None:
            for field, key in (("JWT_SIGNING_KEYS", "jwt"), ("CUBEJS_API_SECRET", "cube")):
                for values in environments:
                    current = values.get(field, "")
                    if all(_strong_key(part.strip()) for part in current.split(",")) and (
                        current != state["keys"][key]
                    ):
                        raise BootstrapError("current strong keys differ from bootstrap state")
            if any(
                _valid_fernet_key(values.get("SECRET_ENCRYPTION_KEY", ""))
                and values["SECRET_ENCRYPTION_KEY"] != state["keys"]["fernet"]
                for values in environments
            ):
                raise BootstrapError("current encryption key differs from bootstrap state")
        original_url = (environments[0] | environments[2]).get("DATABASE_URL", "")
        admin_path = repo / ".production-db-admin.env"
        admin_url = original_url
        if admin_path.exists() or admin_path.is_symlink():
            _read_private(admin_path)
            admin_url = _compose_environments([admin_path], working, paths[1])[0].get(
                "DATABASE_URL", ""
            )
        target_env, admin_env = (
            _pg_environment(original_url),
            _pg_environment(admin_url),
        )
        endpoint = {key: target_env[key] for key in ("PGHOST", "PGPORT")}
        if state is not None and state.get("endpoint") != endpoint:
            raise BootstrapError("PostgreSQL endpoint differs from bootstrap state")
        if (target_env["PGHOST"], target_env["PGPORT"]) != (
            admin_env["PGHOST"],
            admin_env["PGPORT"],
        ):
            raise BootstrapError(
                "bootstrap administrator must use the existing PostgreSQL endpoint"
            )
        pg = Postgres(admin_env)
        inventory = pg.inventory()
        _validate_inventory(inventory, state)
        if state is None:
            jwt_candidates = list(
                dict.fromkeys(
                    values["JWT_SIGNING_KEYS"]
                    for values in environments
                    if "JWT_SIGNING_KEYS" in values
                    and all(
                        _strong_key(key.strip()) for key in values["JWT_SIGNING_KEYS"].split(",")
                    )
                )
            )
            if len(jwt_candidates) > 1:
                raise BootstrapError("existing strong JWT signing keys disagree")
            jwt = jwt_candidates[0] if jwt_candidates else secrets.token_urlsafe(48)
            cube_keys = [values.get("CUBEJS_API_SECRET", "") for values in environments]
            strong_cube = list(dict.fromkeys(key for key in cube_keys if _strong_key(key)))
            if len(strong_cube) > 1:
                raise BootstrapError("existing strong Cube service keys disagree")
            fernet_keys = list(
                dict.fromkeys(
                    values["SECRET_ENCRYPTION_KEY"]
                    for values in environments
                    if _valid_fernet_key(values.get("SECRET_ENCRYPTION_KEY", ""))
                )
            )
            if len(fernet_keys) > 1:
                raise BootstrapError("existing valid encryption keys disagree")
            state = {
                "version": 1,
                "repo": str(repo),
                "host": "comb-ai-prod",
                "marker": "shuzi-production-bootstrap:" + str(uuid.uuid4()),
                "endpoint": endpoint,
                "passwords": {role: secrets.token_urlsafe(48) for role in ROLES},
                "keys": {
                    "jwt": jwt,
                    "cube": strong_cube[0] if strong_cube else secrets.token_urlsafe(48),
                    "fernet": (
                        fernet_keys[0]
                        if fernet_keys
                        else base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
                    ),
                },
            }
        configured = _configure(repo, environments, state, original_url)
        candidates = []
        for index, values in enumerate(configured):
            candidate = working / f"env{index}"
            _atomic_write(candidate, _dotenv(values))
            candidates.append(candidate)
        if _compose_environments(candidates, working, candidates[1]) != configured:
            raise BootstrapError("candidate dotenv configuration failed round-trip validation")
        _run(
            [
                "docker",
                "compose",
                "--project-name",
                "shuzi",
                "--env-file",
                str(candidates[1]),
                "-f",
                str(repo / "docker-compose.prod.yml"),
                "config",
                "--format",
                "json",
            ]
        )
        backups = state_dir / "backup"
        _private_directory(backups)
        for file, content in zip(CONFIG_FILES, originals, strict=True):
            backup = backups / file.replace("/", "_")
            if backup.exists() or backup.is_symlink():
                _read_private(backup)
            else:
                _atomic_write(backup, content)
        _atomic_write(state_path, json.dumps(state).encode())
        _provision(pg, inventory, state)
        _validate_inventory(pg.inventory(), state)
        try:
            for path, candidate in zip(paths, candidates, strict=True):
                _atomic_write(path, candidate.read_bytes())
        except OSError:
            for path, content in zip(paths, originals, strict=True):
                _atomic_write(path, content)
            raise


def main(argv: list[str] | None = None) -> int:
    try:
        args = [] if argv is None else argv
        repo = REPO_PATH
        if args:
            if len(args) != 2 or args[0] != "--repo-path":
                raise BootstrapError("unsupported bootstrap arguments")
            repo = Path(args[1])
        if socket.gethostname().split(".", 1)[0] != "comb-ai-prod":
            raise BootstrapError("production host is not verified")
        if repo != EXPECTED_REPO or repo.resolve() != EXPECTED_REPO:
            raise BootstrapError("production repository path is not canonical")
        if not (repo / ".git").is_dir() or shutil.which("docker") is None:
            raise BootstrapError("verified repository or Docker client is unavailable")
        if STATE_DIR.resolve().is_relative_to(repo):
            raise BootstrapError("private state must be outside the repository")
        for file in CONFIG_FILES:
            path = repo / file
            if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(repo):
                raise BootstrapError("production configuration file is missing or unsafe")
        _private_directory(STATE_DIR)
        lock = STATE_DIR / "lock"
        descriptor = os.open(lock, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(descriptor, "w") as stream:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            _bootstrap_locked(repo, STATE_DIR)
        print("production_bootstrap_complete metadata=shuzi_metadata snapshots=shuzi_snapshots")
        return 0
    except BootstrapError as error:

        categories = dict(
            [
                (
                    "existing database role cannot create roles and databases",
                    "postgresql_initialization_permission_missing",
                ),
                ("external command failed; diagnostic output withheld", "client_command_failed"),
                (
                    "existing database connection uses unsupported options",
                    "database_options_unsupported",
                ),
                (
                    "Compose environment contains missing or non-string values",
                    "environment_value_missing",
                ),
                (
                    "private file must be owned by this user and mode 0600",
                    "private_file_permissions_invalid",
                ),
                (
                    "private state directory must be owned by this user and mode 0700",
                    "private_state_permissions_invalid",
                ),
            ]
        )
        category = categories.get(str(error), "configuration_or_resource_validation_failed")
        print(f"production_bootstrap_failed: {category}; details withheld")
    except Exception:  # noqa: BLE001
        print(
            "production_bootstrap_failed: validation or client operation failed; details withheld"
        )
    return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
