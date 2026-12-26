from __future__ import annotations

import json
import os
import shlex
import shutil
import socket
import subprocess
import threading
import time
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from modules.cube_gateway import registry
from modules.cube_gateway.client import CubeClient, CubeTransportError
from modules.data_platform.cube_snapshot import runtime_snapshot_sql

pytestmark = pytest.mark.skipif(
    os.environ.get("CUBE_DOCKER_TEST") != "1", reason="opt-in real Cube container"
)

ROOT = Path(__file__).resolve().parents[2]
SECRET = "snapshot-binding-live-secret-at-least-32-bytes"
CUR, OLD = "a" * 64, "b" * 64
TABLES = {
    "dim_park": (
        ["park_code", "park_name"],
        [(f"P{i}", f"park{i}") for i in (1, 2, 3, 4)],
    ),
    "dim_month": (["month"], [("2026-08",), ("2026-09",)]),
    "ops": (
        ["park_code", "month", "bldg", "area"],
        [
            ("P1", "2026-08", "B1", 100),
            ("P1", "2026-09", "B1", 110),
            ("P2", "2026-09", "B1", 200),
            ("P2", "2026-09", "B2", 50),
        ],
    ),
    "noi": (
        ["park_code", "month", "entity", "noi"],
        [
            ("P1", "2026-08", "E1", 10),
            ("P1", "2026-09", "E1", 11),
            ("P3", "2026-09", "E1", 30),
            ("P9", "2026-09", "E1", 7),
        ],
    ),
}
KEYS = {
    "dim_park": ["park_code"],
    "dim_month": ["month"],
    "ops": ["park_code", "month", "bldg"],
    "noi": ["park_code", "month", "entity"],
}
AMOUNT = {"ops": "area", "noi": "noi"}


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _cube(schema: str, name: str, legacy: bool, joins=(), measures=()) -> dict:
    columns, _ = TABLES[name]
    location = {"schema": schema, "table": name, "snapshot_id": CUR, "columns": columns}
    dimensions = [
        {
            "name": column,
            "sql": f'{{CUBE}}."{column}"',
            "type": "string",
            **({"primary_key": True} if column in KEYS[name] else {}),
        }
        for column in columns
        if column != AMOUNT.get(name)
    ]

    dimensions.append(
        {"name": "__shuzi_snapshot_id", "sql": '{CUBE}."__shuzi_snapshot_id"', "type": "string"}
    )
    return {
        "name": name,
        "sql": runtime_snapshot_sql(location, name, legacy=legacy),
        "dimensions": dimensions,
        "measures": list(measures),
        "joins": [{"name": t, "relationship": r, "sql": s} for t, r, s in joins],
    }


def _on(a: str, b: str, column: str) -> str:
    return f'{{{a}}}."{column}" = {{{b}}}."{column}"'


AREA = [{"name": "area", "type": "sum", "sql": '{CUBE}."area"'}]
NOI = [{"name": "noi_sum", "type": "sum", "sql": '{CUBE}."noi"'}]


def dim_rooted(schema: str, legacy: bool = False) -> dict:

    return {
        "cubes": [
            _cube(
                schema,
                "dim_park",
                legacy,
                [
                    ("ops", "one_to_many", _on("dim_park", "ops", "park_code")),
                    ("noi", "one_to_many", _on("dim_park", "noi", "park_code")),
                ],
            ),
            _cube(schema, "ops", legacy, measures=AREA),
            _cube(schema, "noi", legacy, measures=NOI),
        ],
        "views": [
            {
                "name": "v",
                "cubes": [
                    {"join_path": "dim_park", "includes": ["park_name"]},
                    {"join_path": "dim_park.ops", "includes": ["area"]},
                    {"join_path": "dim_park.noi", "includes": ["noi_sum"]},
                ],
            }
        ],
    }


def multi_fact(schema: str, legacy: bool = False) -> dict:

    shared = lambda fact: [  # noqa: E731
        ("dim_park", "many_to_one", _on(fact, "dim_park", "park_code")),
        ("dim_month", "many_to_one", _on(fact, "dim_month", "month")),
    ]
    return {
        "cubes": [
            _cube(schema, "ops", legacy, shared("ops"), AREA),
            _cube(schema, "noi", legacy, shared("noi"), NOI),
            _cube(schema, "dim_park", legacy),
            _cube(schema, "dim_month", legacy),
        ],
        "views": [
            {
                "name": "v",
                "cubes": [
                    {"join_path": "ops", "includes": ["area"]},
                    {"join_path": "noi", "includes": ["noi_sum"]},
                    {"join_path": "dim_park", "includes": ["park_name"]},
                    {"join_path": "dim_month", "includes": ["month"]},
                ],
            }
        ],
    }


@pytest.fixture(scope="module")
def live():
    models: dict[str, dict] = {}

    class Handler(BaseHTTPRequestHandler):
        def _send(self, code: int, body: object = None) -> None:
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            if body is not None:
                self.wfile.write(json.dumps(body).encode())

        def do_GET(self) -> None:
            if self.headers.get("X-Cube-Model-Secret") != SECRET:
                return self._send(403)
            if self.path.startswith("/internal/cube/row-filter"):
                return self._send(200, {"none": True})
            if self.path.endswith("/refresh-contexts"):
                return self._send(200, [])
            model = models.get(self.path.rsplit("/", 1)[-1])
            return self._send(200, model) if model is not None else self._send(404, {})

        def do_POST(self) -> None:
            self.rfile.read(int(self.headers.get("Content-Length", 0)))
            self._send(204)

        def log_message(self, *args: object) -> None:
            pass

    callback = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=callback.serve_forever, daemon=True).start()
    url = make_url(os.environ["DATABASE_URL"])
    engine = create_engine(os.environ["DATABASE_URL"])
    schema = "snapbind_" + uuid4().hex[:10]
    with engine.begin() as db:
        db.execute(text(f'CREATE SCHEMA "{schema}"'))
        for name, (columns, rows) in TABLES.items():
            typed = ", ".join(
                f'"{c}" {"numeric(20,4)" if c == AMOUNT.get(name) else "text"}' for c in columns
            )
            db.execute(
                text(f'CREATE TABLE "{schema}"."{name}" (__shuzi_snapshot_id text, {typed})')
            )
            for snapshot, scale in ((CUR, 1), (OLD, 1000)):
                for row in rows:
                    values = [
                        str(Decimal(v) * scale) if c == AMOUNT.get(name) else v
                        for c, v in zip(columns, row, strict=True)
                    ]

                    if name == "dim_park" and snapshot == OLD:
                        values[1] = "OLD-" + values[1]
                    db.execute(
                        text(
                            f'INSERT INTO "{schema}"."{name}" VALUES '
                            f"(:s, {', '.join(f':v{i}' for i in range(len(values)))})"
                        ),
                        {"s": snapshot, **{f"v{i}": v for i, v in enumerate(values)}},
                    )
    docker = shlex.split(os.environ.get("CUBE_DOCKER", "docker"))
    container = "shuzi-snapbind-" + uuid4().hex[:8]
    port = _free_port()
    env = {
        "PORT": str(port),
        "CUBEJS_PG_SQL_PORT": str(_free_port()),
        "CUBEJS_API_SECRET": SECRET,
        "CUBEJS_DEV_MODE": "false",
        "CUBEJS_TESSERACT_SQL_PLANNER": "true",
        "CUBEJS_CACHE_AND_QUEUE_DRIVER": "memory",
        "CUBEJS_TELEMETRY": "false",
        "CUBEJS_LOG_LEVEL": "warn",
        "CUBEJS_DB_TYPE": "postgres",
        "CUBEJS_DB_HOST": url.host or "127.0.0.1",
        "CUBEJS_DB_PORT": str(url.port or 5432),
        "CUBEJS_DB_NAME": url.database or "",
        "CUBEJS_DB_USER": url.username or "",
        "CUBEJS_DB_PASS": url.password or "",
        "SHUZI_MODEL_API_URL": f"http://127.0.0.1:{callback.server_address[1]}",
    }
    envfile = Path(f"/tmp/{container}.env")
    envfile.write_text("\n".join(f"{k}={v}" for k, v in env.items()))
    envfile.chmod(0o600)
    image = os.environ.get(
        "CUBE_IMAGE",
        "cubejs/cube:v1.8.31@sha256:62b3596bb6405b4663d18ca3215a2970b7fb0959f565f57078d8bd4a707c6f65",
    )

    server_dir = os.environ.get("CUBE_SERVER_DIR", "")
    process: subprocess.Popen | None = None
    try:
        if server_dir:
            workdir = Path(f"/tmp/{container}")
            workdir.mkdir()
            (workdir / "cube.js").symlink_to(ROOT / "cube" / "cube.js")
            (workdir / "node_modules").symlink_to(Path(server_dir) / "node_modules")
            binary = Path(server_dir) / "node_modules/@cubejs-backend/server/bin/server"
            log = (workdir / "cube.log").open("w")
            process = subprocess.Popen(
                ["node", str(binary)],
                cwd=workdir,
                env={**os.environ, **env},
                stdout=log,
                stderr=log,
            )
        else:
            subprocess.run(
                [
                    *docker, "run", "-d", "--name", container, "--network", "host",
                    "--env-file", str(envfile),
                    "-v", f"{ROOT}/cube/cube.js:/cube/conf/cube.js:ro", image,
                ],
                check=True,
                capture_output=True,
            )  # fmt: skip
        cube_url = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + 120
        while True:
            try:
                if httpx.get(f"{cube_url}/readyz", timeout=2).status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            if time.monotonic() > deadline and process is not None:
                pytest.fail(
                    f"Cube 没起来：{(Path(f'/tmp/{container}') / 'cube.log').read_text()[-2000:]}"
                )
            if time.monotonic() > deadline:
                logs = subprocess.run(
                    [*docker, "logs", "--tail", "30", container], capture_output=True, text=True
                )
                pytest.fail(f"Cube 没起来：{logs.stdout[-2000:]}{logs.stderr[-2000:]}")
            time.sleep(0.5)
        with CubeClient(cube_url, SECRET, timeout=120) as client:

            def query(model: dict, q: dict, snapshots: dict[str, str] | None = None) -> list:
                key = registry.digest(model)
                models[key] = model
                bound = snapshots or {c["name"]: CUR for c in model["cubes"]}
                artifact = registry.Artifact(
                    "live",
                    "live",
                    "ds",
                    "v1",
                    {"snapshots": {n: {"snapshot_id": s} for n, s in bound.items()}},
                    model,
                    key,
                )
                context = {**registry.cube_context(artifact), "tenant": "live", "actor": "live"}
                rows = [
                    tuple(
                        Decimal(str(v)) if k.endswith(("area", "noi_sum")) and v is not None else v
                        for k, v in row.items()
                    )
                    for row in client.load({"limit": 5000, **q}, context)
                ]
                return sorted(rows, key=lambda row: [(v is None, v) for v in row])

            yield query, schema
    finally:
        if process is not None:
            process.terminate()
            process.wait(timeout=30)
            shutil.rmtree(f"/tmp/{container}", ignore_errors=True)
        else:
            subprocess.run([*docker, "rm", "-f", container], check=False, capture_output=True)
        envfile.unlink(missing_ok=True)
        callback.shutdown()
        with engine.begin() as db:
            db.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()


BY_PARK = {"dimensions": ["v.park_name"], "measures": ["v.area", "v.noi_sum"]}
D = Decimal


def test_以园区为根同查两张事实表_不读旧快照也不吞园区(live) -> None:

    query, schema = live
    assert query(dim_rooted(schema), BY_PARK) == [
        ("park1", D(210), D(21)),
        ("park2", D(250), None),
        ("park3", None, D(30)),
        ("park4", None, None),
    ]


def test_多事实视图_按共用的园区和月份同查(live) -> None:
    query, schema = live

    assert query(multi_fact(schema), BY_PARK) == [
        ("park1", D(210), D(21)),
        ("park2", D(250), None),
        ("park3", None, D(30)),
        (None, None, D(7)),
    ]
    september = {
        "dimensions": ["v.park_name", "v.month"],
        "measures": ["v.area", "v.noi_sum"],
        "filters": [
            {"member": "v.month", "operator": "equals", "values": ["2026-09"]},
            {"member": "v.park_name", "operator": "set"},
        ],
    }
    assert query(multi_fact(schema), september) == [
        ("park1", "2026-09", D(110), D(11)),
        ("park2", "2026-09", D(250), None),
        ("park3", "2026-09", None, D(30)),
    ]


def test_同一份编译_不同快照各读各的(live) -> None:
    query, schema = live
    model = multi_fact(schema)
    assert ("park3", None, D(30)) in query(model, BY_PARK)
    old = query(model, BY_PARK, {c["name"]: OLD for c in model["cubes"]})
    assert ("OLD-park1", D(210000), D(21000)) in old


def test_缺了用到的表的快照就报错_不退成读全部快照(live) -> None:
    query, schema = live
    model = dim_rooted(schema)
    snapshots = {c["name"]: CUR for c in model["cubes"]}
    snapshots.pop("noi")

    with pytest.raises(CubeTransportError):
        query(model, BY_PARK, snapshots)


def test_老写法的模型照旧只读自己的快照(live) -> None:

    query, schema = live

    assert query(dim_rooted(schema, legacy=True), {"measures": ["v.noi_sum"]}) == [(D(51),)]
