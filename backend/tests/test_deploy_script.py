from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]

FAKE_DOCKER = r"""#!/usr/bin/env bash
case "$*" in "compose run --help"|"compose up --help")          # OLD_COMPOSE=1：老版 Compose，没有 --pull
  [ "${OLD_COMPOSE:-0}" = 1 ] || echo "      --pull string"; exit 0 ;; esac
echo "$*" >> "$LOG"
case "$*" in *" up -d --no-build"*) echo "env CUBE_AGENT_IMAGE=${CUBE_AGENT_IMAGE:-}" >> "$LOG" ;; esac
case "$*" in
  *" ps -a -q api"|*" ps --status running -q api")            # 首次安装：还没有 API 容器
    [ -z "${FAKE_TARGET:-}" ] || echo id-api; exit 0 ;;        # FAKE_TARGET：已有 API，平台登记了这个目标
  *" ps -aq "*|*" ps -q cube"|*" ps -q cube-refresh-worker") echo "id-${@: -1}" ;;
  "inspect --format {{range .Config.Env}}"*)                    # 在跑的 Cube 容器的环境变量
    [ -z "${FAKE_RUNNING_VERSION:-}" ] || echo "SHUZI_CUBE_VERSION=$FAKE_RUNNING_VERSION" ;;
  "exec id-"*" sha256sum /cube/conf/cube.js")
    name="${2#id-}"
    if [ "$name" = "$STALE_CUBE_JS" ]; then echo "0000  /cube/conf/cube.js"; else sha256sum "$CUBE_JS"; fi ;;
  *" config --format json")
    echo "{\"services\": {\"cube\": {\"image\": \"$CUBE_REF\"}, \"cube-refresh-worker\": {\"image\": \"$CUBE_REF\"}, \"cubestore\": {\"image\": \"$CUBESTORE_REF\"}}}" ;;
  "image inspect "*cubejs/*)                                     # Cube 镜像：只认 CUBE_LOCAL 里的地址
    case " $CUBE_LOCAL " in *" ${@: -1} "*) ;; *) exit 1 ;; esac ;;
  "pull -q "*cubejs/*)                                           # 只能拉到 CUBE_PULLABLE 里的地址
    case " $CUBE_PULLABLE " in *" ${@: -1} "*) ;; *) exit 1 ;; esac ;;
  *" exec -T api python - "*|*" exec -T api python -")           # 经 stdin 的脚本（不含 -c）
    script="$(cat)"
    case "$script:${FAKE_TARGET:-}" in *cube_deploy_target*:?*) echo "$FAKE_TARGET"; exit 0 ;; esac
    [ -n "$script" ] || exit 9                                   # 读到空脚本
    count="$(cat "$STATE" 2>/dev/null || echo 0)"
    echo $((count + 1)) > "$STATE"
    [ "$count" -ge 1 ] || exit 1 ;;                              # 第一次验收故意失败，逼出重试
  "inspect --format {{.State.Status}} {{.State.ExitCode}} "*) echo "exited 0" ;;
  "inspect --format {{.State.Running}} "*) echo true ;;
  "image inspect "*) echo "$IMAGE_REVISION" ;;
  "info --format"*) echo "${FAKE_DOCKER_ROOT:-}" ;;
  "image ls --format"*/shuzi-backend) printf '%s\n' "${IMAGE_LIST:-}" ;;
  "push -q "*) [ "${PUSH_FAILS:-0}" != 1 ] || exit 1 ;;
esac
exit 0
"""


CUBE_TAIL = "cubejs/cube:v1.8.18-jdk@sha256:" + "a" * 64
CUBESTORE_TAIL = "cubejs/cubestore:v1.8.18@sha256:" + "b" * 64
MIRROR_CUBE = "docker.1ms.run/" + CUBE_TAIL
MIRROR_CUBESTORE = "docker.1ms.run/" + CUBESTORE_TAIL


def _fake(directory: Path, name: str, body: str) -> None:
    path = directory / name
    path.write_text(body)
    path.chmod(0o755)


FAKE_PYTHON = r"""#!/usr/bin/env bash
echo "python3 $*" >> "$LOG"
case "$1" in
  scripts/cube_deploy_check.py) cat >/dev/null; echo 1.7.8 ;;
  scripts/deploy_guard.py) exit "${GUARD_CODE:-0}" ;;
  -c)                                                   # deploy.sh 的 cube_env：读 cube/.env 的一项
    # Cube 镜像来源的两段交给真的 Python 跑（规则在 scripts/cube_local_deployer.py，不在这里模拟）
    case "$2" in *pull_sources*|*'"services"'*) exec "$REAL_PYTHON" "$@" ;; esac
    case "$2" in *CUBE_VERSION*) echo "${FAKE_CUBE_VERSION:-}"; exit 0 ;; esac
    case "${@: -1}" in
      IMAGE_REGISTRY) echo "${FAKE_REGISTRY:-}" ;;
      SHUZI_LOG_DIR) echo "$FAKE_LOG_DIR" ;;
    esac ;;
esac
exit 0
"""


LOG_FILES = (
    "api/api.log",
    "scheduler/scheduler.log",
    "assistant/assistant.log",
    "web/access.log",
    "web/error.log",
    "cube/cube.log",
    "cube-refresh-worker/cube-refresh-worker.log",
    "cubestore/cubestore.log",
)


def _deploy(
    tmp_path: Path,
    *,
    production_env: bool = True,
    guard_code: int = 0,
    env_files=(),
    log_files=LOG_FILES,
    registry: str = "",
    image_revision: str = "abc1234",
    stale_cube_js: str = "",
    release_tag: str = "",
    push_fails: bool = False,
    cube_local: tuple[str, ...] = (MIRROR_CUBE, MIRROR_CUBESTORE),
    cube_pullable: tuple[str, ...] = (),
    git: bool = True,
    env: dict[str, str] | None = None,
    revision_file: str = "",
):
    repo, bin_dir = tmp_path / "repo", tmp_path / "bin"
    log_dir = tmp_path / "logs"
    for name in log_files:
        (log_dir / name).parent.mkdir(parents=True, exist_ok=True)
        (log_dir / name).write_text("")
    (repo / "scripts").mkdir(parents=True)
    (repo / "cube").mkdir()
    (repo / "cube/cube.js").write_text("module.exports = {};\n")
    bin_dir.mkdir()
    shutil.copy(ROOT / "scripts/deploy.sh", repo / "scripts/deploy.sh")
    shutil.copy(ROOT / "scripts/cube_local_deployer.py", repo / "scripts/cube_local_deployer.py")
    for name in ("cube_deploy_target.py", "cube_jdbc_deploy_check.py", "cube_deploy_check.py"):
        (repo / "scripts" / name).write_text(f"print('{name}')\n")
    if production_env:
        (repo / "production.env").write_text("")
    if revision_file:
        (repo / "REVISION").write_text(revision_file)
    for name in env_files:
        (repo / name).parent.mkdir(parents=True, exist_ok=True)
        (repo / name).write_text("")
    _fake(bin_dir, "docker", FAKE_DOCKER)
    _fake(bin_dir, "python3", FAKE_PYTHON)

    _fake(
        bin_dir,
        "git",
        "#!/usr/bin/env bash\necho abc1234\n" if git else "#!/usr/bin/env bash\nexit 128\n",
    )
    _fake(bin_dir, "sudo", "#!/usr/bin/env bash\nexit 1\n")
    _fake(bin_dir, "sleep", "#!/usr/bin/env bash\n")
    log = tmp_path / "docker.log"
    result = subprocess.run(
        ["bash", str(repo / "scripts/deploy.sh")],
        env={
            **os.environ,
            "PATH": f"{bin_dir}:{(env or {}).get('DISK_TOOLS', bin_dir)}:{os.environ['PATH']}",
            "LOG": str(log),
            "STATE": str(tmp_path / "attempts"),
            "TMPDIR": str(tmp_path),
            "GUARD_CODE": str(guard_code),
            "FAKE_LOG_DIR": str(log_dir),
            "FAKE_REGISTRY": registry,
            "IMAGE_REVISION": image_revision,
            "STALE_CUBE_JS": stale_cube_js,
            "RELEASE_TAG": release_tag,
            "REAL_PYTHON": sys.executable,
            "CUBE_REF": MIRROR_CUBE,
            "CUBESTORE_REF": MIRROR_CUBESTORE,
            "CUBE_LOCAL": " ".join(cube_local),
            "CUBE_PULLABLE": " ".join(cube_pullable),
            "PUSH_FAILS": "1" if push_fails else "0",
            "CUBE_JS": str(repo / "cube/cube.js"),
            "SHUZI_CONFIG_BACKUP": str(tmp_path / "config-backup"),
            **(env or {}),
        },
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=60,
    )
    return result, log.read_text().splitlines() if log.exists() else []


def test_first_deploy_retries_with_the_script_and_migrates_between_stop_and_start(
    tmp_path: Path,
) -> None:
    result, calls = _deploy(tmp_path)
    assert result.returncode == 0, result.stderr
    assert "部署完成" in result.stdout
    position = {
        step: next(i for i, call in enumerate(calls) if step in call)
        for step in (
            "scripts/deploy_guard.py",
            "stop api scheduler assistant",
            "alembic upgrade head",
            "assistant python -m shuzi_assistant.migrate",
            "up -d --no-build",
        )
    }
    assert (
        position["scripts/deploy_guard.py"]
        < position["stop api scheduler assistant"]
        < position["alembic upgrade head"]
        < position["assistant python -m shuzi_assistant.migrate"]
        < position["up -d --no-build"]
    )
    guard = calls[position["scripts/deploy_guard.py"]]
    assert (
        "--project shuzi -- --project-name shuzi --env-file cube/.env -f docker-compose.prod.yml"
        in guard
    )

    assert (tmp_path / "attempts").read_text().strip() == "4"


def test_a_failed_guard_stops_before_any_service_is_touched(tmp_path: Path) -> None:
    result, calls = _deploy(tmp_path, guard_code=1)
    assert result.returncode != 0
    assert "部署前核对没过" in result.stderr
    assert not any(" stop " in f" {call} " or " up " in f" {call} " for call in calls)


def test_without_production_env_the_existing_env_files_are_used(tmp_path: Path) -> None:
    files = ("backend/.env", "cube/.env", "cube/api.env", "cube/scheduler.env")
    result, calls = _deploy(tmp_path, production_env=False, env_files=files)
    assert result.returncode == 0, result.stderr
    assert not any("production_config.py" in call for call in calls)
    missing, _ = _deploy(tmp_path / "again", production_env=False, env_files=files[:3])
    assert missing.returncode != 0 and "cube/scheduler.env" in missing.stderr


def test_a_missing_log_file_fails_the_acceptance(tmp_path: Path) -> None:
    result, _ = _deploy(tmp_path, log_files=LOG_FILES[1:])
    assert result.returncode != 0
    assert "api/api.log 没生成" in result.stderr


def test_with_a_registry_images_are_pulled_by_commit_and_never_built(tmp_path: Path) -> None:
    result, calls = _deploy(tmp_path, registry="registry.example.com/bigdata")
    assert result.returncode == 0, result.stderr
    assert not any(" build " in f" {call} " for call in calls)
    for name in (
        "shuzi-backend",
        "shuzi-web",
        "shuzi-assistant",
        "shuzi-craft-exec",
    ):
        image = f"registry.example.com/bigdata/{name}:abc1234"
        pull = calls.index(f"pull {image}")
        retag = calls.index(f"tag {image} {name}:latest")
        assert pull < retag < next(i for i, c in enumerate(calls) if "stop api scheduler" in c)


def test_with_a_registry_the_platform_learns_this_commits_cube_agent_image(tmp_path: Path) -> None:

    result, calls = _deploy(tmp_path, registry="registry.example.com/bigdata")
    assert result.returncode == 0, result.stderr
    assert "env CUBE_AGENT_IMAGE=registry.example.com/bigdata/shuzi-cube-agent:abc1234" in calls

    built, calls = _deploy(tmp_path / "local")
    assert built.returncode == 0, built.stderr
    assert "env CUBE_AGENT_IMAGE=" in calls


def test_an_image_built_from_another_commit_stops_before_any_service_is_touched(
    tmp_path: Path,
) -> None:
    result, calls = _deploy(
        tmp_path, registry="registry.example.com/bigdata", image_revision="def5678"
    )
    assert result.returncode != 0
    assert "def5678" in result.stderr and "abc1234" in result.stderr
    assert not any(" stop " in f" {call} " or " up " in f" {call} " for call in calls)
    assert not any(call.startswith("tag ") for call in calls)


def test_a_container_still_on_the_old_cube_js_is_restarted_before_acceptance(
    tmp_path: Path,
) -> None:
    result, calls = _deploy(tmp_path, stale_cube_js="cube")
    assert result.returncode == 0, result.stderr
    compose = "compose --project-name shuzi --env-file cube/.env -f docker-compose.prod.yml"
    restart = calls.index(f"{compose} restart cube")
    started = next(i for i, c in enumerate(calls) if "up -d --no-build" in c)

    acceptance = next(i for i, c in enumerate(calls) if "exec -T api python - --since" in c)
    assert started < restart < acceptance
    assert f"{compose} restart cube-refresh-worker" not in calls


def test_containers_already_on_the_new_cube_js_are_not_restarted(tmp_path: Path) -> None:
    result, calls = _deploy(tmp_path)
    assert result.returncode == 0, result.stderr
    assert not any(
        call.endswith((" restart cube", " restart cube-refresh-worker")) for call in calls
    )
    assert any("exec id-cube sha256sum" in call for call in calls)


IMAGES = (
    "shuzi-backend",
    "shuzi-web",
    "shuzi-assistant",
    "shuzi-craft-exec",
    "shuzi-cube-agent",
)


def test_after_acceptance_the_images_are_marked_with_the_release_tag(tmp_path: Path) -> None:

    registry = "10.0.0.56:8045/shuzi"
    result, calls = _deploy(tmp_path, registry=registry, release_tag="production")
    assert result.returncode == 0, result.stderr
    accepted = max(i for i, c in enumerate(calls) if "exec -T api python" in c)
    for name in IMAGES:
        tagged = calls.index(f"tag {registry}/{name}:abc1234 {registry}/{name}:production")
        pushed = calls.index(f"push -q {registry}/{name}:production")
        assert accepted < tagged < pushed, "验收通过之后才移标签"
    assert "已把提交 abc1234 的镜像标为 production" in result.stdout


def test_without_a_release_tag_nothing_is_marked(tmp_path: Path) -> None:
    result, calls = _deploy(tmp_path, registry="registry.example.com/bigdata")
    assert result.returncode == 0, result.stderr
    assert not any(call.startswith("push") for call in calls)


def test_a_read_only_deploy_account_only_warns(tmp_path: Path) -> None:

    result, _ = _deploy(
        tmp_path, registry="registry.example.com/bigdata", release_tag="demo", push_fails=True
    )
    assert result.returncode == 0, result.stderr
    assert "没推上去" in result.stderr and "部署完成" in result.stdout


def test_a_malformed_release_tag_is_refused_without_failing(tmp_path: Path) -> None:
    result, calls = _deploy(
        tmp_path, registry="registry.example.com/bigdata", release_tag="Prod;rm"
    )
    assert result.returncode == 0, result.stderr
    assert "写法不对" in result.stderr
    assert not any(call.startswith("push") for call in calls)


REG = "registry.example.com/bigdata"


def _cube_pulls(calls: list[str]) -> list[str]:
    return [c.split()[-1] for c in calls if c.startswith("pull -q ") and "cubejs/" in c]


def test_cube_images_come_from_the_company_registry_first(tmp_path: Path) -> None:

    result, calls = _deploy(
        tmp_path,
        registry=REG,
        cube_local=(),
        cube_pullable=(f"{REG}/{CUBE_TAIL}", f"{REG}/{CUBESTORE_TAIL}"),
    )
    assert result.returncode == 0, result.stderr
    assert _cube_pulls(calls) == [
        f"{REG}/{CUBE_TAIL}",
        f"{REG}/{CUBE_TAIL}",
        f"{REG}/{CUBESTORE_TAIL}",
    ]
    assert not any(c.endswith(" pull cube cube-refresh-worker cubestore") for c in calls)
    assert f"cube：从 {REG.split('/')[0]} 拉到" in result.stdout


def test_cube_images_fall_back_in_order_and_stop_before_touching_services(tmp_path: Path) -> None:
    result, calls = _deploy(
        tmp_path,
        registry=REG,
        cube_local=(),
        cube_pullable=(
            f"docker.m.daocloud.io/{CUBE_TAIL}",
            f"docker.m.daocloud.io/{CUBESTORE_TAIL}",
        ),
    )
    assert result.returncode == 0, result.stderr
    assert _cube_pulls(calls)[:3] == [
        f"{REG}/{CUBE_TAIL}",
        f"docker.1ms.run/{CUBE_TAIL}",
        f"docker.m.daocloud.io/{CUBE_TAIL}",
    ]
    nowhere, calls = _deploy(tmp_path / "nowhere", registry=REG, cube_local=())
    assert nowhere.returncode != 0 and "都拉不到" in nowhere.stderr
    assert _cube_pulls(calls)[-1] == f"docker.io/{CUBE_TAIL}", "官方最后"
    assert not any(" stop " in f" {c} " for c in calls), "拉不到镜像时什么服务都没动"


def test_an_image_already_on_the_host_is_not_pulled_again(tmp_path: Path) -> None:
    result, calls = _deploy(tmp_path, registry=REG)
    assert result.returncode == 0, result.stderr
    assert _cube_pulls(calls) == []
    assert "cube：本机已有 docker.1ms.run/" in result.stdout


def test_without_a_registry_compose_pulls_cube_as_before(tmp_path: Path) -> None:
    result, calls = _deploy(tmp_path)
    assert result.returncode == 0, result.stderr
    assert any(c.endswith(" pull cube cube-refresh-worker cubestore") for c in calls)


def test_without_a_git_checkout_the_revision_comes_from_shuzi_revision(tmp_path: Path) -> None:

    result, _ = _deploy(tmp_path / "missing", git=False)
    assert result.returncode != 0 and "SHUZI_REVISION" in result.stderr
    result, _ = _deploy(tmp_path / "given", git=False, env={"SHUZI_REVISION": "abc1234"})
    assert result.returncode == 0, result.stderr
    assert "部署完成：abc1234" in result.stdout
    result, _ = _deploy(
        tmp_path / "other",
        git=False,
        registry="registry.example.com/bigdata",
        env={"SHUZI_REVISION": "def5678"},
    )
    assert result.returncode != 0 and "def5678" in result.stderr


def test_without_a_git_checkout_the_revision_comes_from_the_revision_file(tmp_path: Path) -> None:

    result, _ = _deploy(tmp_path / "file", git=False, revision_file="abc1234\n")
    assert result.returncode == 0, result.stderr
    assert "部署完成：abc1234" in result.stdout
    result, _ = _deploy(tmp_path / "stale", revision_file="def5678\n")
    assert result.returncode == 0, result.stderr
    assert "部署完成：abc1234" in result.stdout


def test_old_compose_without_pull_flag_still_deploys(tmp_path: Path) -> None:

    result, calls = _deploy(tmp_path / "old", env={"OLD_COMPOSE": "1"})
    assert result.returncode == 0, result.stderr
    assert not any("--pull never" in call for call in calls)
    assert any("assistant python -m shuzi_assistant.migrate" in call for call in calls)
    result, calls = _deploy(tmp_path / "new")
    assert result.returncode == 0, result.stderr
    assert any("run --rm --no-deps --pull never scheduler alembic" in call for call in calls)


def test_config_files_wiped_by_the_copy_come_back_from_the_backup(tmp_path: Path) -> None:

    backup = tmp_path / "backup"
    files = ("backend/.env", "cube/.env", "cube/api.env", "cube/scheduler.env")
    first, _ = _deploy(
        tmp_path / "first",
        production_env=False,
        env_files=files,
        env={"SHUZI_CONFIG_BACKUP": str(backup)},
    )
    assert first.returncode == 0, first.stderr
    assert all((backup / "current" / f).is_file() for f in files)
    assert oct((backup / "current" / "cube/.env").stat().st_mode & 0o777) == "0o600"

    second, _ = _deploy(
        tmp_path / "second", production_env=False, env={"SHUZI_CONFIG_BACKUP": str(backup)}
    )
    assert second.returncode == 0, second.stderr
    assert "从备份取回 cube/.env" in second.stdout
    assert all((tmp_path / "second/repo" / f).is_file() for f in files)


def _target(version: str) -> str:
    return " ".join(
        (
            f"cubejs/cube:v{version}-jdk@sha256:" + "c" * 64,
            f"cubejs/cubestore:v{version}@sha256:" + "d" * 64,
            version,
        )
    )


@pytest.mark.parametrize(
    ("target", "running", "configured", "extra", "expected"),
    [
        ("1.7.8", "1.8.31", "", {}, None),
        ("1.7.8", "1.8.31", "", {"CUBE_ALLOW_DOWNGRADE": "1"}, "Cube 换到目标版本 1.7.8"),
        ("1.7.8", "1.7.8", "", {}, "Cube 保持在跑的版本 1.7.8"),
        ("1.8.31", "1.7.8", "", {}, "Cube 换到目标版本 1.8.31"),
        ("1.7.8", "1.7.8", "1.7.8", {}, "与当前配置一致"),
        ("1.7.8", "", "", {}, "Cube 换到目标版本 1.7.8"),
    ],
)
def test_platform_target_lower_than_running_cube_stops_instead_of_downgrading(
    tmp_path: Path, target: str, running: str, configured: str, extra: dict, expected: str | None
) -> None:
    env = {
        "FAKE_TARGET": _target(target),
        "FAKE_RUNNING_VERSION": running,
        "FAKE_CUBE_VERSION": configured,
        **extra,
    }
    result, calls = _deploy(tmp_path, env=env)
    if expected is None:
        assert result.returncode != 0
        assert "不自动降级" in result.stderr
        assert not any("stop api" in call for call in calls)
    else:
        assert "不自动降级" not in result.stderr
        assert expected in result.stdout
        if "换到" not in expected:
            assert "Cube 换到" not in result.stdout


def _disk(tmp_path: Path, *, mount: str, size_gb: int, free_gb: int) -> dict[str, str]:

    tools, docker_root = tmp_path / "disk-tools", tmp_path / "docker-root"
    tools.mkdir(parents=True)
    docker_root.mkdir()
    used = size_gb - free_gb
    row = f"/dev/x {size_gb << 20} {used << 20} {free_gb << 20} {used * 100 // size_gb}% {mount}"
    _fake(tools, "df", f"#!/usr/bin/env bash\necho header\necho '{row}'\n")
    return {"FAKE_DOCKER_ROOT": str(docker_root), "DISK_TOOLS": str(tools)}


def test_docker_data_on_a_small_system_disk_only_warns(tmp_path: Path) -> None:

    small = _disk(tmp_path / "a", mount="/", size_gb=51, free_gb=40)
    result, _ = _deploy(tmp_path / "small", env=small)
    assert result.returncode == 0, result.stderr
    assert "move_docker_to_data_disk.sh" in result.stderr
    moved = _disk(tmp_path / "b", mount="/data", size_gb=200, free_gb=150)
    result, _ = _deploy(tmp_path / "moved", env=moved)
    assert result.returncode == 0, result.stderr
    assert "move_docker_to_data_disk.sh" not in result.stderr


def test_a_nearly_full_disk_stops_before_pulling_anything(tmp_path: Path) -> None:
    full = _disk(tmp_path / "disk", mount="/", size_gb=51, free_gb=4)
    registry = "registry.example.com/bigdata"
    result, calls = _deploy(tmp_path / "run", registry=registry, env=full)
    assert result.returncode != 0
    assert "只剩 4G" in result.stderr
    assert not any(c.startswith("pull ") or " stop " in f" {c} " for c in calls)
    again, _ = _deploy(
        tmp_path / "again", registry=registry, env={**full, "SHUZI_MIN_FREE_GB": "3"}
    )
    assert again.returncode == 0, again.stderr


def test_old_platform_images_are_removed_only_when_the_disk_fills_up(tmp_path: Path) -> None:
    registry = "registry.example.com/bigdata"
    current = "a" * 12
    tags = [current, *(f"{n:012x}" for n in range(1, 8)), "production"]
    listing = "\n".join(
        f"2026-01-{day:02d} 00:00:00 +0800 CST|{registry}/shuzi-backend:{tag}"
        for day, tag in enumerate(tags, start=1)
    )
    env = {"IMAGE_LIST": listing, "IMAGE_TAG": current}
    busy = _disk(tmp_path / "a", mount="/data", size_gb=200, free_gb=60)
    result, calls = _deploy(tmp_path / "busy", registry=registry, env={**env, **busy})
    assert result.returncode == 0, result.stderr
    removed = [c.rsplit(":", 1)[1] for c in calls if c.startswith("image rm ")]
    assert sorted(removed) == [f"{1:012x}", f"{2:012x}"]
    accepted = max(i for i, c in enumerate(calls) if "exec -T" in c)
    assert accepted < next(i for i, c in enumerate(calls) if c.startswith("image rm "))
    roomy = _disk(tmp_path / "b", mount="/data", size_gb=200, free_gb=150)
    result, calls = _deploy(tmp_path / "roomy", registry=registry, env={**env, **roomy})
    assert result.returncode == 0, result.stderr
    assert not any(c.startswith("image rm ") for c in calls)
