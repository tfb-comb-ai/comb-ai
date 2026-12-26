from __future__ import annotations

import importlib.util
import json
import os
import signal
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/cube_local_deployer.py"
SECRET = "local-agent-private-key-must-not-appear"
JOB = "405d587d-e85b-43f5-b80f-5856a0377e29"
IMAGES = {
    "cube": "docker.1ms.run/cubejs/cube:v1.8.4-jdk@sha256:" + "a" * 64,
    "cube-refresh-worker": "docker.1ms.run/cubejs/cube:v1.8.4-jdk@sha256:" + "a" * 64,
    "cubestore": "docker.1ms.run/cubejs/cubestore:v1.8.4@sha256:" + "b" * 64,
}
PLAN = {"job_id": JOB, "version": "1.8.4", "phase": "api", "images": IMAGES}

DOCKER = r"""#!/usr/bin/env python3
import json, os, subprocess, sys
from pathlib import Path
state_path = Path(os.environ["FAKE_DOCKER_STATE"])
log_path = Path(os.environ["FAKE_DOCKER_LOG"])
state = json.loads(state_path.read_text())
args = sys.argv[1:]
with log_path.open("a") as handle:
    handle.write(json.dumps(args) + "\n")
if args[0] == "ps":
    service = next(value.split("=", 2)[2] for value in args if value.startswith("label=com.docker.compose.service="))
    print(service + "-fixed-id")
elif args[0] == "inspect":
    service = args[-1].removesuffix("-fixed-id")
    values = [
        {"com.docker.compose.project": state["project"],
         "com.docker.compose.service": state.get("service_labels", {}).get(service, service),
         "com.docker.compose.project.config_files": state.get("service_compose", {}).get(service, state["compose"])},
        [{"Source": state["runtime"], "Destination": "/runtime",
          "Type": state.get("runtime_type", "bind"), "Name": state.get("runtime_volume", ""),
          "RW": state.get("writable", {}).get(service, True)}],
        state["images"].get(service, "node:24"), state.get("service_running", {}).get(service, state.get("running", True)),
    ]
    for value in values:
        print(json.dumps(value))
    if "SHUZI_CUBE_VERSION" in args[args.index("--format") + 1]:
        print(json.dumps("SHUZI_CUBE_VERSION=" + state["versions"][service]))
elif args[0] == "compose":
    action = next((value for value in args if value in ("pull", "up")), "")
    if state.get("failure") == action:
        print(os.environ["FAKE_SECRET"], file=sys.stderr)
        sys.exit(17)
    if action == "pull" and state.get("pull_delay"):
        import time
        time.sleep(state["pull_delay"])
    if action == "up":
        service_names = args[args.index("never") + 1:]
        files = [args[index + 1] for index, value in enumerate(args) if value in ("-f", "--file")]
        override = json.loads(Path(files[-1]).read_text())
        for service in service_names:
            assert service in ("cube", "cube-refresh-worker", "cubestore")
            assert override["services"][service]["environment"]["SHUZI_CUBE_VERSION"] in ("1.8.4", "1.7.50")
            state["images"][service] = override["services"][service]["image"]
            state.setdefault("service_compose", {})[service] = ",".join(files)
            settings = {}
            for file in files[1:-1]:
                settings.update(json.loads(Path(file).read_text()).get("services", {}).get(service, {}))
            state.setdefault("effective_settings", {})[service] = settings
        state_path.write_text(json.dumps(state))
elif args[0] == "volume" and args[1] == "inspect":
    assert args[-1] == state["volume_name"]
    for value in [state["volume_name"], state["volume_mountpoint"],
                  {"com.docker.compose.project": state.get("volume_project", state["project"]),
                   "com.docker.compose.volume": state.get("volume_label", "cube-runtime")}]:
        print(json.dumps(value))
elif args[0] == "pull":
    # 只认 state["pullable"] 里的地址；拉到就记成本机已有
    if args[-1] not in state.get("pullable", []):
        sys.exit(1)
    state.setdefault("local", []).append(args[-1])
    state_path.write_text(json.dumps(state))
elif args[:2] == ["image", "inspect"]:
    if args[-1] not in state.get("local", []):
        sys.exit(1)
    print("sha256:" + "f" * 64)
elif args[0] == "exec":
    assert args[1:4] == ["cube-agent-fixed-id", "node", "-e"]
    script = args[4].replace("'/runtime'", json.dumps(state["volume_dir"]))
    sys.exit(subprocess.run(["node", "-e", script, *args[5:]]).returncode)
else:
    sys.exit(18)
"""


@pytest.fixture
def host(tmp_path: Path):
    compose = tmp_path / "Cube deployment" / "compose.yml"
    compose.parent.mkdir()
    compose.write_text("services: {}\n")
    private_env = compose.parent / "private.env"
    private_env.write_text(f'CUBE_AGENT_SECRET="{SECRET}"\n')
    private_env.chmod(0o600)
    runtime = tmp_path / "runtime"
    runtime.mkdir()
    state_path = tmp_path / "docker-state.json"
    state_path.write_text(
        json.dumps(
            {
                "project": "shuzi-dev",
                "compose": str(compose),
                "runtime": str(runtime),
                "images": {name: "old-image" for name in IMAGES},
                "versions": {name: "1.7.50" for name in IMAGES},
            }
        )
    )
    docker_bin = tmp_path / "bin"
    docker_bin.mkdir()
    (docker_bin / "docker").write_text(DOCKER)
    (docker_bin / "docker").chmod(0o755)
    log = tmp_path / "docker-commands.jsonl"
    return {
        "compose": compose,
        "env_file": private_env,
        "runtime": runtime,
        "private_dir": compose.parent / ".shuzi-cube-deployer-shuzi-dev",
        "state": state_path,
        "log": log,
        "bin": docker_bin,
    }


@pytest.fixture
def volume_host(host):
    override = host["compose"].parent / "local override.json"
    override.write_text(
        json.dumps(
            {
                "services": {
                    "cube": {
                        "ports": ["127.0.0.1:15432:15432"],
                        "environment": {
                            "SHUZI_MODEL_API_URL": "http://host.docker.internal:8000/api/v1"
                        },
                    }
                }
            }
        )
    )
    state = json.loads(host["state"].read_text())
    volume_name = "shuzi-dev_cube-runtime"
    mountpoint = Path("/var/lib/docker/volumes") / volume_name / "_data"
    state.update(
        compose=",".join([str(host["compose"]), str(override)]),
        runtime=str(mountpoint),
        runtime_type="volume",
        runtime_volume=volume_name,
        volume_name=volume_name,
        volume_mountpoint=str(mountpoint),
        volume_dir=str(host["runtime"]),
    )
    host["state"].write_text(json.dumps(state))
    return {
        **host,
        "runtime": mountpoint,
        "volume_dir": host["runtime"],
        "compose_overrides": [override],
        "runtime_volume": volume_name,
    }


@contextmanager
def api(plan, *, get_status=200, post_status=204):
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(("GET", self.path, self.headers.get("X-Shuzi-Agent-Secret")))
            count = len([request for request in requests if request[0] == "GET"])
            status = get_status(count) if callable(get_status) else get_status
            body = plan(count) if callable(plan) else plan
            self.send_response(status)
            self.send_header("Location", "/must-not-follow")
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            requests.append(("POST", self.path, self.headers.get("X-Shuzi-Agent-Secret"), body))
            self.send_response(post_status)
            self.send_header("Location", "/must-not-follow")
            self.end_headers()
            self.wfile.write(SECRET.encode())

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/api/v1", requests
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def run(host, url: str, *, project="shuzi-dev", daemon=False):
    assert SCRIPT.is_file(), "缺少当前平台环境的宿主机部署执行器"
    environment = dict(os.environ)
    environment.update(
        {
            "PATH": f"{host['bin']}:{environment['PATH']}",
            "FAKE_DOCKER_STATE": str(host["state"]),
            "FAKE_DOCKER_LOG": str(host["log"]),
            "FAKE_SECRET": SECRET,
        }
    )
    arguments = [
        sys.executable,
        str(SCRIPT),
        "--api-url",
        url,
        "--project",
        project,
        "--compose-file",
        str(host["compose"]),
        "--env-file",
        str(host["env_file"]),
        "--runtime-dir",
        str(host["runtime"]),
    ]
    for override in host.get("compose_overrides", []):
        arguments.extend(["--compose-override", str(override)])
    if host.get("runtime_volume"):
        arguments.extend(["--runtime-volume", host["runtime_volume"]])
    if daemon:
        return subprocess.Popen(
            arguments,
            env=environment,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            start_new_session=True,
        )
    return subprocess.run(
        [*arguments, "--once"],
        env=environment,
        capture_output=True,
        text=True,
        timeout=30,
    )


def commands(host):
    return (
        [json.loads(line) for line in host["log"].read_text().splitlines()]
        if host["log"].exists()
        else []
    )


def changes(host):
    return [args for args in commands(host) if args[0] == "compose"]


def test_empty_plan_only_verifies_binding_and_reports_host_capability(host) -> None:
    with api(None) as (url, requests):
        result = run(host, url)
    assert result.returncode == 0, result.stderr
    assert changes(host) == []
    assert requests == [("GET", "/api/v1/internal/cube/local-deployment", SECRET)]
    heartbeat = json.loads((host["runtime"] / "deployer.running").read_text())
    assert heartbeat["started_at"] and heartbeat["updated_at"]
    assert SECRET not in result.stdout + result.stderr


def test_stopped_target_container_is_started_instead_of_acknowledged_as_running(host):
    state = json.loads(host["state"].read_text())
    state.update(images=IMAGES, running=False)
    host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, _requests):
        result = run(host, url)
    assert result.returncode == 0, result.stderr
    assert any("up" in command for command in changes(host))


@pytest.mark.parametrize(
    ("phase", "services"),
    [("api", ["cube"]), ("dependencies", ["cube-refresh-worker", "cubestore"])],
)
def test_pull_precedes_up_and_only_changes_phase_whitelist(host, phase, services) -> None:
    with api({**PLAN, "phase": phase}) as (url, requests):
        result = run(host, url)
    assert result.returncode == 0, result.stderr
    actions = changes(host)
    assert len(actions) == 2
    assert actions[0][-len(services) - 1 :] == ["pull", *services]
    assert actions[1][-len(services) - 5 :] == [
        "up",
        "-d",
        "--no-deps",
        "--pull",
        "never",
        *services,
    ]
    for args in actions:
        assert args[1:3] == ["--project-name", "shuzi-dev"]
        assert str(host["compose"]) in args and str(host["env_file"]) in args
    state = json.loads(host["state"].read_text())
    for service in IMAGES:
        assert state["images"][service] == (IMAGES[service] if service in services else "old-image")
    assert requests[-1][3] == {"job_id": JOB, "phase": phase, "status": "applied", "error": ""}
    assert SECRET not in result.stdout + result.stderr


def test_job_phase_is_idempotent_and_failed_result_delivery_is_retried(host) -> None:
    with api(PLAN, post_status=503) as (url, _requests):
        first = run(host, url)
    first_changes = changes(host)
    assert first.returncode != 0
    assert len(first_changes) == 2
    with api(PLAN) as (url, requests):
        second = run(host, url)
        third = run(host, url)
    assert second.returncode == third.returncode == 0
    assert changes(host) == first_changes
    assert (
        len(
            [
                request
                for request in requests
                if request[0] == "POST" and request[1].endswith("/result")
            ]
        )
        == 1
    )
    assert SECRET not in first.stdout + first.stderr + second.stdout + second.stderr


@pytest.mark.parametrize("failure", ["pull", "up"])
def test_docker_failure_is_reported_once_and_does_not_expose_process_output(host, failure) -> None:
    state = json.loads(host["state"].read_text())
    state["failure"] = failure
    host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, requests):
        result = run(host, url)
        again = run(host, url)
    assert result.returncode != 0 and again.returncode != 0
    assert len(changes(host)) == (1 if failure == "pull" else 2)
    reports = [
        request[3]
        for request in requests
        if request[0] == "POST" and request[1].endswith("/result")
    ]
    assert len(reports) == 1 and reports[0]["status"] == "failed"
    assert "17" in reports[0]["error"] and failure in reports[0]["error"]
    assert SECRET not in json.dumps(reports) + result.stdout + result.stderr


@pytest.mark.parametrize(
    "override",
    [
        {"phase": "all"},
        {"job_id": "unsafe;command"},
        {"version": "1.8.4;touch /tmp/x"},
        {"images": {**IMAGES, "cube": "cubejs/cube:v1.8.4-jdk"}},
        {"images": {**IMAGES, "cube": "docker.1ms.run/library/redis:v1.8.4@sha256:" + "a" * 64}},
        {"images": {**IMAGES, "api": IMAGES["cube"]}},
    ],
)
def test_untrusted_plan_cannot_expand_service_or_image_authority(host, override) -> None:
    with api({**PLAN, **override}) as (url, _requests):
        result = run(host, url)
    assert result.returncode != 0
    assert changes(host) == []


@pytest.mark.parametrize("status", [401, 302])
def test_get_auth_failure_or_redirect_does_not_apply_or_forward_credentials(host, status) -> None:
    with api(PLAN, get_status=status) as (url, requests):
        result = run(host, url)
    assert result.returncode != 0 and changes(host) == []
    assert len(requests) == 1 and requests[0][1] != "/must-not-follow"
    assert SECRET not in result.stdout + result.stderr


def test_result_redirect_is_not_followed_and_retries_without_another_up(host) -> None:
    with api(PLAN, post_status=302) as (url, requests):
        result = run(host, url)
    assert (
        result.returncode != 0
        and len(
            [
                request
                for request in requests
                if request[0] == "POST" and request[1].endswith("/result")
            ]
        )
        == 1
    )
    assert all(request[1] != "/must-not-follow" for request in requests)
    initial = changes(host)
    with api(PLAN) as (url, requests):
        retry = run(host, url)
    assert retry.returncode == 0 and changes(host) == initial
    assert requests[-1][3]["status"] == "applied"
    assert SECRET not in result.stdout + result.stderr


@pytest.mark.parametrize("mismatch", ["project", "compose", "runtime"])
def test_wrong_host_binding_cannot_advertise_or_change_any_service(host, mismatch) -> None:
    state = json.loads(host["state"].read_text())
    state[mismatch] = "other-project-or-path"
    host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, _requests):
        result = run(host, url)
    assert result.returncode != 0 and changes(host) == []
    assert not (host["runtime"] / "deployer.running").exists()


@pytest.mark.parametrize(
    "text", ["CUBEJS_API_SECRET=legacy-only\n", "CUBE_AGENT_SECRET=a\nSHUZI_AGENT_SECRET=b\n"]
)
def test_model_key_fallback_and_conflicting_agent_keys_are_rejected(host, text) -> None:
    host["env_file"].write_text(text)
    with api(PLAN) as (url, requests):
        result = run(host, url)
    assert result.returncode != 0 and changes(host) == [] and requests == []


def test_private_environment_symlink_is_rejected_without_auth_request(host) -> None:
    original = host["env_file"]
    original.rename(original.with_suffix(".saved"))
    original.symlink_to(original.with_suffix(".saved"))
    with api(PLAN) as (url, requests):
        result = run(host, url)
    assert result.returncode != 0 and requests == [] and changes(host) == []


def test_already_running_target_still_acknowledges_and_persists_restart_configuration(host) -> None:
    state = json.loads(host["state"].read_text())
    state["images"]["cube"] = IMAGES["cube"]
    host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, requests):
        result = run(host, url)
    assert result.returncode == 0 and changes(host) == []
    assert requests[-1][3]["status"] == "applied"
    assert f'CUBE_IMAGE="{IMAGES["cube"]}"' in host["env_file"].read_text()
    assert 'CUBE_VERSION="1.8.4"' in host["env_file"].read_text()


def test_two_phases_preserve_private_bytes_and_pin_all_variables_for_later_compose_up(host) -> None:
    untouched = (
        b"# private configuration must remain unchanged\r\n"
        + f'CUBE_AGENT_SECRET="{SECRET}"\r\n'.encode()
        + b"DATABASE_URL=postgresql://private-user:private-password@private-host/database\r\n"
        + b"CUBE_READER_PASSWORD='literal-$-and-quote'\r\n"
    )
    host["env_file"].write_bytes(untouched + b"CUBE_VERSION=1.7.50\r\n")
    original_mode = host["env_file"].stat().st_mode & 0o777
    with api(PLAN) as (url, _requests):
        assert run(host, url).returncode == 0
    api_only = host["env_file"].read_bytes()
    assert api_only.startswith(untouched)
    assert b'CUBE_REFRESH_VERSION="1.7.50"' in api_only
    assert b'CUBESTORE_VERSION="1.7.50"' in api_only
    with api({**PLAN, "phase": "dependencies"}) as (url, _requests):
        result = run(host, url)
    assert result.returncode == 0, result.stderr
    content = host["env_file"].read_bytes()
    assert content.startswith(untouched)
    for key, value in {
        "CUBE_IMAGE": IMAGES["cube"],
        "CUBE_VERSION": "1.8.4",
        "CUBE_REFRESH_IMAGE": IMAGES["cube-refresh-worker"],
        "CUBE_REFRESH_VERSION": "1.8.4",
        "CUBESTORE_IMAGE": IMAGES["cubestore"],
        "CUBESTORE_VERSION": "1.8.4",
    }.items():
        assert f'{key}="{value}"'.encode() in content
    assert host["env_file"].stat().st_mode & 0o777 == original_mode == 0o600
    assert SECRET not in result.stdout + result.stderr


def test_failed_pull_does_not_persist_unapplied_target_in_private_environment(host) -> None:
    original = host["env_file"].read_bytes()
    state = json.loads(host["state"].read_text())
    state["failure"] = "pull"
    host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, _requests):
        assert run(host, url).returncode != 0
    assert host["env_file"].read_bytes() == original


def test_same_job_and_phase_with_old_version_rollback_is_a_distinct_plan(host) -> None:
    with api(PLAN) as (url, _requests):
        assert run(host, url).returncode == 0
    old_images = {name: value.replace("1.8.4", "1.7.50") for name, value in IMAGES.items()}
    rollback = {**PLAN, "version": "1.7.50", "images": old_images, "rollback": True}
    with api(rollback) as (url, requests):
        result = run(host, url)
    assert result.returncode == 0
    assert len(changes(host)) == 4
    assert json.loads(host["state"].read_text())["images"]["cube"] == old_images["cube"]
    assert requests[-1][3]["status"] == "applied"


@pytest.mark.parametrize(
    "change", ["cancel", "new_job", "new_version", "next_phase", "unavailable"]
)
def test_plan_must_still_be_authorized_after_pull_before_any_up(host, change) -> None:
    changed = None
    if change == "new_job":
        changed = {**PLAN, "job_id": "13dd1c40-0547-4e2c-8954-5aa4061715c8"}
    elif change == "new_version":
        changed = {
            **PLAN,
            "version": "1.8.5",
            "images": {name: image.replace("1.8.4", "1.8.5") for name, image in IMAGES.items()},
        }
    elif change == "next_phase":
        changed = {**PLAN, "phase": "dependencies"}
    original_environment = host["env_file"].read_bytes()
    status = (lambda count: 200 if count == 1 else 503) if change == "unavailable" else 200
    with api(lambda count: PLAN if count == 1 else changed, get_status=status) as (url, requests):
        result = run(host, url)
    assert result.returncode != 0
    assert len(changes(host)) == 1 and "pull" in changes(host)[0]
    assert json.loads(host["state"].read_text())["images"]["cube"] == "old-image"
    assert host["env_file"].read_bytes() == original_environment
    reports = [
        request[3]
        for request in requests
        if request[0] == "POST" and request[1].endswith("/result")
    ]
    assert len(reports) == 1 and reports[0]["status"] == "failed" and reports[0]["job_id"] == JOB


def test_private_compose_override_ack_and_lock_are_outside_shared_runtime(host) -> None:
    with api(PLAN) as (url, _requests):
        result = run(host, url)
    assert result.returncode == 0
    for args in changes(host):
        files = [Path(args[index + 1]) for index, value in enumerate(args) if value == "-f"]
        assert files[-1].parent == host["private_dir"]
        assert not files[-1].is_relative_to(host["runtime"])
    assert host["private_dir"].stat().st_mode & 0o777 == 0o700
    assert (host["private_dir"] / "deployer.state.json").stat().st_mode & 0o777 == 0o600
    assert (host["private_dir"] / "deployer-compose.json").stat().st_mode & 0o777 == 0o600
    assert not (host["runtime"] / "deployer.state.json").exists()
    assert not (host["runtime"] / ".deployer.lock").exists()


def test_insecure_private_state_directory_is_rejected_before_requests(host) -> None:
    host["private_dir"].mkdir(mode=0o700)
    host["private_dir"].chmod(0o640)
    with api(PLAN) as (url, requests):
        result = run(host, url)
    assert result.returncode != 0 and requests == [] and changes(host) == []


def test_private_state_directory_owned_by_another_executor_identity_is_rejected(
    host, monkeypatch
) -> None:
    host["private_dir"].mkdir(mode=0o700)
    spec = importlib.util.spec_from_file_location("cube_local_deployer_owner_check", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)
    spec.loader.exec_module(module)
    actual_uid = os.geteuid()
    monkeypatch.setattr(module.os, "geteuid", lambda: actual_uid + 1)
    config = module.Config(
        "http://127.0.0.1:8000/api/v1",
        "shuzi-dev",
        host["compose"],
        host["env_file"],
        host["runtime"],
    )
    with pytest.raises(module.DeploymentError, match="所有"):
        config.validate()


def test_private_state_directory_symlink_is_rejected_without_docker_or_requests(host) -> None:
    host["private_dir"].symlink_to(host["runtime"])
    with api(PLAN) as (url, requests):
        result = run(host, url)
    assert result.returncode != 0 and requests == [] and commands(host) == []


def test_heartbeat_continues_while_pull_is_still_running(host) -> None:
    state = json.loads(host["state"].read_text())

    state["pull_delay"] = 25
    host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, _requests):
        process = run(host, url, daemon=True)
        try:
            heartbeat_path = host["runtime"] / "deployer.running"
            baseline = None
            refreshed = False
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline and process.poll() is None:
                if heartbeat_path.exists():
                    heartbeat = json.loads(heartbeat_path.read_text())
                    if baseline is None:
                        if changes(host):
                            baseline = heartbeat["updated_at"]
                            deadline = time.monotonic() + 10
                    elif heartbeat["updated_at"] != baseline:
                        refreshed = True
                        break
                time.sleep(0.05)
            assert refreshed, "拉镜像期间必须继续产生新心跳"
            assert len(changes(host)) == 1 and "pull" in changes(host)[0]
            assert heartbeat_path.stat().st_mode & 0o777 == 0o644
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
            process.communicate(timeout=5)


def test_api_phase_freezes_real_dependency_images_and_versions_before_normal_restart(host) -> None:
    state = json.loads(host["state"].read_text())
    state["images"]["cube-refresh-worker"] = "cubejs/cube:v1.7.8-jdk@sha256:" + "c" * 64
    state["images"]["cubestore"] = "cubejs/cubestore:v1.7.8@sha256:" + "d" * 64
    state["versions"].update({"cube-refresh-worker": "1.7.8", "cubestore": "1.7.8"})
    host["state"].write_text(json.dumps(state))
    host["env_file"].write_text(f'CUBE_AGENT_SECRET="{SECRET}"\nCUBE_VERSION=1.7.50\n')
    with api(PLAN) as (url, _requests):
        result = run(host, url)
    assert result.returncode == 0
    content = host["env_file"].read_text()
    assert 'CUBE_VERSION="1.8.4"' in content
    assert f'CUBE_REFRESH_IMAGE="{state["images"]["cube-refresh-worker"]}"' in content
    assert f'CUBESTORE_IMAGE="{state["images"]["cubestore"]}"' in content
    assert 'CUBE_REFRESH_VERSION="1.7.8"' in content
    assert 'CUBESTORE_VERSION="1.7.8"' in content
    after = json.loads(host["state"].read_text())
    assert after["images"]["cube-refresh-worker"] == state["images"]["cube-refresh-worker"]
    assert after["images"]["cubestore"] == state["images"]["cubestore"]


def test_unknown_dependency_version_stops_api_phase_without_guessing_or_up(host) -> None:
    state = json.loads(host["state"].read_text())
    state["versions"]["cubestore"] = ""
    host["state"].write_text(json.dumps(state))
    original = host["env_file"].read_bytes()
    with api(PLAN) as (url, requests):
        result = run(host, url)
    assert result.returncode != 0
    assert all("up" not in args for args in changes(host))
    assert host["env_file"].read_bytes() == original
    assert requests[-1][3]["status"] == "failed"


def test_mac_volume_mode_preserves_overrides_and_only_changes_api_service(volume_host) -> None:
    with api(PLAN) as (url, requests):
        result = run(volume_host, url)
        again = run(volume_host, url)
    assert result.returncode == again.returncode == 0, result.stderr + again.stderr
    actions = changes(volume_host)
    assert len(actions) == 2
    assert actions[0][-4:] == ["pull", "--policy", "missing", "cube"]
    for args in actions:
        files = [args[index + 1] for index, value in enumerate(args) if value == "-f"]
        assert files[:2] == [str(volume_host["compose"]), str(volume_host["compose_overrides"][0])]
        assert Path(files[2]).parent == volume_host["private_dir"]
    state = json.loads(volume_host["state"].read_text())
    assert state["images"] == {**{name: "old-image" for name in IMAGES}, "cube": IMAGES["cube"]}
    assert state["effective_settings"]["cube"] == {
        "ports": ["127.0.0.1:15432:15432"],
        "environment": {"SHUZI_MODEL_API_URL": "http://host.docker.internal:8000/api/v1"},
    }
    heartbeat = json.loads((volume_host["volume_dir"] / "deployer.running").read_text())
    assert set(heartbeat) == {"started_at", "updated_at"}
    assert (volume_host["volume_dir"] / "deployer.running").stat().st_mode & 0o777 == 0o644
    assert not (volume_host["volume_dir"] / "deployer-compose.json").exists()
    assert [
        request[3]
        for request in requests
        if request[0] == "POST" and request[1].endswith("/result")
    ][-1]["status"] == "applied"
    assert 'CUBE_REFRESH_VERSION="1.7.50"' in volume_host["env_file"].read_text()


@pytest.mark.parametrize(
    "mismatch", ["name", "source", "type", "agent_service", "agent_stopped", "agent_readonly"]
)
def test_wrong_volume_or_agent_cannot_write_heartbeat_or_change_services(
    volume_host, mismatch
) -> None:
    state = json.loads(volume_host["state"].read_text())
    if mismatch == "name":
        state["runtime_volume"] = "another-volume"
    elif mismatch == "source":
        state["runtime"] = "/var/lib/docker/volumes/another-volume/_data"
    elif mismatch == "type":
        state["runtime_type"] = "bind"
    elif mismatch == "agent_service":
        state["service_labels"] = {"cube-agent": "api"}
    elif mismatch == "agent_stopped":
        state["service_running"] = {"cube-agent": False}
    else:
        state["writable"] = {"cube-agent": False}
    volume_host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, _requests):
        result = run(volume_host, url)
    assert result.returncode != 0 and changes(volume_host) == []
    assert not (volume_host["volume_dir"] / "deployer.running").exists()
    assert not any(args[0] == "exec" for args in commands(volume_host))


@pytest.mark.parametrize("binding", ["undeclared", "missing", "reordered"])
def test_running_service_must_bind_exact_declared_compose_overrides(volume_host, binding) -> None:
    state = json.loads(volume_host["state"].read_text())
    if binding == "undeclared":
        state["compose"] += "," + str(volume_host["compose"].parent / "untrusted.yml")
    elif binding == "missing":
        state["compose"] = str(volume_host["compose"])
    else:
        state["compose"] = ",".join(reversed(state["compose"].split(",")))
    volume_host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, _requests):
        result = run(volume_host, url)
    assert result.returncode != 0 and changes(volume_host) == []
    assert not any(args[0] == "exec" for args in commands(volume_host))


def test_linux_mode_rejects_undeclared_compose_override(host) -> None:
    state = json.loads(host["state"].read_text())
    state["compose"] += ",/unbound/override.yml"
    host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, _requests):
        result = run(host, url)
    assert result.returncode != 0 and changes(host) == []
    assert not (host["runtime"] / "deployer.running").exists()


def test_volume_heartbeat_rejects_symlink_and_preserves_link_target(volume_host) -> None:
    target = volume_host["volume_dir"] / "unrelated-private-data"
    target.write_text("must remain unchanged")
    (volume_host["volume_dir"] / "deployer.running").symlink_to(target)
    with api(PLAN) as (url, _requests):
        result = run(volume_host, url)
    assert result.returncode != 0 and changes(volume_host) == []
    assert target.read_text() == "must remain unchanged"
    assert (volume_host["volume_dir"] / "deployer.running").is_symlink()
    assert SECRET not in result.stdout + result.stderr


def test_volume_daemon_sigterm_removes_heartbeat_with_verified_agent(volume_host) -> None:
    with api(None) as (url, _requests):
        process = run(volume_host, url, daemon=True)
        try:
            heartbeat = volume_host["volume_dir"] / "deployer.running"
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline and process.poll() is None and not heartbeat.exists():
                time.sleep(0.05)
            assert heartbeat.is_file(), "守护执行器未写入卷心跳"
            os.kill(process.pid, signal.SIGTERM)
            _stdout, stderr = process.communicate(timeout=10)
            assert process.returncode == 0, stderr
            assert not heartbeat.exists()
            calls = [args for args in commands(volume_host) if args[0] == "exec"]
            assert len(calls) >= 2 and len(calls[-1]) == 5
            assert set(json.loads(calls[0][-1])) == {"started_at", "updated_at"}
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGKILL)
                process.communicate(timeout=5)


def test_wrong_logical_volume_cannot_advertise_host_capability(volume_host) -> None:
    state = json.loads(volume_host["state"].read_text())
    state["volume_label"] = "cubestore"
    volume_host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, _requests):
        result = run(volume_host, url)
    assert result.returncode != 0 and changes(volume_host) == []
    assert not any(args[0] == "exec" for args in commands(volume_host))


def test_stopped_executor_does_not_recreate_cleared_heartbeat(host, monkeypatch) -> None:
    spec = importlib.util.spec_from_file_location("cube_local_deployer_stop_check", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)
    spec.loader.exec_module(module)
    monkeypatch.setenv("PATH", f"{host['bin']}:{os.environ['PATH']}")
    monkeypatch.setenv("FAKE_DOCKER_STATE", str(host["state"]))
    monkeypatch.setenv("FAKE_DOCKER_LOG", str(host["log"]))
    controller = module.Deployer(
        module.Config(
            "http://127.0.0.1:8000/api/v1",
            "shuzi-dev",
            host["compose"],
            host["env_file"],
            host["runtime"],
        )
    )
    controller.heartbeat()
    controller.stop.set()
    controller.clear_heartbeat()
    controller.heartbeat()
    assert not (host["runtime"] / "deployer.running").exists()


def test_sigterm_during_pull_stops_before_up_and_clears_volume_heartbeat(volume_host) -> None:
    state = json.loads(volume_host["state"].read_text())
    state["pull_delay"] = 2
    volume_host["state"].write_text(json.dumps(state))
    original_env = volume_host["env_file"].read_bytes()
    with api(PLAN) as (url, requests):
        process = run(volume_host, url, daemon=True)
        try:
            deadline = time.monotonic() + 10
            while (
                time.monotonic() < deadline and process.poll() is None and not changes(volume_host)
            ):
                time.sleep(0.05)
            assert len(changes(volume_host)) == 1
            os.kill(process.pid, signal.SIGTERM)
            _stdout, stderr = process.communicate(timeout=10)
            assert process.returncode == 0, stderr
            assert len(changes(volume_host)) == 1 and "pull" in changes(volume_host)[0]
            assert volume_host["env_file"].read_bytes() == original_env
            assert not (volume_host["volume_dir"] / "deployer.running").exists()
            assert requests[-1][3]["status"] == "failed"
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGKILL)
                process.communicate(timeout=5)


def test_second_executor_cannot_clear_active_executor_heartbeat(volume_host) -> None:
    with api(None) as (url, _requests):
        process = run(volume_host, url, daemon=True)
        try:
            heartbeat = volume_host["volume_dir"] / "deployer.running"
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline and process.poll() is None and not heartbeat.exists():
                time.sleep(0.05)
            assert heartbeat.is_file()
            second = run(volume_host, url, daemon=True)
            _stdout, stderr = second.communicate(timeout=10)
            assert second.returncode == 1 and "已有" in stderr
            assert heartbeat.is_file(), "抢锁失败的第二个执行器不能清理第一个执行器的心跳"
        finally:
            if process.poll() is None:
                os.kill(process.pid, signal.SIGTERM)
                process.communicate(timeout=5)


def _progress(requests) -> list[tuple[str, str]]:
    return [
        (request[3]["level"], request[3]["message"])
        for request in requests
        if request[0] == "POST" and request[1].endswith("/log")
    ]


def test_progress_is_reported_in_order_before_the_result(host) -> None:

    with api(PLAN) as (url, requests):
        result = run(host, url)
    assert result.returncode == 0, result.stderr
    steps = [message for _, message in _progress(requests)]
    expected = [
        "目标镜像：",
        "开始拉取镜像（",
        "拉取镜像（",
        "开始启动 ",
        "启动 ",
        "镜像摘要与版本已写回",
    ]
    positions = [
        next(index for index, message in enumerate(steps) if message.startswith(prefix))
        for prefix in expected
    ]
    assert positions == sorted(positions)
    assert any("完成，用时" in message for message in steps)

    kinds = [request[1].rsplit("/", 1)[1] for request in requests if request[0] == "POST"]
    assert kinds[-1] == "result" and set(kinds[:-1]) == {"log"}
    bodies = [request[3] for request in requests if request[0] == "POST"]
    assert SECRET not in json.dumps(bodies) + result.stdout + result.stderr


def test_progress_reports_the_failing_step_as_an_error(host) -> None:
    state = json.loads(host["state"].read_text())
    state["failure"] = "pull"
    host["state"].write_text(json.dumps(state))
    with api(PLAN) as (url, requests):
        run(host, url)
    errors = [message for level, message in _progress(requests) if level == "error"]
    assert (
        len(errors) == 1 and "拉取镜像" in errors[0] and "失败" in errors[0] and "17" in errors[0]
    )
    assert not any("启动" in message for _, message in _progress(requests))


def test_progress_failures_never_fail_the_deployment(host) -> None:

    with api(PLAN, post_status=503) as (url, _requests):
        first = run(host, url)
    assert len(changes(host)) == 2 and first.returncode != 0


HARBOR = "10.0.0.56:8045/shuzi"


def _sourced(host, *, pullable=(), local=(), running=None, mirrors=""):

    lines = [f'CUBE_AGENT_SECRET="{SECRET}"', f"IMAGE_REGISTRY={HARBOR}"]
    if mirrors:
        lines.append(f"CUBE_IMAGE_MIRRORS={mirrors}")
    host["env_file"].write_text("\n".join(lines) + "\n")
    host["env_file"].chmod(0o600)
    state = json.loads(host["state"].read_text())
    state.update(pullable=list(pullable), local=list(local))
    if running:
        state["images"].update(running)
    host["state"].write_text(json.dumps(state))


def _pulls(host) -> list[str]:
    calls = [json.loads(line) for line in host["log"].read_text().splitlines()]
    return [args[-1] for args in calls if args[0] == "pull"]


def _at(host_prefix: str, service: str = "cube") -> str:
    return host_prefix + "/" + IMAGES[service].split("/", 1)[1]


def test_company_registry_comes_first_and_compose_does_not_pull_again(host) -> None:

    _sourced(host, pullable=[_at(HARBOR)])
    with api(PLAN) as (url, requests):
        result = run(host, url)
    assert result.returncode == 0, result.stderr
    assert _pulls(host) == [_at(HARBOR)]
    actions = changes(host)
    assert [a for a in actions if "pull" in a] == [], "镜像已经就绪，不再 compose pull"
    state = json.loads(host["state"].read_text())
    assert state["images"]["cube"] == _at(HARBOR)
    assert f'CUBE_IMAGE="{_at(HARBOR)}"' in host["env_file"].read_text()
    assert requests[-1][3]["status"] == "applied"


def test_falls_back_through_the_accelerator_then_other_domestic_mirrors_then_official(host) -> None:
    _sourced(host, pullable=[_at("docker.m.daocloud.io")])
    with api(PLAN) as (url, _requests):
        assert run(host, url).returncode == 0
    assert _pulls(host) == [_at(HARBOR), _at("docker.1ms.run"), _at("docker.m.daocloud.io")]
    assert json.loads(host["state"].read_text())["images"]["cube"] == _at("docker.m.daocloud.io")


def test_official_docker_hub_is_the_last_resort(host) -> None:
    _sourced(host, pullable=[_at("docker.io")])
    with api(PLAN) as (url, _requests):
        assert run(host, url).returncode == 0
    assert _pulls(host) == [
        _at(HARBOR),
        _at("docker.1ms.run"),
        _at("docker.m.daocloud.io"),
        _at("dockerproxy.net"),
        _at("docker.1panel.live"),
        _at("docker.io"),
    ]


def test_an_image_already_on_the_host_is_used_without_pulling(host) -> None:
    _sourced(host, local=[_at("docker.1ms.run")])
    with api(PLAN) as (url, _requests):
        assert run(host, url).returncode == 0
    assert _pulls(host) == []
    assert json.loads(host["state"].read_text())["images"]["cube"] == _at("docker.1ms.run")


def test_nowhere_to_pull_from_stops_before_up_and_keeps_the_environment(host) -> None:
    _sourced(host)
    original = host["env_file"].read_bytes()
    with api(PLAN) as (url, requests):
        assert run(host, url).returncode != 0
    assert not [a for a in changes(host) if "up" in a]
    assert host["env_file"].read_bytes() == original
    assert requests[-1][3]["status"] == "failed"
    assert "都拉不到" in requests[-1][3]["error"]


def test_the_same_digest_under_another_registry_counts_as_already_running(host) -> None:

    _sourced(host, running={"cube": _at(HARBOR)})
    with api(PLAN) as (url, _requests):
        assert run(host, url).returncode == 0
    assert _pulls(host) == [] and not [a for a in changes(host) if "up" in a]


def test_the_mirror_list_can_be_reordered(host) -> None:
    _sourced(
        host, pullable=[_at("dockerproxy.net"), _at("docker.1ms.run")], mirrors="dockerproxy.net"
    )
    with api(PLAN) as (url, _requests):
        assert run(host, url).returncode == 0
    assert _pulls(host) == [_at(HARBOR), _at("dockerproxy.net")]
