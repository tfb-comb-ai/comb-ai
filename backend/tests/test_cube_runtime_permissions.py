from __future__ import annotations

import shutil
import stat
import subprocess
import tempfile
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = ROOT / "cube/runtime"
SUDO = shutil.which("sudo")
SETPRIV = shutil.which("setpriv")
NODE = shutil.which("node")


def _root(*command: str, **kwargs) -> subprocess.CompletedProcess[str]:
    return subprocess.run([SUDO, "-n", "--", *command], text=True, capture_output=True, **kwargs)


@pytest.fixture
def shared_runtime():
    if not SUDO or not SETPRIV or _root("true").returncode:
        pytest.skip("跨 UID 卷权限回归需要免密 sudo 与 setpriv")
    directory = Path(tempfile.mkdtemp(prefix="shuzi-runtime-permissions-"))
    directory.chmod(0o755)
    runtime = directory / "runtime"
    runtime.mkdir()
    assert _root("chown", "0:0", str(runtime)).returncode == 0
    for source in RUNTIME.glob("*"):
        if source.is_file():
            shutil.copyfile(source, directory / source.name)
    yield directory, runtime
    result = _root("python3", "-c", "import shutil,sys; shutil.rmtree(sys.argv[1])", str(directory))
    assert result.returncode == 0, result.stderr


def _cube(directory: Path, runtime: Path, *command: str):
    return _root(
        SETPRIV,
        "--reuid=1001",
        "--regid=1001",
        "--clear-groups",
        "env",
        f"SHUZI_RUNTIME_DIR={runtime}",
        *command,
        cwd=directory,
        timeout=10,
    )


def _initialize(directory: Path, runtime: Path):
    return _root(
        "env", f"SHUZI_RUNTIME_DIR={runtime}", "sh", str(directory / "init.sh"), timeout=10
    )


def _metadata(path: Path) -> tuple[int, int, int]:
    result = _root("stat", "-c", "%u %g %a", str(path))
    assert result.returncode == 0, result.stderr
    uid, gid, mode = result.stdout.split()
    return int(uid), int(gid), int(mode, 8)


def test_卷不可写时不启动服务而是明确失败(shared_runtime):
    directory, runtime = shared_runtime
    result = _cube(
        directory,
        runtime,
        "sh",
        str(directory / "start.sh"),
        "cube",
        "--",
        "sh",
        "-c",
        "printf service-started",
    )
    assert result.returncode != 0
    assert "service-started" not in result.stdout
    assert "runtime" in result.stderr and "1001" in result.stderr


def test_初始化既有卷后两个用户可交换状态_密钥仍只有Cube用户能读(shared_runtime):
    directory, runtime = shared_runtime
    assert (
        _root(
            "sh",
            "-c",
            'printf old > "$1/cube.env.tmp"; printf status > "$1/cubestore.running"; '
            'printf private > "$1/secrets.env"; chmod 600 "$1"/*',
            "sh",
            str(runtime),
        ).returncode
        == 0
    )
    result = _initialize(directory, runtime)
    assert result.returncode == 0, result.stderr
    info = runtime.stat()
    assert (info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)) == (0, 1001, 0o2770)
    secrets = runtime / "secrets.env"
    assert _metadata(secrets) == (1001, 1001, 0o600)
    other = _root(
        SETPRIV,
        "--reuid=1002",
        "--regid=1001",
        "--clear-groups",
        "cat",
        str(secrets),
    )
    assert other.returncode != 0 and "private" not in other.stdout
    result = _cube(
        directory,
        runtime,
        "sh",
        "-c",
        'printf config > "$1/cube.env.tmp"; mv "$1/cube.env.tmp" "$1/cube.env"; '
        'test "$(cat "$1/cubestore.running")" = status; '
        'test "$(cat "$1/secrets.env")" = private',
        "sh",
        str(runtime),
    )
    assert result.returncode == 0, result.stderr
    assert (
        _root("sh", "-c", 'printf fresh > "$1/cubestore.running"', "sh", str(runtime)).returncode
        == 0
    )
    assert _cube(directory, runtime, "cat", str(runtime / "cubestore.running")).stdout == "fresh"
    assert _metadata(runtime / "cube.env")[1] == 1001
    assert _initialize(directory, runtime).returncode == 0
    assert _metadata(secrets)[2] == 0o600


def test_初始化不递归放宽未知私密文件或跟随符号链接(shared_runtime):
    directory, runtime = shared_runtime
    private = directory / "outside-private"
    private.write_text("private")
    private.chmod(0o600)
    assert _root("ln", "-s", str(private), str(runtime / "cube.env")).returncode == 0
    result = _initialize(directory, runtime)
    assert result.returncode != 0
    assert "symbolic link" in result.stderr
    assert stat.S_IMODE(private.stat().st_mode) == 0o600
    assert _root("rm", str(runtime / "cube.env")).returncode == 0
    assert _root("touch", str(runtime / "private-unknown")).returncode == 0
    assert _root("chmod", "600", str(runtime / "private-unknown")).returncode == 0
    assert _initialize(directory, runtime).returncode == 0
    assert _metadata(runtime / "private-unknown") == (0, 1001, 0o600)


def test_远程代理铺文件时不把共享卷改回全员可写(shared_runtime):
    directory, runtime = shared_runtime
    seed = directory / "seed"
    seed.mkdir()
    source = directory / "source"
    source.mkdir()
    result = _root(
        "env",
        f"SHUZI_RUNTIME_DIR={runtime}",
        f"SHUZI_SEED_FROM={source}",
        f"SHUZI_SEED_TO={seed}",
        "SHUZI_SECRETS_UID=1001",
        "SHUZI_MODEL_API_URL=http://127.0.0.1:1",
        NODE,
        str(directory / "agent.mjs"),
        "--once",
        timeout=10,
    )
    assert result.returncode != 0
    info = runtime.stat()
    assert (info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)) == (0, 1001, 0o2770)


@pytest.mark.parametrize(
    "compose",
    [
        "docker-compose.yml",
        "docker-compose.prod.yml",
        "docker-compose.quickstart.yml",
        "cube/compose.yml",
        "backend/modules/cube_gateway/node/compose.yml",
    ],
)
def test_所有运行服务必须等共享卷初始化成功(compose: str):
    services = yaml.safe_load((ROOT / compose).read_text())["services"]
    runtime_services = [
        name
        for name, service in services.items()
        if name != "cube-runtime-init" and "cube-runtime:/runtime" in service.get("volumes", [])
    ]
    assert runtime_services
    for name in runtime_services:
        depends = services[name].get("depends_on", {})
        assert isinstance(depends, dict), name
        assert (
            depends.get("cube-runtime-init", {}).get("condition")
            == "service_completed_successfully"
        ), name
    initializer = services["cube-runtime-init"]
    assert initializer["user"] == "0:0"
    assert initializer["network_mode"] == "none"
    assert "cube-runtime:/runtime" in initializer["volumes"]


def test_日志目录交给Cube用户_它能在里面写日志_宿主机上的人都读得到(shared_runtime):

    directory, runtime = shared_runtime
    logs = directory / "logs"
    logs.mkdir()
    assert _root("chown", "0:0", str(logs)).returncode == 0
    assert (
        _root(
            "sh", "-c", 'mkdir "$1/cube"; printf old > "$1/cube/cube.log"', "sh", str(logs)
        ).returncode
        == 0
    )
    result = _root(
        "env",
        f"SHUZI_RUNTIME_DIR={runtime}",
        f"SHUZI_LOG_ROOT={logs}",
        "sh",
        str(directory / "init.sh"),
        timeout=10,
    )
    assert result.returncode == 0, result.stderr
    for svc in ("cube", "cube-refresh-worker"):
        assert _metadata(logs / svc) == (1001, 1001, 0o755)
    assert _metadata(logs / "cube/cube.log") == (1001, 1001, 0o644)
    result = _cube(
        directory,
        runtime,
        "env",
        f"SHUZI_LOG_FILE={logs}/cube-refresh-worker/cube-refresh-worker.log",
        "sh",
        str(directory / "start.sh"),
        "cube-refresh-worker",
        "--",
        "sh",
        "-c",
        "echo refreshed",
    )
    assert result.returncode == 0, result.stderr
    assert "refreshed" in result.stdout
    written = logs / "cube-refresh-worker/cube-refresh-worker.log"
    assert written.read_text() == "refreshed\n"
    assert _metadata(written)[2] == 0o644


def test_没挂日志目录时初始化不建任何日志目录(shared_runtime):
    directory, runtime = shared_runtime
    missing = directory / "no-logs"
    result = _root(
        "env",
        f"SHUZI_RUNTIME_DIR={runtime}",
        f"SHUZI_LOG_ROOT={missing}",
        "sh",
        str(directory / "init.sh"),
        timeout=10,
    )
    assert result.returncode == 0, result.stderr
    assert not missing.exists()
