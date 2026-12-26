from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

FAKE_DOCKER = r"""#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
with open(os.environ["CALLS"], "a") as log:
    log.write(" ".join(args) + "\n")
if args[0] == "ps":
    volume = next(a.split("=", 1)[1] for a in args if a.startswith("volume="))
    for pair in filter(None, os.environ.get("RUNNING", "").split(",")):
        project, used = pair.split(":")
        if used == volume:
            print(project)
    sys.exit(0)
if args[:2] == ["volume", "inspect"]:
    sys.exit(0 if args[2] in os.environ["EXISTING"].split(",") else 1)
if args[0] == "compose" and args[-3:] == ["config", "--format", "json"]:
    print(json.dumps({"volumes": {k: {"name": f"shuzi_{k}"} for k in ("data", "exports", "code")}}))
    sys.exit(0)
if args[0] == "compose" and "run" in args:
    script = sys.stdin.read()
    with open(os.environ["CALLS"], "a") as log:
        log.write("stdin:" + ("consistency" if "main_commits" in script else "?") + "\n")
    sys.exit(int(os.environ.get("CHECK_CODE", "0")))
sys.exit(0)
"""


def _guard(tmp_path: Path, existing: list[str], check_code: int = 0, running: str = ""):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    docker = bin_dir / "docker"
    docker.write_text(FAKE_DOCKER.replace("#!/usr/bin/env python3", f"#!{sys.executable}"))
    docker.chmod(0o755)
    calls = tmp_path / "calls"
    result = subprocess.run(
        [
            sys.executable,
            str(ROOT / "scripts/deploy_guard.py"),
            "--project",
            "shuzi-new",
            "--",
            "--project-name",
            "shuzi-new",
            "--env-file",
            "cube/.env",
            "-f",
            "docker-compose.prod.yml",
        ],
        env={
            **os.environ,
            "PATH": f"{bin_dir}:{os.environ['PATH']}",
            "CALLS": str(calls),
            "EXISTING": ",".join(existing),
            "CHECK_CODE": str(check_code),
            "RUNNING": running,
        },
        capture_output=True,
        text=True,
        timeout=60,
        cwd=ROOT,
    )
    return result, calls.read_text().splitlines() if calls.exists() else []


def test_pinned_volume_missing_but_old_project_volume_present_stops_before_anything_runs(
    tmp_path,
):
    result, calls = _guard(tmp_path, existing=["shuzi-new_data", "shuzi_code", "shuzi_exports"])
    assert result.returncode != 0
    assert "shuzi_data" in result.stderr and "shuzi-new_data" in result.stderr
    assert "SHUZI_DATA_VOLUME" in result.stderr
    assert not any(" run " in f" {call} " for call in calls), (
        "对不上就不起任何容器（也就不会建出空卷）"
    )


def test_existing_pinned_volumes_run_the_consistency_check_with_this_release_image(tmp_path):
    result, calls = _guard(tmp_path, existing=["shuzi_data", "shuzi_code", "shuzi_exports"])
    assert result.returncode == 0, result.stderr
    run = next(call for call in calls if " run " in f" {call} ")
    assert "--project-name shuzi-new" in run
    assert "run --rm --no-deps --pull never -T scheduler python -" in run
    assert "stdin:consistency" in calls


def test_first_install_without_any_volume_still_checks(tmp_path):
    result, calls = _guard(tmp_path, existing=[])
    assert result.returncode == 0, result.stderr
    assert "stdin:consistency" in calls


def test_a_failed_consistency_check_stops_the_deployment(tmp_path):
    result, _ = _guard(
        tmp_path, existing=["shuzi_data", "shuzi_code", "shuzi_exports"], check_code=1
    )
    assert result.returncode != 0
    assert "部署前核对没过" in result.stderr


def test_compose_config_is_read_with_the_same_arguments(tmp_path):
    _, calls = _guard(tmp_path, existing=[])
    config = next(call for call in calls if call.endswith("config --format json"))
    assert json.dumps(config.split()[:7]) == json.dumps(
        [
            "compose",
            "--project-name",
            "shuzi-new",
            "--env-file",
            "cube/.env",
            "-f",
            "docker-compose.prod.yml",
        ]
    )


def test_a_pinned_volume_used_by_another_running_project_stops_the_deployment(tmp_path):

    result, calls = _guard(
        tmp_path,
        existing=["shuzi_data", "shuzi_code", "shuzi_exports"],
        running="shuzi:shuzi_data,shuzi-new:shuzi_code",
    )
    assert result.returncode != 0
    assert "shuzi_data" in result.stderr and "shuzi" in result.stderr
    assert not any(" run " in f" {call} " for call in calls)


def test_volumes_used_only_by_this_project_are_fine(tmp_path):
    result, _ = _guard(
        tmp_path,
        existing=["shuzi_data", "shuzi_code", "shuzi_exports"],
        running="shuzi-new:shuzi_data,shuzi-new:shuzi_code",
    )
    assert result.returncode == 0, result.stderr
