from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

import pytest
import tomllib
import yaml

ROOT = Path(__file__).resolve().parents[2]


def test_compose_uses_the_local_names_deploy_retags_to_and_no_github_registry() -> None:

    services = yaml.safe_load((ROOT / "docker-compose.prod.yml").read_text())["services"]
    images = {
        name: services[name]["image"]
        for name in (
            "api",
            "scheduler",
            "web",
            "assistant",
            "craft-exec",
            "log-rotate",
        )
    }
    assert images == {
        "api": "shuzi-backend:latest",
        "scheduler": "shuzi-backend:latest",
        "web": "shuzi-web:latest",
        "assistant": "shuzi-assistant:latest",
        "craft-exec": "shuzi-craft-exec:latest",
        "log-rotate": "shuzi-backend:latest",
    }
    deploy = (ROOT / "scripts/deploy.sh").read_text()
    assert 'docker tag "$image" "$name:latest"' in deploy
    pushed = set(
        re.findall(
            r"^(?:watch=\"[^\"]*\" )?build (shuzi-[a-z-]+) ",
            (ROOT / "scripts/push_images.sh").read_text(),
            re.M,
        )
    )
    assert pushed == {
        "shuzi-backend",
        "shuzi-web",
        "shuzi-assistant",
        "shuzi-craft-exec",
        "shuzi-cube-agent",
    }
    for path in (
        ROOT / "docker-compose.prod.yml",
        ROOT / "scripts/deploy.sh",
        ROOT / "scripts/push_images.sh",
    ):
        assert "ghcr" not in path.read_text().lower(), path


def test_cube_agent_build_context_only_ships_the_files_the_image_needs() -> None:

    dockerfile = (ROOT / "docker/cube-agent/Dockerfile").read_text()
    copied = re.search(r"^COPY (.+) /shuzi/files/$", dockerfile, re.M)
    assert copied is not None
    ignore = (ROOT / "docker/cube-agent/Dockerfile.dockerignore").read_text().splitlines()
    rules = [line for line in ignore if line and not line.startswith("#")]
    assert rules[0] == "*"
    assert {rule.removeprefix("!") for rule in rules[1:]} == set(copied.group(1).split())


def test_server_build_sources_preserve_official_ci_defaults_and_match_shared_backend() -> None:
    services = yaml.safe_load((ROOT / "docker-compose.prod.yml").read_text())["services"]
    assert services["api"]["image"] == services["scheduler"]["image"]
    assert services["api"]["build"] == services["scheduler"]["build"]
    assert services["api"]["build"]["args"] == {
        "PYTHON_IMAGE": "${PYTHON_IMAGE:-docker.1ms.run/library/python:3.12-slim}",
        "PIP_INDEX_URL": "${PIP_INDEX_URL:-https://pypi.tuna.tsinghua.edu.cn/simple}",
        "APT_MIRROR": "${APT_MIRROR:-https://mirrors.tuna.tsinghua.edu.cn}",
    }
    assert services["web"]["build"]["args"] == {
        "NODE_IMAGE": "${NODE_IMAGE:-docker.1ms.run/library/node:22-alpine}",
        "NGINX_IMAGE": "${NGINX_IMAGE:-docker.1ms.run/library/nginx:1.30-alpine}",
        "APK_MIRROR": "${APK_MIRROR:-https://mirrors.tuna.tsinghua.edu.cn/alpine}",
        "NPM_REGISTRY": "${NPM_REGISTRY:-https://registry.npmmirror.com}",
        "CRAFT_MIRROR": "${CRAFT_MIRROR:-}",
    }
    backend = (ROOT / "backend/Dockerfile").read_text()
    assert backend.index("ARG PYTHON_IMAGE=python:3.12-slim") < backend.index(
        "FROM ${PYTHON_IMAGE}"
    )
    frontend = (ROOT / "frontend/Dockerfile").read_text()

    first_stage = frontend.index("FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build")
    assert frontend.index("ARG NODE_IMAGE=node:22-alpine") < first_stage
    assert frontend.index("ARG NGINX_IMAGE=nginx:1.30-alpine") < first_stage
    assert "ARG NPM_REGISTRY=https://registry.npmjs.org" in frontend
    assert "legacy-peer-deps=true" in (ROOT / "frontend/.npmrc").read_text().splitlines()
    assert "RUN npm ci --legacy-peer-deps --registry=${NPM_REGISTRY}" in frontend
    assert "\nFROM ${NGINX_IMAGE}\n" in frontend


def test_frontend_image_context_excludes_private_environment_and_registry_credentials() -> None:
    patterns = set((ROOT / "frontend/.dockerignore").read_text().splitlines())
    assert {".env", ".env.*", ".npmrc"} <= patterns


@pytest.mark.parametrize("service", ["backend", "assistant"])
def test_python_images_install_dependencies_before_copying_code(service: str) -> None:

    dockerfile = (ROOT / service / "Dockerfile").read_text()
    deps = dockerfile.index("pip install --no-cache-dir -r /tmp/requirements.txt")
    code = dockerfile.index("\nCOPY . .\n")

    manifest = re.search(r"\nCOPY pyproject\.toml( constraints\.txt)? \./\n", dockerfile)
    assert manifest is not None
    assert manifest.start() < deps < code

    assert "pip install --no-cache-dir --no-deps -e ." in dockerfile[code:]

    command = re.search(r"python -c '([^']+)'", dockerfile)
    assert command is not None
    listed = subprocess.run(
        [sys.executable, "-c", command.group(1)],
        cwd=ROOT / service,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.splitlines()
    project = tomllib.loads((ROOT / service / "pyproject.toml").read_text())["project"]
    assert listed == project["dependencies"]


def test_backend_image_does_not_install_git() -> None:

    dockerfile = (ROOT / "backend/Dockerfile").read_text()
    assert "apt-get install" not in dockerfile
    assert not re.search(r"\b(subprocess|create_subprocess_exec)\b.*\bgit\b", _backend_sources())


def _backend_sources() -> str:
    return "\n".join(
        path.read_text()
        for top in ("apps", "core", "db", "modules")
        for path in (ROOT / "backend" / top).rglob("*.py")
    )


def test_web_nginx_compresses_text_but_not_the_assistant_stream() -> None:

    conf = (ROOT / "frontend/nginx.conf").read_text()
    assert re.search(r"^\s*gzip on;", conf, re.M)
    types = re.search(r"^\s*gzip_types (.+);", conf, re.M)
    assert types is not None
    listed = set(types.group(1).split())
    assert {"application/javascript", "text/css", "application/json"} <= listed

    assert "text/event-stream" not in listed


def test_pages_revalidate_so_a_release_shows_without_a_hard_refresh() -> None:

    conf = (ROOT / "frontend/nginx.conf").read_text()
    root = re.search(r"location / \{(.*?)\n    \}", conf, re.S)
    assert root is not None
    block = root.group(1)
    assert 'add_header Cache-Control "no-cache" always;' in block
    assert "include /etc/nginx/security-headers.conf;" in block
    static = re.search(r"location /_next/static/ \{(.*?)\}", conf, re.S)
    assert static is not None and "immutable" in static.group(1)


def test_backend_runs_as_non_root_and_volumes_are_handed_over_first() -> None:

    dockerfile = (ROOT / "backend/Dockerfile").read_text()
    assert re.findall(r"^USER (.+)$", dockerfile, re.M) == ["10001:10001"]
    assert "--uid 10001" in dockerfile
    for compose, dirs in (
        (
            "docker-compose.prod.yml",
            [
                "/data",
                "/exports",
                "/code",
                "/shuzi-logs/api",
                "/shuzi-logs/scheduler",
                "/shuzi-logs/assistant",
            ],
        ),
        ("docker-compose.yml", ["/data", "/exports", "/code"]),
        ("docker-compose.quickstart.yml", ["/data", "/exports", "/code"]),
    ):
        services = yaml.safe_load((ROOT / compose).read_text())["services"]
        init = services["backend-init"]
        assert init["user"] == "0:0" and init["command"] == dirs
        if compose == "docker-compose.quickstart.yml":
            assert "exec sh /app/scripts/volume_owner.sh" in init["entrypoint"][2]
        else:
            assert init["entrypoint"] == ["sh", "/app/scripts/volume_owner.sh"]
        for name in ("api", "scheduler"):
            assert services[name]["depends_on"]["backend-init"] == {
                "condition": "service_completed_successfully"
            }

    prod = yaml.safe_load((ROOT / "docker-compose.prod.yml").read_text())["services"]
    assert prod["log-rotate"]["user"] == "0:0"
    deploy = (ROOT / "scripts/deploy.sh").read_text()
    assert deploy.index("backend-init ||") < deploy.index("alembic upgrade head")
    assert deploy.index("stop api scheduler assistant") < deploy.index("backend-init ||")
    assert (ROOT / "backend/scripts/volume_owner.sh").exists()


def test_quickstart_one_command_stack() -> None:

    from modules.cube_gateway import versions

    text = (ROOT / "docker-compose.quickstart.yml").read_text()
    services = yaml.safe_load(text)["services"]
    assert "env_file" not in text
    migrate = services["migrate"]
    assert migrate["command"][-1].endswith("exec alembic upgrade head")
    assert migrate["depends_on"]["postgres"] == {"condition": "service_healthy"}
    for name in ("api", "scheduler"):
        assert services[name]["depends_on"]["migrate"] == {
            "condition": "service_completed_successfully"
        }
        assert services[name]["environment"]["DEV_SKIP_AUTH"] == "true"
    assert services["scheduler"].get("deploy", {}).get("replicas", 1) == 1
    assert "data:/data:ro" in services["api"]["volumes"]
    for name, service in services.items():
        for port in service.get("ports", []):
            assert port.startswith(("127.0.0.1:", "${COMB_BIND:-127.0.0.1}:")), (name, port)
    current = versions.get(versions.DEFAULT_VERSION)

    assert f"CUBE_IMAGE:-cubejs/cube:v{versions.DEFAULT_VERSION}@sha256:" in text
    assert current.cube_image in text
    assert current.cubestore_image in text

    for doc in ("deployment.md", "deployment.en.md"):
        path = ROOT / "scripts/community/overlay/docs" / doc
        if not path.exists():
            path = ROOT / "docs" / doc
        assert f"CUBE_IMAGE={current.cube_image}" in path.read_text(), doc
    assert "platform:" not in text
    for name in ("cube", "cube-refresh-worker", "cubestore"):
        assert "SHUZI_CUBE_VERSION" in services[name]["environment"], name
    assert "cube=http://cube:4000" in services["cube-agent"]["environment"]["SHUZI_NODE_SERVICES"]


def test_quickstart_pulls_released_images_and_can_build_from_source() -> None:

    text = (ROOT / "docker-compose.quickstart.yml").read_text()
    services = yaml.safe_load(text)["services"]

    for name in ("cube", "cube-refresh-worker", "cube-agent"):
        assert services[name]["user"] == "1001:1001", name
    versions_found = set(re.findall(r"COMB_VERSION:-([^}]*)\}", text))
    assert len(versions_found) == 1 and re.fullmatch(r"v\d+\.\d+\.\d+", versions_found.pop())
    assert ":latest" not in text
    built = {
        "api": "backend",
        "scheduler": "backend",
        "migrate": "backend",
        "backend-init": "backend",
        "assistant": "assistant",
        "web": "web",
    }
    for name, image in built.items():
        assert "build" not in services[name], name
        assert services[name]["image"].startswith(
            "${COMB_IMAGE_PREFIX:-ghcr.io/tfb-comb-ai/comb-ai}-" + image + ":${COMB_VERSION:-"
        ), name
    build_text = (ROOT / "docker-compose.quickstart.build.yml").read_text()

    overlay = yaml.safe_load(build_text)["services"]
    contexts = {"backend": "./backend", "assistant": "./assistant", "web": "./frontend"}
    for name, image in built.items():
        assert overlay[name]["image"] == f"comb-ai-{image}:quickstart", name
        assert overlay[name]["build"]["context"] == contexts[image], name
    assert set(overlay) == set(built)

    release_path = ROOT / ".github/workflows/release-images.yml"
    if not release_path.exists():
        release_path = ROOT / "scripts/community/overlay/.github/workflows/release-images.yml"
    release = release_path.read_text()
    assert "grep -o 'COMB_VERSION:-[^}]*' docker-compose.quickstart.yml" in release


def test_quickstart_has_valid_jwt_key() -> None:

    import secrets

    from core.settings import MIN_SIGNING_KEY_BYTES

    services = yaml.safe_load((ROOT / "docker-compose.quickstart.yml").read_text())["services"]
    init = services["backend-init"]
    assert "secrets:/secrets" in init["volumes"]
    assert "[ -s /secrets/jwt ] ||" in init["entrypoint"][2]
    assert "secrets.token_hex(32)" in init["entrypoint"][2]
    assert len(secrets.token_hex(32).encode()) >= MIN_SIGNING_KEY_BYTES
    for name in ("migrate", "api", "scheduler"):
        assert "secrets:/secrets:ro" in services[name]["volumes"], name
        assert (
            "JWT_SIGNING_KEYS=$${JWT_SIGNING_KEYS:-$$(cat /secrets/jwt)}"
            in (services[name]["command"][-1])
        ), name


@pytest.mark.parametrize(
    ("trusted", "expected"),
    [
        ("", ""),
        (
            "172.27.0.1, 10.0.0.0/8",
            "set_real_ip_from 172.27.0.1;\nset_real_ip_from 10.0.0.0/8;\n"
            "real_ip_header X-Forwarded-For;\n",
        ),
        ("1.2.3.4;deny", ""),
    ],
)
def test_web_trusts_only_the_configured_gateways(
    tmp_path: Path, trusted: str, expected: str
) -> None:

    out = tmp_path / "real-ip.conf"
    subprocess.run(
        ["sh", str(ROOT / "frontend/real-ip.sh")],
        env={"WEB_TRUSTED_PROXIES": trusted, "REAL_IP_CONF": str(out), "PATH": "/usr/bin:/bin"},
        check=True,
    )
    assert out.read_text() == expected
    conf = (ROOT / "frontend/nginx.conf").read_text()
    assert "include /etc/nginx/real-ip.conf;" in conf and "real_ip_recursive" not in conf
    assert conf.count("proxy_set_header X-Real-IP $remote_addr;") >= 3
    dockerfile = (ROOT / "frontend/Dockerfile").read_text()
    assert "/docker-entrypoint.d/15-shuzi-real-ip.sh" in dockerfile
    compose = yaml.safe_load((ROOT / "docker-compose.prod.yml").read_text())
    web_env = compose["services"]["web"]["environment"]
    assert web_env["WEB_TRUSTED_PROXIES"] == "${WEB_TRUSTED_PROXIES:-}"
