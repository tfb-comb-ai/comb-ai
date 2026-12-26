













from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

VOLUMES = {
    "data": "SHUZI_DATA_VOLUME",
    "exports": "SHUZI_EXPORTS_VOLUME",
    "code": "SHUZI_CODE_VOLUME",
}
CHECK = Path(__file__).resolve().parent / "production_consistency_check.py"


def _exists(volume: str) -> bool:
    return (
        subprocess.run(
            ["docker", "volume", "inspect", volume], capture_output=True, check=False
        ).returncode
        == 0
    )


def _projects_using(volume: str) -> set[str]:

    listed = subprocess.run(
        [
            "docker",
            "ps",
            "--filter",
            f"volume={volume}",
            "--format",
            '{{.Label "com.docker.compose.project"}}',
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return {line.strip() for line in listed.splitlines() if line.strip()}


def volume_problems(config: dict, project: str) -> list[str]:
    problems = []
    for key, variable in VOLUMES.items():
        name = (config.get("volumes", {}).get(key) or {}).get("name") or f"{project}_{key}"
        others = sorted(_projects_using(name) - {project})
        if others:
            problems.append(
                f"卷 {name} 正被另一个 compose 项目 {'、'.join(others)} 的容器使用：卷名固定之后两边会写同一套数据"
                f"（两个 scheduler 同时写）。先停掉那个项目（docker compose --project-name {others[0]} down），"
                "或给这次部署设不同的 SHUZI_*_VOLUME"
            )
        legacy = f"{project}_{key}"
        if legacy != name and not _exists(name) and _exists(legacy):
            problems.append(
                f"卷 {name} 不存在，但有按项目名起的旧卷 {legacy}：照着部署会新建空卷、和生产数据库脱节。"
                f"沿用旧卷就在 production.env（或 cube/.env）设 {variable}={legacy}；"
                f"确认旧卷不要了再删掉它"
            )
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--project", required=True)
    parser.add_argument("compose", nargs=argparse.REMAINDER)
    args = parser.parse_args(argv)
    compose = ["docker", "compose", *[a for a in args.compose if a != "--"]]

    config = json.loads(
        subprocess.run(
            [*compose, "config", "--format", "json"], capture_output=True, check=True
        ).stdout
    )
    problems = volume_problems(config, args.project)
    if problems:
        print("部署失败：\n" + "\n".join(problems), file=sys.stderr)
        return 1

    check = subprocess.run(

        [
            *compose,
            "run",
            "--rm",
            "--no-deps",
            *os.environ.get("SHUZI_COMPOSE_RUN_PULL", "--pull never").split(),
            "-T",
            "scheduler",
            "python",
            "-",
        ],
        input=CHECK.read_bytes(),
        check=False,
    )
    if check.returncode:
        print(
            "部署失败：部署前核对没过——数据库和这台机器的卷对不上（原因见上），没有停止或改动任何服务",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
