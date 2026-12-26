








from __future__ import annotations

from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]


def load(path: str) -> dict:
    return yaml.safe_load((ROOT / path).read_text(encoding="utf-8"))


def test_the_assistant_image_is_built_with_the_others():


    push = (ROOT / "scripts/push_images.sh").read_text(encoding="utf-8")
    assert " build shuzi-assistant assistant " in push
    deploy = (ROOT / "scripts/deploy.sh").read_text(encoding="utf-8")
    assert (
        "for name in shuzi-backend shuzi-web shuzi-assistant shuzi-craft-exec; do"
        in deploy
    )
    assert (
        load("docker-compose.prod.yml")["services"]["assistant"]["image"]
        == "shuzi-assistant:latest"
    )


def test_prod_compose_starts_the_assistant_by_default_without_data_access():
    compose = load("docker-compose.prod.yml")
    service = compose["services"]["assistant"]

    assert "profiles" not in service


    assert service.get("volumes", []) == [
        "${SHUZI_LOG_DIR:-/data/logs/shuzi}/assistant:/var/log/shuzi",
        "craft-exec-socket:/run/craft-exec",
    ]
    env = service["environment"]
    assert env["ASSISTANT_PLATFORM_URL"] == "http://api:8000"
    assert "?" in env["ASSISTANT_DATABASE_URL"], (
        "库地址必须显式提供，不留带口令的默认值"
    )
    assert "shuzi:shuzi" not in env["ASSISTANT_DATABASE_URL"]
    web_depends = compose["services"]["web"].get("depends_on") or []
    assert "assistant" not in web_depends, "助手起不来时 web 照常服务，只是助手路径 502"


def test_nginx_does_not_fail_to_start_when_the_assistant_is_absent():

    text = (ROOT / "frontend/nginx.conf").read_text(encoding="utf-8")
    block = text[text.index("location /api/v1/assistant/") :]
    block = block[: block.index("}")]
    assert "resolver" in block and "set $assistant_backend" in block
    assert "proxy_buffering off" in block


def test_make_has_eval_targets_and_types_cover_evals():
    makefile = (ROOT / "Makefile").read_text(encoding="utf-8")
    assert "\neval:" in makefile and "\neval-live:" in makefile
    assert "mypy shuzi_assistant evals" in makefile


def test_craft_exec_has_no_network_no_secrets_and_ships_with_every_release():



    service = load("docker-compose.prod.yml")["services"]["craft-exec"]
    assert service["network_mode"] == "none" and "profiles" not in service
    assert service["read_only"] is True and service["cap_drop"] == ["ALL"]
    assert "env_file" not in service and "environment" not in service
    assert service["volumes"] == ["craft-exec-socket:/run/craft-exec"]
    assert service["image"] == "shuzi-craft-exec:latest"
    env = load("docker-compose.prod.yml")["services"]["assistant"]["environment"]
    assert env["ASSISTANT_CRAFT_EXEC_SOCKET"] == "/run/craft-exec/exec.sock"
    dockerfile = (ROOT / "docker/craft-exec/Dockerfile").read_text(encoding="utf-8")
    assert "USER craft" in dockerfile and "sync_craft_cli.py" in dockerfile
    push = (ROOT / "scripts/push_images.sh").read_text(encoding="utf-8")
    assert "build shuzi-craft-exec . --file docker/craft-exec/Dockerfile" in push
    deploy = (ROOT / "scripts/deploy.sh").read_text(encoding="utf-8")
    assert 'os.environ["ASSISTANT_CRAFT_EXEC_SOCKET"]' in deploy
    assert "build api web assistant craft-exec" in deploy
    assert "web assistant craft-exec cube" in deploy
    assert "office-exec" not in load("docker-compose.prod.yml")["services"]
    release = ROOT / "scripts/release_on_host.sh"
    if release.exists():
        assert "shuzi-assistant shuzi-craft-exec shuzi-cube-agent" in release.read_text(
            encoding="utf-8"
        )
    ignore = (ROOT / "docker/craft-exec/Dockerfile.dockerignore").read_text(
        encoding="utf-8"
    )
    assert ignore.splitlines()[1] == "*"


