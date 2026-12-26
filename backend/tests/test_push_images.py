from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from modules.cube_gateway import versions

ROOT = Path(__file__).resolve().parents[2]
SHA = "0123456789abcdef0123456789abcdef01234567"
REGISTRY = "harbor.example/shuzi"
IMAGES = (
    "shuzi-backend",
    "shuzi-assistant",
    "shuzi-web",
    "shuzi-craft-exec",
    "shuzi-cube-agent",
)


def _write(path: Path, body: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(body)
    path.chmod(0o755)


def _push(
    tmp_path: Path,
    *,
    git_tags: str = "",
    args: tuple[str, ...] = ("--skip-cube",),
    cube_env: str = "",
    copyable: str = "docker.1ms.run",
    env: dict[str, str] | None = None,
) -> tuple[subprocess.CompletedProcess[str], list[str]]:
    repo, bin_dir, calls = tmp_path / "repo", tmp_path / "bin", tmp_path / "calls"
    (repo / "scripts").mkdir(parents=True)
    shutil.copy(ROOT / "scripts/push_images.sh", repo / "scripts/push_images.sh")
    shutil.copy(ROOT / "docker-compose.prod.yml", repo / "docker-compose.prod.yml")
    if cube_env:
        (repo / "cube").mkdir()
        (repo / "cube/.env").write_text(cube_env)

    _write(
        bin_dir / "crane",
        "#!/usr/bin/env bash\n"
        'echo "crane $*" >> "$CALLS"\n'
        'case "$1" in\n'
        '  digest) grep -qxF "${@: -1}" "$COPIED" 2>/dev/null ;;\n'
        '  copy) host="${2%%/*}"; case " $COPYABLE " in *" $host "*) ;; *) exit 1 ;; esac\n'
        '        echo "$3@${2#*@}" >> "$COPIED" ;;\n'
        "esac\n",
    )
    _write(
        bin_dir / "git",
        "#!/usr/bin/env bash\n"
        'case "$1 $2" in\n'
        f'  "rev-parse HEAD") echo {SHA} ;;\n'
        '  "branch -r") echo origin/main ;;\n'
        '  "tag --points-at") printf "%b" "$GIT_TAGS" ;;\n'
        '  "cat-file -e") exit 0 ;;\n'
        '  "diff --quiet") for p in "${@:5}"; do case " ${CHANGED:-} " in *" $p "*) exit 1 ;; esac; done ;;\n'
        "esac\n",
    )
    _write(
        bin_dir / "docker",
        '#!/usr/bin/env bash\necho "docker $*" >> "$CALLS"\n'
        'case "$1 $2" in "image inspect") [ -n "${LAST_BUILT:-}" ] || exit 1; echo "$LAST_BUILT" ;; esac\n',
    )
    result = subprocess.run(
        ["bash", str(repo / "scripts/push_images.sh"), "--registry", REGISTRY, *args],
        env={
            **{k: v for k, v in os.environ.items() if k != "IMAGE_REGISTRY"},
            "PATH": f"{bin_dir}:{os.environ['PATH']}",
            "CALLS": str(calls),
            "GIT_TAGS": git_tags,
            "COPYABLE": copyable,
            "COPIED": str(tmp_path / "copied"),
            **(env or {}),
        },
        capture_output=True,
        text=True,
        timeout=60,
    )
    return result, calls.read_text().splitlines() if calls.exists() else []


def test_every_image_gets_its_commit_latest_and_the_version_tag(tmp_path: Path) -> None:
    result, calls = _push(tmp_path, git_tags="v1.2.0\\nnightly\\n")
    assert result.returncode == 0, result.stderr
    for name in IMAGES:
        commit = f"{REGISTRY}/{name}:0123456789ab"
        assert f"docker push {commit}" in calls
        for extra in ("latest", "v1.2.0"):
            pointer = f"{REGISTRY}/{name}:{extra}"
            assert calls.index(f"docker tag {commit} {pointer}") < calls.index(
                f"docker push -q {pointer}"
            )

        assert not any(call.endswith(f"{name}:nightly") for call in calls)
    assert "同时标为 latest v1.2.0" in result.stdout


def test_the_backend_image_carries_its_version(tmp_path: Path) -> None:
    result, calls = _push(tmp_path, git_tags="v1.2.0\\n")
    assert result.returncode == 0, result.stderr
    backend = next(c for c in calls if c.startswith("docker build") and c.endswith(" backend"))
    assert f"SHUZI_REVISION={SHA}" in backend and "SHUZI_VERSION=v1.2.0" in backend
    assert "SHUZI_BUILT_AT=20" in backend


def test_without_a_version_tag_only_latest_moves(tmp_path: Path) -> None:
    result, calls = _push(tmp_path, git_tags="")
    assert result.returncode == 0, result.stderr
    pointers = {call.rsplit(":", 1)[-1] for call in calls if call.startswith("docker push -q")}
    assert pointers == {"latest"}
    backend = next(c for c in calls if c.startswith("docker build") and c.endswith(" backend"))
    assert "SHUZI_VERSION= " in backend


IN_USE = "cubejs/cube:v1.8.18-jdk@sha256:" + "c" * 64
IN_USE_STORE = "cubejs/cubestore:v1.8.18@sha256:" + "d" * 64


def _copies(calls: list[str]) -> list[tuple[str, str]]:
    return [tuple(c.split()[2:4]) for c in calls if c.startswith("crane copy")]


def test_cube_images_in_use_on_this_machine_are_copied_too(tmp_path: Path) -> None:

    env = f'CUBE_IMAGE="docker.1ms.run/{IN_USE}"\nCUBESTORE_IMAGE="docker.1ms.run/{IN_USE_STORE}"\n'
    result, calls = _push(tmp_path, args=(), cube_env=env)
    assert result.returncode == 0, result.stderr
    targets = {dst for _, dst in _copies(calls)}
    assert f"{REGISTRY}/cubejs/cube:v1.8.18-jdk" in targets
    assert f"{REGISTRY}/cubejs/cubestore:v1.8.18" in targets

    assert any(
        dst.startswith(f"{REGISTRY}/cubejs/cube:v{versions.DEFAULT_VERSION}") for dst in targets
    )


def test_a_named_cube_version_is_copied_by_tag(tmp_path: Path) -> None:
    result, calls = _push(tmp_path, args=("--skip-cube", "--cube-version", "1.8.18"))
    assert result.returncode == 0, result.stderr
    assert _copies(calls) == [
        ("docker.1ms.run/cubejs/cube:v1.8.18-jdk", f"{REGISTRY}/cubejs/cube:v1.8.18-jdk"),
        ("docker.1ms.run/cubejs/cubestore:v1.8.18", f"{REGISTRY}/cubejs/cubestore:v1.8.18"),
    ]


def test_copying_falls_back_through_the_mirrors_like_pulling_does(tmp_path: Path) -> None:
    result, calls = _push(
        tmp_path, args=("--skip-cube", "--cube-version", "1.8.18"), copyable="docker.m.daocloud.io"
    )
    assert result.returncode == 0, result.stderr
    sources = [src.split("/")[0] for src, _ in _copies(calls)][:2]
    assert sources == ["docker.1ms.run", "docker.m.daocloud.io"]


def test_copy_sources_match_the_pull_order(monkeypatch: pytest.MonkeyPatch) -> None:

    import importlib.util
    import re

    spec = importlib.util.spec_from_file_location(
        "cube_local_deployer", ROOT / "scripts/cube_local_deployer.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)

    monkeypatch.setitem(sys.modules, spec.name, module)
    spec.loader.exec_module(module)
    script = (ROOT / "scripts/push_images.sh").read_text()
    listed = re.search(r'cube_sources="\$\{CUBE_SOURCE_REGISTRY:-([^}]+)\}"', script)
    assert listed is not None
    assert listed.group(1).split() == [*module.DEFAULT_MIRRORS, "docker.io"]


def _builds(calls: list[str]) -> str:
    return " ".join(c for c in calls if c.startswith("docker build")) + " "


def test_base_images_default_to_the_mirror_and_follow_base_image_registry(tmp_path: Path) -> None:

    images = (
        "python:3.12-slim",
        "node:22-alpine",
        "nginx:1.30-alpine",
        "node:22.12.0-alpine3.21",
    )
    _, calls = _push(tmp_path / "default")
    assert "PYTHON_IMAGE=docker.1ms.run/library/python:3.12-slim " in _builds(calls)
    _, calls = _push(
        tmp_path / "harbor",
        args=("--skip-cube",),
        env={"BASE_IMAGE_REGISTRY": "harbor.example.com/public"},
    )
    builds = _builds(calls)
    assert "docker.1ms.run" not in builds
    for image in images:
        assert f"=harbor.example.com/public/{image} " in builds


def test_registry_is_required(tmp_path: Path) -> None:

    result = subprocess.run(
        ["bash", str(ROOT / "scripts/push_images.sh")],
        env={k: v for k, v in os.environ.items() if k != "IMAGE_REGISTRY"},
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 2
    assert "IMAGE_REGISTRY" in result.stderr


def test_the_pushed_revision_is_written_for_deploy_hosts_without_git(tmp_path: Path) -> None:
    result, _ = _push(tmp_path)
    assert result.returncode == 0, result.stderr
    assert (tmp_path / "repo/REVISION").read_text().strip() == SHA


def test_images_whose_build_directory_did_not_change_are_not_rebuilt(tmp_path: Path) -> None:

    last = "f" * 40
    result, calls = _push(tmp_path, env={"LAST_BUILT": last, "CHANGED": "backend"})
    assert result.returncode == 0, result.stderr
    builds = [c for c in calls if c.startswith("docker build")]
    full = [c for c in builds if not c.endswith(" -")]
    relabel = [c for c in builds if c.endswith(" -")]
    assert len(full) == 1 and full[0].endswith(" backend"), builds
    assert len(relabel) == 4
    assert "沿用那个镜像只换提交号" in result.stdout
    for name in IMAGES:
        assert f"docker push {REGISTRY}/{name}:0123456789ab" in calls


def test_first_build_or_full_build_rebuilds_everything(tmp_path: Path) -> None:
    result, calls = _push(tmp_path / "first")
    assert result.returncode == 0, result.stderr
    assert not [c for c in calls if c.startswith("docker build") and c.endswith(" -")]
    result, calls = _push(tmp_path / "full", env={"LAST_BUILT": "f" * 40, "SHUZI_FULL_BUILD": "1"})
    assert result.returncode == 0, result.stderr
    assert not [c for c in calls if c.startswith("docker build") and c.endswith(" -")]


def test_a_commit_between_releases_takes_the_version_the_release_flow_computed(
    tmp_path: Path,
) -> None:

    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    result, calls = _push(tmp_path / "a", git_tags="", env={"SHUZI_VERSION": "v1.2.22+15"})
    assert result.returncode == 0, result.stderr
    backend = next(c for c in calls if c.startswith("docker build") and c.endswith(" backend"))
    assert "SHUZI_VERSION=v1.2.22+15" in backend
    pointers = {call.rsplit(":", 1)[-1] for call in calls if call.startswith("docker push -q")}
    assert pointers == {"latest"}
    result, calls = _push(
        tmp_path / "b", git_tags="v1.2.23\\n", env={"SHUZI_VERSION": "v1.2.22+15"}
    )
    backend = next(c for c in calls if c.startswith("docker build") and c.endswith(" backend"))
    assert "SHUZI_VERSION=v1.2.23" in backend
