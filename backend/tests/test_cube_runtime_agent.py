from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import pytest

AGENT = Path(__file__).resolve().parents[2] / "cube" / "runtime" / "agent.mjs"
SECRET = "agent-secret-at-least-32-bytes-long-xxxxxx"
AGENT_SECRET = "local-agent-secret-at-least-32-bytes-long"
TOKEN = "sjt_test-token"
DIGEST = "sha256:" + "a" * 64
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="需要 node")


def config(**cube_env: str) -> dict:
    return {
        "revision": 3,
        "services": {
            "cube": {"env": cube_env, "env_hash": "aaaa", "generation": 2},
            "cube-refresh-worker": {"env": {}, "env_hash": "bbbb", "generation": 0},
            "cubestore": {
                "env": {"CUBESTORE_LOG_LEVEL": "info"},
                "env_hash": "cccc",
                "generation": 1,
            },
        },
    }


class Platform:
    def __init__(self, answer: tuple[int, object] = (200, None), **options: object) -> None:
        self.answer = (answer[0], config() if answer[1] is None else answer[1])
        self.join: tuple[int, object] = options.get(  # type: ignore[assignment]
            "join", (200, {"node_id": "local", "cluster_id": "default", "role": "primary"})
        )
        self.ready = options.get("ready", True)

        self.files: dict[str, bytes] = options.get("files", {})  # type: ignore[assignment]
        self.jar_delay = float(options.get("jar_delay", 0))  # type: ignore[arg-type]
        self.requests: list[tuple[str, str, dict, object]] = []
        self.posted_at: list[float] = []
        self.status_at: list[float] = []
        platform = self

        class Handler(BaseHTTPRequestHandler):
            def _reply(self, status: int, body: object) -> None:
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                if status != 204:
                    self.wfile.write(json.dumps(body).encode())

            def _authorized(self) -> bool:
                return (
                    self.headers.get("X-Cube-Model-Secret") == SECRET
                    or self.headers.get("X-Shuzi-Agent-Secret") == AGENT_SECRET
                    or self.headers.get("X-Shuzi-Join-Token") == TOKEN
                )

            def do_GET(self) -> None:
                path = urlsplit(self.path).path
                platform.requests.append(("GET", self.path, dict(self.headers), None))
                if path == "/readyz":
                    return self._reply(200 if platform.ready else 503, {})
                if not self._authorized():
                    return self._reply(401, {})
                if "/jdbc-drivers/" in path:
                    time.sleep(platform.jar_delay)
                    body = platform.files.get(path.rsplit("/", 1)[-1])
                    if body is None:
                        return self._reply(404, {})
                    self.send_response(200)
                    self.send_header("Content-Type", "application/java-archive")
                    self.end_headers()
                    self.wfile.write(body)
                    return None
                self._reply(*platform.answer)

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length) or b"{}")
                platform.requests.append(("POST", self.path, dict(self.headers), body))
                platform.posted_at.append(time.time())
                if self.path.endswith("/runtime-status"):
                    platform.status_at.append(time.time())
                if not self._authorized():
                    return self._reply(401, {})
                if self.path.endswith("/nodes/join"):
                    return self._reply(*platform.join)
                self._reply(204, None)

            def log_message(self, *args: object) -> None:
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def run(self, runtime: Path, **env: str) -> subprocess.CompletedProcess:
        full = {
            "PATH": os.environ.get("PATH", ""),
            "CUBEJS_API_SECRET": SECRET,
            "SHUZI_MODEL_API_URL": self.base,
            "SHUZI_RUNTIME_DIR": str(runtime),
            "SHUZI_CUBE_READY_URL": f"{self.base}/readyz",
            **env,
        }
        return subprocess.run(
            ["node", str(AGENT), "--once"], env=full, capture_output=True, text=True, timeout=30
        )

    def posts(self, suffix: str) -> list[dict]:
        return [body for m, p, _, body in self.requests if m == "POST" and p.endswith(suffix)]

    def close(self) -> None:
        self.server.shutdown()


@pytest.fixture
def platform():
    made: list[Platform] = []

    def make(*args, **kwargs) -> Platform:
        made.append(Platform(*args, **kwargs))
        return made[-1]

    yield make
    for item in made:
        item.close()


def agent_once(runtime: Path, answer: tuple[int, object]) -> tuple[int, list[dict]]:
    fake = Platform(answer)
    try:
        done = fake.run(runtime)
    finally:
        fake.close()
    return done.returncode, fake.posts("/runtime-status")


def sh_read(runtime: Path, name: str, file: str = "cube.env") -> str:
    out = subprocess.run(
        ["sh", "-c", f'. ./{file}; printf "%s" "${name}"'],
        cwd=runtime,
        capture_output=True,
        text=True,
        check=True,
    )
    return out.stdout


def test_写出每个服务的_env_和重启号(tmp_path: Path) -> None:
    code, _ = agent_once(
        tmp_path, (200, config(CUBEJS_CONCURRENCY="6", SHUZI_PG_OPTIONS="-c work_mem=64MB"))
    )
    assert code == 0
    lines = (tmp_path / "cube.env").read_text().splitlines()
    assert lines[0] == "# shuzi-env aaaa"
    assert sh_read(tmp_path, "CUBEJS_CONCURRENCY") == "6"
    assert sh_read(tmp_path, "SHUZI_PG_OPTIONS") == "-c work_mem=64MB"
    assert (tmp_path / "cube.generation").read_text().strip() == "2"
    assert (tmp_path / "cubestore.generation").read_text().strip() == "1"
    assert (tmp_path / "cube-refresh-worker.env").read_text().strip() == "# shuzi-env bbbb"
    assert not list(tmp_path.glob("*.tmp"))


@pytest.mark.parametrize(
    "age,valid,expected", [(0, True, "host"), (31, True, "pipeline"), (0, False, "pipeline")]
)
def test_仅新鲜有效的宿主部署执行器允许网页部署(tmp_path, platform, age, valid, expected):
    answer = {**config(), "deployment_reporting": True}
    marker = tmp_path / "deployer.running"
    marker.write_text(
        json.dumps({"started_at": "2026-10-13T00:00:00Z", "updated_at": time.time()})
        if valid
        else "broken"
    )
    os.utime(marker, (time.time() - age, time.time() - age))
    fake = platform((200, answer))
    result = fake.run(tmp_path)
    assert result.returncode == 0, result.stderr
    assert fake.posts("/runtime-status")[-1]["deployment_mode"] == expected


def test_旧平台不发送它不支持的部署能力字段(tmp_path, platform):
    (tmp_path / "deployer.running").write_text('{"started_at":"today","updated_at":1}')
    fake = platform()
    assert fake.run(tmp_path).returncode == 0
    assert "deployment_mode" not in fake.posts("/runtime-status")[-1]


def test_值只按字面量写出(tmp_path: Path) -> None:
    agent_once(tmp_path, (200, config(SHUZI_PG_OPTIONS="a'b$(id)`id`")))
    assert sh_read(tmp_path, "SHUZI_PG_OPTIONS") == "a'b$(id)`id`"


def test_后端出错时保留旧文件(tmp_path: Path) -> None:
    (tmp_path / "cube.env").write_text("# shuzi-env old\nexport CUBEJS_CONCURRENCY='4'\n")
    (tmp_path / "cube.generation").write_text("7\n")
    code, reports = agent_once(tmp_path, (500, {"error": "boom"}))
    assert code != 0
    assert (tmp_path / "cube.env").read_text().startswith("# shuzi-env old")
    assert (tmp_path / "cube.generation").read_text().strip() == "7"
    assert reports == []


def test_非法键或带换行的值整轮不写(tmp_path: Path) -> None:
    for bad in (config(**{"lower_case": "1"}), config(CUBEJS_CONCURRENCY="6\nexport X=1")):
        code, _ = agent_once(tmp_path, (200, bad))
        assert code != 0
        assert not (tmp_path / "cube.env").exists()
        assert not (tmp_path / "cubestore.env").exists()


def test_把各服务的运行状态回报给后端(tmp_path: Path) -> None:
    running = {
        "generation": 2,
        "env_hash": "aaaa",
        "started_at": "2026-10-09T11:00:00Z",
        "fallback": False,
        "version": "1.7.8",
    }
    (tmp_path / "cube.running").write_text(json.dumps(running) + "\n")
    (tmp_path / "cubestore.running").write_text("{broken")
    code, reports = agent_once(tmp_path, (200, config()))
    assert code == 0
    assert len(reports) == 1
    assert reports[0]["node_id"] == "local"

    assert reports[0]["services"] == {"cube": {**running, "ready": False}}


def test_只认_Cube_自己的参数前缀(tmp_path: Path) -> None:

    for key in ("PATH", "NODE_OPTIONS", "LD_PRELOAD"):
        code, _ = agent_once(tmp_path, (200, config(**{key: "x"})))
        assert code != 0
        assert not (tmp_path / "cube.env").exists()


def test_只回报还在刷新的服务(tmp_path: Path) -> None:

    fresh = {"generation": 1, "env_hash": "aaaa", "fallback": False}
    stale = {"generation": 2, "env_hash": "cccc", "fallback": False}
    (tmp_path / "cubestore.running").write_text(json.dumps(fresh))
    (tmp_path / "cube.running").write_text(json.dumps(stale))
    old = time.time() - 60
    os.utime(tmp_path / "cube.running", (old, old))
    code, reports = agent_once(tmp_path, (200, config()))
    assert code == 0

    assert reports[0]["services"] == {"cubestore": fresh}


REMOTE = {
    "SHUZI_JOIN_TOKEN": TOKEN,
    "SHUZI_NODE_SERVICES": "cube=http://10.0.0.7:4000",
    "SHUZI_NODE_ADDRESS": "10.0.0.7",
    "CUBEJS_API_SECRET": "",
}
SECRETS = {
    "CUBEJS_API_SECRET": "s'ecret",
    "CUBEJS_DB_HOST": "10.0.0.5",
    "SHUZI_MODEL_API_URL": "http://10.0.0.1:8000/api/v1",
}
EXT_CONFIG = {
    "revision": 1,
    "services": {
        "cube": {
            "env": {},
            "env_hash": "aaaa",
            "generation": 0,
            "version": "1.7.8",
            "image": f"cubejs/cube:v1.7.8-jdk@{DIGEST}",
        }
    },
}


def _remote(platform, runtime: Path, **options) -> Platform:
    join = (200, {"node_id": "x", "cluster_id": "default", "role": "extension", "secrets": SECRETS})
    return platform((200, options.pop("answer", EXT_CONFIG)), join=join, **options)


def test_远程模式_机器号持久_加入换回的密钥写成只有容器能读的文件(platform, tmp_path: Path) -> None:
    fake = _remote(platform, tmp_path)
    assert fake.run(tmp_path, **REMOTE).returncode == 0
    node_id = (tmp_path / "node-id").read_text().strip()
    assert node_id.startswith("n-")
    joins = fake.posts("/nodes/join")
    assert joins[0]["node_id"] == node_id and joins[0]["address"] == "10.0.0.7"
    assert joins[0]["instances"] == [{"service": "cube", "url": "http://10.0.0.7:4000"}]
    secrets = tmp_path / "secrets.env"
    assert stat.S_IMODE(secrets.stat().st_mode) == 0o600
    assert sh_read(tmp_path, "CUBEJS_API_SECRET", "secrets.env") == "s'ecret"

    gets = [p for m, p, _, _ in fake.requests if m == "GET" and "runtime-config" in p]
    assert gets == [f"/internal/cube/runtime-config?node={node_id}"]
    assert (tmp_path / "cube.env").exists() and not (tmp_path / "cubestore.env").exists()

    headers = [h for m, p, h, _ in fake.requests if "/internal/" in p]
    assert all(h.get("X-Shuzi-Join-Token") == TOKEN for h in headers)
    assert not any("X-Cube-Model-Secret" in h for h in headers)

    again = _remote(platform, tmp_path)
    again.run(tmp_path, **REMOTE)
    assert again.posts("/nodes/join")[0]["node_id"] == node_id
    assert again.posts("/runtime-status")[0]["node_id"] == node_id


def test_令牌被拒时不写密钥(platform, tmp_path: Path) -> None:
    fake = _remote(platform, tmp_path)
    done = fake.run(tmp_path, **{**REMOTE, "SHUZI_JOIN_TOKEN": "sjt_revoked"})
    assert done.returncode != 0 and "401" in done.stderr
    assert not (tmp_path / "secrets.env").exists()
    assert fake.posts("/runtime-status") == []


def test_就绪防抖_两次成功才就绪_三次失败才不就绪_重启后重新数(platform, tmp_path: Path) -> None:
    running = {"generation": 0, "env_hash": "aaaa", "started_at": "2026-10-10T01:00:00Z"}
    (tmp_path / "cube.running").write_text(json.dumps(running))
    fake = platform((200, config()))

    def ready() -> bool:
        fake.run(tmp_path)
        return fake.posts("/runtime-status")[-1]["services"]["cube"]["ready"]

    assert [ready(), ready()] == [False, True]
    fake.ready = False
    assert [ready(), ready(), ready()] == [True, True, False]
    fake.ready = True
    assert [ready(), ready()] == [False, True]

    running["started_at"] = "2026-10-10T02:00:00Z"
    (tmp_path / "cube.running").write_text(json.dumps(running))
    assert ready() is False


def _fake_docker(tmp_path: Path) -> tuple[dict[str, str], Path]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log = tmp_path / "docker.log"
    script = bin_dir / "docker"
    script.write_text(f'#!/bin/sh\nprintf "%s\\n" "$*" >> {log}\n')
    script.chmod(0o755)
    env = {
        **REMOTE,
        "SHUZI_AGENT_DOCKER": "1",
        "SHUZI_NODE_COMPOSE": "/node/compose.yml",
        "PATH": f"{bin_dir}:{os.environ.get('PATH', '')}",
    }
    return env, log


def test_远程换镜像_只换摘要固定的镜像_用固定参数调_docker(platform, tmp_path: Path) -> None:
    runtime = tmp_path / "runtime"
    env, log = _fake_docker(tmp_path)
    fake = _remote(platform, runtime)
    assert fake.run(runtime, **env).returncode == 0
    images = (runtime / "images.env").read_text()
    assert f"CUBE_IMAGE=cubejs/cube:v1.7.8-jdk@{DIGEST}" in images
    assert "CUBE_VERSION=1.7.8" in images
    assert log.read_text().splitlines() == [
        f"compose -f /node/compose.yml --env-file {runtime}/images.env up -d --no-deps cube"
    ]

    _remote(platform, runtime).run(runtime, **env)
    assert len(log.read_text().splitlines()) == 1

    for image in ("cubejs/cube:latest", f"evil/cube:v1;rm -rf /@{DIGEST}x"):
        bad = json.loads(json.dumps(EXT_CONFIG))
        bad["services"]["cube"]["image"] = image
        fake = _remote(platform, runtime, answer=bad)
        assert fake.run(runtime, **env).returncode == 0
        cube = fake.posts("/runtime-status")[-1]["services"]["cube"]
        assert "拒绝切换" in cube["error"] and cube["ready"] is False
    assert len(log.read_text().splitlines()) == 1


def test_未知服务名直接拒绝启动(platform, tmp_path: Path) -> None:
    fake = _remote(platform, tmp_path)
    done = fake.run(tmp_path, **{**REMOTE, "SHUZI_NODE_SERVICES": "cube;id=http://x"})
    assert done.returncode != 0 and "未知服务" in done.stderr
    assert fake.requests == []


def test_本机模式不调_docker(platform, tmp_path: Path) -> None:
    env, log = _fake_docker(tmp_path)
    env.pop("SHUZI_JOIN_TOKEN")
    env["CUBEJS_API_SECRET"] = SECRET
    fake = platform((200, EXT_CONFIG))
    fake.run(tmp_path / "rt", **{**env, "SHUZI_NODE_SERVICES": "cube=http://h:4000"})
    assert not log.exists()


def test_有人按默认值重新_up_覆盖了换好的镜像_代理再换回来(platform, tmp_path: Path) -> None:
    runtime = tmp_path / "runtime"
    env, log = _fake_docker(tmp_path)
    _remote(platform, runtime).run(runtime, **env)
    assert len(log.read_text().splitlines()) == 1

    running = {"generation": 0, "env_hash": "aaaa", "version": "1.6.0", "started_at": "x"}
    (runtime / "cube.running").write_text(json.dumps(running))
    _remote(platform, runtime).run(runtime, **env)
    assert len(log.read_text().splitlines()) == 2


def test_本机代理配了代理密钥就只带它_不带内部密钥(platform, tmp_path: Path) -> None:

    fake = platform((200, config()))
    done = fake.run(tmp_path, SHUZI_AGENT_SECRET=AGENT_SECRET, CUBEJS_API_SECRET="")
    assert done.returncode == 0, done.stderr
    headers = [h for m, p, h, _ in fake.requests if "/internal/" in p]
    assert headers and all(h.get("X-Shuzi-Agent-Secret") == AGENT_SECRET for h in headers)
    assert not any("X-Cube-Model-Secret" in h for h in headers)


def test_心跳带上_Cube_启动时读到的_cube_js_摘要(platform, tmp_path: Path) -> None:
    running = {"generation": 0, "env_hash": "aaaa", "started_at": "x", "cube_js": "c" * 64}
    (tmp_path / "cube.running").write_text(json.dumps(running))
    fake = platform((200, config()))
    fake.run(tmp_path)
    assert fake.posts("/runtime-status")[0]["cube_js"] == "c" * 64


def test_拉镜像慢也不耽误心跳(platform, tmp_path: Path) -> None:

    runtime = tmp_path / "runtime"
    env, log = _fake_docker(tmp_path)
    slow = tmp_path / "bin" / "docker"
    slow.write_text(f'#!/bin/sh\nsleep 3\nprintf "%s\\n" "$*" >> {log}\n')
    fake = _remote(platform, runtime)
    started = time.time()
    assert fake.run(runtime, **env).returncode == 0
    assert fake.posted_at and fake.posted_at[-1] - started < 2.5

    assert len(log.read_text().splitlines()) == 1


def _sha(body: bytes) -> str:
    import hashlib

    return hashlib.sha256(body).hexdigest()


def _with_jdbc(*items: tuple[str, bytes]) -> dict:
    return {
        **config(),
        "jdbc": [{"driver": driver, "sha256": _sha(body)} for driver, body in items],
    }


def test_按清单拉驱动_文件名带摘要_回报盘上的驱动(platform, tmp_path: Path) -> None:
    hive, impala = b"hive-jar", b"impala-jar"
    fake = platform(
        (200, _with_jdbc(("hive-jdbc", hive), ("impala-jdbc", impala))),
        files={_sha(hive): hive, _sha(impala): impala},
    )
    assert fake.run(tmp_path).returncode == 0
    names = sorted(p.name for p in (tmp_path / "jars").glob("*.jar"))
    expected = sorted([f"hive-jdbc__{_sha(hive)}.jar", f"impala-jdbc__{_sha(impala)}.jar"])
    assert names == expected

    assert (tmp_path / "jars" / "jars.list").read_text().split() == expected
    assert (tmp_path / "jars" / expected[0]).read_bytes() in (hive, impala)

    assert stat.S_IMODE((tmp_path / "jars" / expected[0]).stat().st_mode) == 0o644
    beat = fake.posts("/runtime-status")[-1]
    assert beat["jars"] == expected and beat["jars_error"] == ""

    again = platform((200, _with_jdbc(("hive-jdbc", hive))), files={_sha(hive): hive})
    assert again.run(tmp_path).returncode == 0
    assert not [p for m, p, _, _ in again.requests if "/jdbc-drivers/" in p]


def test_校验和不符不落盘_保留旧驱动并回报原因(platform, tmp_path: Path) -> None:
    old = b"old-jar"
    jars = tmp_path / "jars"
    jars.mkdir()
    (jars / f"hive-jdbc__{_sha(old)}.jar").write_bytes(old)
    wanted = b"new-jar"
    fake = platform((200, _with_jdbc(("hive-jdbc", wanted))), files={_sha(wanted): b"tampered"})
    assert fake.run(tmp_path).returncode == 0
    beat = fake.posts("/runtime-status")[-1]
    assert "校验和" in beat["jars_error"] and "hive-jdbc" in beat["jars_error"]
    assert not (jars / f"hive-jdbc__{_sha(wanted)}.jar").exists()
    assert not [p for p in jars.iterdir() if not p.name.endswith((".jar", "jars.list"))]


def test_清单去掉的驱动删除_但正在用的留到重启后(platform, tmp_path: Path) -> None:

    used, unused = b"used-jar", b"unused-jar"
    jars = tmp_path / "jars"
    jars.mkdir()
    used_name, unused_name = f"hive-jdbc__{_sha(used)}.jar", f"impala-jdbc__{_sha(unused)}.jar"
    (jars / used_name).write_bytes(used)
    (jars / unused_name).write_bytes(unused)
    (jars / f"{used_name}.tmp").write_bytes(b"half")
    running = {"generation": 2, "env_hash": "aaaa", "jars": used_name}
    (tmp_path / "cube.running").write_text(json.dumps(running))
    fake = platform((200, _with_jdbc()))
    assert fake.run(tmp_path).returncode == 0
    assert sorted(p.name for p in jars.glob("*.jar")) == [used_name]
    assert fake.posts("/runtime-status")[-1]["jars"] == [used_name]
    assert (jars / "jars.list").read_text().split() == []


def test_旧平台不下发驱动清单时不回报驱动字段(platform, tmp_path: Path) -> None:

    fake = platform()
    assert fake.run(tmp_path).returncode == 0
    beat = fake.posts("/runtime-status")[-1]
    assert "jars" not in beat and "jars_error" not in beat


def test_替换驱动_重启后只加载新的_旧的随后删除(platform, tmp_path: Path) -> None:

    from tests.test_cube_runtime_start import SERVE, wait_for
    from tests.test_cube_runtime_start import run as start_service

    old, new = b"old-jar", b"new-jar"
    jars = tmp_path / "jars"
    jars.mkdir()
    old_name, new_name = f"hive-jdbc__{_sha(old)}.jar", f"hive-jdbc__{_sha(new)}.jar"
    (jars / old_name).write_bytes(old)
    running = {"generation": 0, "env_hash": "aaaa", "jars": old_name}
    (tmp_path / "cube.running").write_text(json.dumps(running))
    first = platform((200, _with_jdbc(("hive-jdbc", new))), files={_sha(new): new})
    assert first.run(tmp_path).returncode == 0
    assert sorted(p.name for p in jars.glob("*.jar")) == sorted([old_name, new_name])

    (tmp_path / "cube.running").unlink()
    proc = start_service(tmp_path, *SERVE)
    try:
        assert json.loads(wait_for(tmp_path / "cube.running"))["jars"] == new_name
        second = platform((200, _with_jdbc(("hive-jdbc", new))), files={_sha(new): new})
        assert second.run(tmp_path).returncode == 0
    finally:
        proc.kill()
    assert sorted(p.name for p in jars.glob("*.jar")) == [new_name]


def test_拉驱动慢也不耽误心跳(platform, tmp_path: Path) -> None:

    body = b"slow-jar"
    fake = platform((200, _with_jdbc(("hive-jdbc", body))), files={_sha(body): body}, jar_delay=3)
    started = time.time()
    assert fake.run(tmp_path).returncode == 0
    assert fake.status_at and fake.status_at[0] - started < 2.5

    assert (tmp_path / "jars" / f"hive-jdbc__{_sha(body)}.jar").read_bytes() == body
    assert fake.posts("/runtime-status")[-1]["jars"] == [f"hive-jdbc__{_sha(body)}.jar"]


@pytest.mark.parametrize("remove_all", [False, True])
def test_已落盘文件不能越过未提交清单_完成后同目标不重复同步中(platform, tmp_path, remove_all):
    body = b"existing-jar"
    name = f"hive-jdbc__{_sha(body)}.jar"
    jars = tmp_path / "jars"
    jars.mkdir()
    (jars / name).write_bytes(body)
    (jars / "jars.list").write_text(name + "\n" if remove_all else "")
    (tmp_path / "cube.running").write_text(json.dumps({"version": "1.7.8", "jars": name}))
    fake = platform((200, _with_jdbc() if remove_all else _with_jdbc(("hive-jdbc", body))))

    hook = tmp_path / "fs-boundary.mjs"
    hook.write_text(
        'export * from "node:fs/promises";\n'
        'import {rename as actualRename, access, writeFile} from "node:fs/promises";\n'
        f"const root = {json.dumps(str(tmp_path))};\n"
        "let commits = 0;\n"
        "export async function rename(source, target) {\n"
        '  if (target.endsWith("/jars/jars.list") && ++commits <= 2) {\n'
        '    await writeFile(`${root}/manifest-blocked-${commits}`, "blocked");\n'
        "    for (;;) {\n"
        "      try { await access(`${root}/manifest-release-${commits}`); break; } catch {}\n"
        "      await new Promise(resolve => setTimeout(resolve, 10));\n"
        "    }\n"
        "  }\n"
        "  return actualRename(source, target);\n"
        "}\n"
    )
    instrumented = tmp_path / "agent.mjs"
    instrumented.write_text(
        AGENT.read_text().replace('from "node:fs/promises";', f"from {json.dumps(hook.as_uri())};")
    )
    proc = subprocess.Popen(
        ["node", str(instrumented), "--once"],
        env={
            "PATH": os.environ.get("PATH", ""),
            "CUBEJS_API_SECRET": SECRET,
            "SHUZI_MODEL_API_URL": fake.base,
            "SHUZI_RUNTIME_DIR": str(tmp_path),
            "SHUZI_CUBE_READY_URL": f"{fake.base}/readyz",
        },
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        deadline = time.monotonic() + 30
        while not fake.posts("/runtime-status") or not (tmp_path / "manifest-blocked-1").exists():
            assert time.monotonic() < deadline, "未观测到阻塞 manifest 时的首心跳"
            time.sleep(0.01)
        first = fake.posts("/runtime-status")[0]
        assert first["jars"] == [name]
        assert first["jars_error"] == "JDBC_SYNC_IN_PROGRESS"
        (tmp_path / "manifest-release-1").touch()
        deadline = time.monotonic() + 30
        while (
            len(fake.posts("/runtime-status")) < 2 or not (tmp_path / "manifest-blocked-2").exists()
        ):
            assert time.monotonic() < deadline, "未观测到成功提交后的第二轮"
            time.sleep(0.01)
        assert fake.posts("/runtime-status")[1]["jars_error"] == ""
        assert (jars / "jars.list").read_text().split() == ([] if remove_all else [name])
        (tmp_path / "manifest-release-2").touch()
        _, error = proc.communicate(timeout=10)
        assert proc.returncode == 0, error
    finally:
        for number in (1, 2):
            (tmp_path / f"manifest-release-{number}").touch()
        if proc.poll() is None:
            proc.kill()
            proc.communicate(timeout=5)


@pytest.mark.parametrize("failure", ["download", "cleanup"])
def test_目标A成功后B提交但失败_切回A必须等新的清单确认(platform, tmp_path, failure):
    first, second = b"first-jar", b"second-jar"
    name_a, name_b = f"hive-jdbc__{_sha(first)}.jar", f"hive-jdbc__{_sha(second)}.jar"
    jars = tmp_path / "jars"
    jars.mkdir()
    (jars / name_a).write_bytes(first)
    (tmp_path / "cube.running").write_text(json.dumps({"version": "1.7.8", "jars": name_a}))
    fake = platform(
        (200, _with_jdbc(("hive-jdbc", first))),
        files={_sha(second): second} if failure == "cleanup" else {},
    )

    hook = tmp_path / "fs-boundary.mjs"
    hook.write_text(
        'export * from "node:fs/promises";\n'
        'import {rename as actualRename, rm as actualRm, access, readFile, writeFile} from "node:fs/promises";\n'
        f"const root = {json.dumps(str(tmp_path))};\n"
        f"const nameA = {json.dumps(name_a)}, nameB = {json.dumps(name_b)};\n"
        f"const cleanupFailure = {json.dumps(failure == 'cleanup')};\n"
        "let sawB = false, manifestIsB = false;\n"
        "export async function rename(source, target) {\n"
        '  if (target.endsWith("/jars/jars.list")) {\n'
        '    const content = await readFile(source, "utf8");\n'
        "    if (content.includes(nameB)) {\n"
        "      sawB = true;\n"
        '      if (cleanupFailure) await writeFile(`${root}/jars/unused.tmp`, "unused");\n'
        "    }\n"
        "    if (sawB && content.includes(nameA)) {\n"
        '      await writeFile(`${root}/returned-a-blocked`, "blocked");\n'
        "      for (;;) {\n"
        "        try { await access(`${root}/returned-a-release`); break; } catch {}\n"
        "        await new Promise(resolve => setTimeout(resolve, 10));\n"
        "      }\n"
        "    }\n"
        "    await actualRename(source, target);\n"
        "    manifestIsB = content.includes(nameB);\n"
        "    return;\n"
        "  }\n"
        "  return actualRename(source, target);\n"
        "}\n"
        "export async function rm(path, options) {\n"
        '  if (cleanupFailure && manifestIsB && path.endsWith("unused.tmp")) throw new Error("cleanup I/O failed");\n'
        "  return actualRm(path, options);\n"
        "}\n"
    )
    instrumented = tmp_path / "agent.mjs"
    instrumented.write_text(
        AGENT.read_text().replace('from "node:fs/promises";', f"from {json.dumps(hook.as_uri())};")
    )
    proc = subprocess.Popen(
        ["node", str(instrumented)],
        env={
            "PATH": os.environ.get("PATH", ""),
            "CUBEJS_API_SECRET": SECRET,
            "SHUZI_MODEL_API_URL": fake.base,
            "SHUZI_RUNTIME_DIR": str(tmp_path),
            "SHUZI_CUBE_READY_URL": f"{fake.base}/readyz",
            "SHUZI_AGENT_INTERVAL_MS": "100",
        },
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )

    def wait_until(predicate, message):
        deadline = time.monotonic() + 5
        while not predicate():
            assert time.monotonic() < deadline, message
            time.sleep(0.01)

    try:
        wait_until(
            lambda: any(beat.get("jars_error") == "" for beat in fake.posts("/runtime-status")),
            "A 首次未完成同步",
        )
        fake.answer = (200, _with_jdbc(("hive-jdbc", second)))
        wait_until(
            lambda: any(
                beat.get("jars_error") not in ("", "JDBC_SYNC_IN_PROGRESS")
                for beat in fake.posts("/runtime-status")
            ),
            "B 未回报真实失败",
        )
        assert (jars / "jars.list").read_text().split() == [name_b]
        fake.answer = (200, _with_jdbc(("hive-jdbc", first)))
        wait_until(
            lambda: (tmp_path / "returned-a-blocked").exists(), "切回 A 没有到达新的 manifest 提交"
        )
        count_before = len(fake.posts("/runtime-status"))
        wait_until(
            lambda: len(fake.posts("/runtime-status")) >= count_before + 2, "切回 A 未继续回报心跳"
        )
        assert fake.posts("/runtime-status")[-1]["jars_error"] == "JDBC_SYNC_IN_PROGRESS"
        (tmp_path / "returned-a-release").touch()
        wait_until(
            lambda: fake.posts("/runtime-status")[-1]["jars_error"] == "",
            "切回 A 提交后未恢复成功确认",
        )
        assert (jars / "jars.list").read_text().split() == [name_a]
    finally:
        (tmp_path / "returned-a-release").touch()
        proc.terminate()
        proc.communicate(timeout=5)
