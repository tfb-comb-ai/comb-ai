import importlib
import json
import plistlib
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest


@pytest.fixture
def installer(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "scripts"))
    return importlib.import_module("install_cube_local_deployer")


def test_service_binds_project_and_escapes_systemd_paths(monkeypatch, tmp_path):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "scripts"))
    install = importlib.import_module("install_cube_local_deployer")
    config = install.Config(
        "http://127.0.0.1:8024/api/v1",
        "shuzi",
        tmp_path / "100% ready" / "compose.yml",
        tmp_path / "private.env",
        tmp_path / "runtime",
    )
    unit = install.unit_text(config, tmp_path / "deployer.py")
    assert '"--project" "shuzi"' in unit
    assert '"--api-url" "http://127.0.0.1:8024/api/v1"' in unit
    assert "100%% ready" in unit
    assert "Restart=always" in unit
    assert "UMask=0077" in unit
    assert "docker.service" in unit
    assert "WantedBy=multi-user.target" in unit
    assert "/bin/sh" not in unit
    sys.modules.pop("install_cube_local_deployer", None)


def test_install_pins_running_versions_after_workflow_environment_override(monkeypatch, tmp_path):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "scripts"))
    install = importlib.import_module("install_cube_local_deployer")
    env = tmp_path / "private.env"
    env.write_text('CUBE_VERSION="1.7.8"\nPRIVATE_SETTING="keep exactly"\n')
    env.chmod(0o600)
    config = install.Config(
        "http://127.0.0.1:8024/api/v1", "shuzi", tmp_path / "compose.yml", env, tmp_path
    )
    monkeypatch.setattr(
        install, "inspect_service", lambda *a, **kw: ("cubejs/cube:v1.8.4-jdk", "1.8.4")
    )
    monkeypatch.setattr(
        install.Deployer,
        "frozen_dependencies",
        lambda *a: {
            "CUBE_REFRESH_IMAGE": "cubejs/cube:v1.8.4-jdk",
            "CUBE_REFRESH_VERSION": "1.8.4",
            "CUBESTORE_IMAGE": "cubejs/cubestore:v1.8.4",
            "CUBESTORE_VERSION": "1.8.4",
        },
    )
    install.synchronize_environment(config)
    content = env.read_text()
    assert 'CUBE_VERSION="1.8.4"' in content
    assert 'CUBE_REFRESH_VERSION="1.8.4"' in content
    assert 'CUBESTORE_VERSION="1.8.4"' in content
    assert 'PRIVATE_SETTING="keep exactly"\n' in content
    assert env.stat().st_mode & 0o777 == 0o600


def test_launchagent_keeps_arguments_private_and_preserves_compose_overrides(
    installer, monkeypatch, tmp_path
):
    compose = tmp_path / "100% ready & private" / "compose.yml"
    config = SimpleNamespace(
        api_url="http://127.0.0.1:8024/api/v1",
        project="shuzi",
        compose_file=compose,
        compose_overrides=(tmp_path / "standalone.yml", tmp_path / "more settings.yml"),
        env_file=tmp_path / "private.env",
        runtime_dir=Path("/var/lib/docker/volumes/shuzi_cube-runtime/_data"),
        runtime_volume="shuzi_cube-runtime",
        state_dir=tmp_path / ".shuzi-cube-deployer-shuzi",
    )
    executable = config.state_dir / "cube_local_deployer.py"
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.setattr(installer.shutil, "which", lambda name, **kw: "/usr/local/bin/" + name)
    plist = plistlib.loads(installer.plist_text(config, executable, "desktop-linux"))
    arguments = plist["ProgramArguments"]
    assert arguments[:2] == [str(Path(sys.executable).resolve()), str(executable)]
    assert arguments[arguments.index("--compose-file") + 1] == str(compose)
    assert arguments.count("--compose-override") == 2
    assert arguments[-4:] == [
        "--compose-override",
        str(config.compose_overrides[1]),
        "--runtime-volume",
        "shuzi_cube-runtime",
    ]
    assert plist["Label"] == "com.shuzi.cube-deployer.shuzi"
    assert plist["KeepAlive"] is True
    assert plist["RunAtLoad"] is True
    assert plist["Umask"] == 0o077
    assert plist["StandardOutPath"] == str(config.state_dir / "stdout.log")
    assert plist["StandardErrorPath"] == str(config.state_dir / "stderr.log")
    assert "/usr/local/bin" in plist["EnvironmentVariables"]["PATH"].split(":")
    assert plist["EnvironmentVariables"]["DOCKER_CONTEXT"] == "desktop-linux"
    assert "/bin/sh" not in arguments
    assert "PRIVATE_SETTING" not in plist


def runtime_docker(installer, monkeypatch, compose_files, runtime, **changes):
    labels = {
        "com.docker.compose.project": "shuzi",
        "com.docker.compose.service": "cube",
        "com.docker.compose.project.config_files": ",".join(map(str, compose_files)),
    }
    mount = {
        "Type": "volume",
        "Name": "shuzi_cube-runtime",
        "Source": str(runtime),
        "Destination": "/runtime",
        "RW": True,
    }
    volume = {
        "Name": "shuzi_cube-runtime",
        "Mountpoint": str(runtime),
        "Labels": {
            "com.docker.compose.project": "shuzi",
            "com.docker.compose.volume": "cube-runtime",
        },
    }
    for key, value in changes.items():
        if key == "labels":
            labels.update(value)
        elif key == "volume":
            volume.update(value)
        else:
            mount[key] = value

    def docker(arguments, stage, **kwargs):
        assert stage == "inspect"
        if arguments[0] == "ps":
            return "cube-id\n"
        if arguments[:2] == ["volume", "inspect"]:
            return json.dumps(volume)
        assert arguments[0] == "inspect"
        return json.dumps(labels) + "\n" + json.dumps([mount])

    monkeypatch.setattr(installer, "docker", docker)


def test_docker_desktop_uses_verified_volume_when_mountpoint_is_not_on_host(
    installer, monkeypatch, tmp_path
):
    compose_files = (tmp_path / "compose.yml", tmp_path / "standalone.yml")
    runtime = tmp_path / "docker-vm" / "_data"
    runtime_docker(installer, monkeypatch, compose_files, runtime)
    assert installer.detect_runtime("shuzi", compose_files) == (
        runtime,
        "shuzi_cube-runtime",
    )


def test_accessible_linux_runtime_keeps_local_directory_mode(installer, monkeypatch, tmp_path):
    runtime = tmp_path / "runtime"
    runtime.mkdir()
    compose_files = (tmp_path / "compose.yml",)
    runtime_docker(installer, monkeypatch, compose_files, runtime)
    assert installer.detect_runtime("shuzi", compose_files) == (runtime, None)


@pytest.mark.parametrize(
    "changes",
    [
        {"Name": ""},
        {"RW": False},
        {"volume": {"Mountpoint": "/different/runtime"}},
        {"volume": {"Labels": {"com.docker.compose.project": "other"}}},
    ],
)
def test_runtime_detection_refuses_unverified_shared_volume(
    installer, monkeypatch, tmp_path, changes
):
    compose_files = (tmp_path / "compose.yml",)
    runtime_docker(installer, monkeypatch, compose_files, tmp_path / "docker-vm", **changes)
    with pytest.raises(installer.DeploymentError):
        installer.detect_runtime("shuzi", compose_files)


def test_runtime_detection_refuses_undeclared_standalone_override(installer, monkeypatch, tmp_path):
    compose_files = (tmp_path / "compose.yml", tmp_path / "standalone.yml")
    runtime_docker(installer, monkeypatch, compose_files, tmp_path / "docker-vm")
    with pytest.raises(installer.DeploymentError, match="Compose"):
        installer.detect_runtime("shuzi", compose_files[:1])


def test_macos_install_uses_current_user_launchagent_and_reloads_safely(
    installer, monkeypatch, tmp_path
):
    compose = tmp_path / "compose.yml"
    override = tmp_path / "standalone.yml"
    environment = tmp_path / "private.env"
    compose.write_text("services: {}\n")
    override.write_text("services: {}\n")
    environment.write_text('CUBE_AGENT_SECRET="' + "s" * 32 + '"\n')
    environment.chmod(0o600)
    runtime = tmp_path / "docker-vm" / "_data"
    runtime_docker(installer, monkeypatch, (compose, override), runtime)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.setattr(installer.platform, "system", lambda: "Darwin")

    uid = environment.stat().st_uid
    monkeypatch.setattr(installer.os, "geteuid", lambda: uid)
    monkeypatch.setattr(installer.os, "getuid", lambda: uid)
    monkeypatch.setattr(installer.shutil, "which", lambda name, **kw: "/usr/local/bin/" + name)
    monkeypatch.setattr(installer, "inspect_service", lambda *a, **kw: "cube:image")
    monkeypatch.setattr(installer, "request", lambda config: None)
    monkeypatch.setattr(installer, "local_docker_context", lambda: "desktop-linux")
    monkeypatch.setenv("DOCKER_CONTEXT", "desktop-linux")
    monkeypatch.setenv("PATH", installer.os.environ["PATH"])
    synchronized = []
    monkeypatch.setattr(installer, "synchronize_environment", synchronized.append)
    locks = []

    @contextmanager
    def lock(config):
        locks.append(config)
        yield

    monkeypatch.setattr(installer, "single_executor", lock)
    commands = []
    loaded = False

    def run(arguments, **kwargs):
        nonlocal loaded
        commands.append(arguments)
        assert arguments[0].endswith("launchctl")
        if arguments[1] == "bootstrap":
            loaded = True
        elif arguments[1] == "bootout":
            loaded = False
        return subprocess.CompletedProcess(arguments, 0 if loaded else 1)

    monkeypatch.setattr(installer.subprocess, "run", run)
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "install_cube_local_deployer.py",
            "--project",
            "shuzi",
            "--compose-file",
            str(compose),
            "--compose-override",
            str(override),
            "--env-file",
            str(environment),
            "--api-url",
            "http://127.0.0.1:8024/api/v1",
        ],
    )
    installer.main()
    installer.main()
    plist_path = tmp_path / "Library/LaunchAgents/com.shuzi.cube-deployer.shuzi.plist"
    plist = plistlib.loads(plist_path.read_bytes())
    target = f"gui/{uid}/com.shuzi.cube-deployer.shuzi"
    assert any(command[1:] == ["bootstrap", f"gui/{uid}", str(plist_path)] for command in commands)
    assert any(command[1:] == ["bootout", target] for command in commands)
    assert any(command[1:] == ["kickstart", "-k", target] for command in commands)
    assert commands[-1][1:] == ["print", target]
    executable = Path(plist["ProgramArguments"][1])
    assert executable.parent == compose.parent / ".shuzi-cube-deployer-shuzi"
    assert executable.is_file()
    assert executable.stat().st_mode & 0o777 == 0o600
    assert plist_path.stat().st_mode & 0o777 == 0o600
    assert len(synchronized) == len(locks) == 2
    assert synchronized[0].runtime_volume == "shuzi_cube-runtime"
    assert synchronized[0].compose_overrides == (override,)


def test_linux_install_still_requires_root_before_docker(installer, monkeypatch, tmp_path):
    monkeypatch.setattr(installer.platform, "system", lambda: "Linux")
    monkeypatch.setattr(installer.os, "geteuid", lambda: 503)
    monkeypatch.setattr(
        installer, "docker", lambda *a, **kw: pytest.fail("must fail before Docker")
    )
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "install_cube_local_deployer.py",
            "--project",
            "shuzi",
            "--compose-file",
            str(tmp_path / "compose.yml"),
            "--env-file",
            str(tmp_path / "private.env"),
        ],
    )
    with pytest.raises(SystemExit, match="2"):
        installer.main()


@pytest.mark.parametrize(
    "endpoint", ["tcp://127.0.0.1:2375", "ssh://remote", "unix://remote/docker.sock"]
)
def test_macos_context_refuses_remote_or_network_docker_endpoints(installer, monkeypatch, endpoint):
    def docker(arguments, stage, **kwargs):
        if arguments == ["context", "show"]:
            return "desktop-linux\n"
        assert arguments == ["context", "inspect", "--format", "{{json .}}", "desktop-linux"]
        return json.dumps({"Name": "desktop-linux", "Endpoints": {"docker": {"Host": endpoint}}})

    monkeypatch.setattr(installer, "docker", docker)
    with pytest.raises(installer.DeploymentError, match="本机"):
        installer.local_docker_context()


def test_macos_context_pins_current_local_unix_socket(installer, monkeypatch):
    def docker(arguments, stage, **kwargs):
        if arguments == ["context", "show"]:
            return "desktop-linux\n"
        assert arguments == ["context", "inspect", "--format", "{{json .}}", "desktop-linux"]
        return json.dumps(
            {
                "Name": "desktop-linux",
                "Endpoints": {"docker": {"Host": "unix:///Users/test/.docker/run/docker.sock"}},
            }
        )

    monkeypatch.setattr(installer, "docker", docker)
    assert installer.local_docker_context() == "desktop-linux"


def test_install_refuses_update_during_deployment_before_stopping_service(
    installer, monkeypatch, tmp_path
):
    compose = tmp_path / "compose.yml"
    environment = tmp_path / "private.env"
    compose.write_text("services: {}\n")
    environment.write_text('CUBE_AGENT_SECRET="' + "s" * 32 + '"\n')
    environment.chmod(0o600)
    runtime = tmp_path / "runtime"
    runtime.mkdir()
    runtime_docker(installer, monkeypatch, (compose,), runtime)
    monkeypatch.setattr(installer.platform, "system", lambda: "Darwin")
    monkeypatch.setattr(installer.os, "getuid", lambda: environment.stat().st_uid)
    monkeypatch.setattr(installer.shutil, "which", lambda *a, **kw: "/usr/local/bin/docker")
    monkeypatch.setattr(installer, "local_docker_context", lambda: "desktop-linux")
    monkeypatch.setenv("DOCKER_CONTEXT", "desktop-linux")
    monkeypatch.setenv("PATH", installer.os.environ["PATH"])
    monkeypatch.setattr(installer, "inspect_service", lambda *a, **kw: "cube:image")
    monkeypatch.setattr(installer, "request", lambda config: {"job_id": "in-progress"})
    monkeypatch.setattr(
        installer.subprocess, "run", lambda *a, **kw: pytest.fail("service must keep running")
    )
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "install_cube_local_deployer.py",
            "--project",
            "shuzi",
            "--compose-file",
            str(compose),
            "--env-file",
            str(environment),
            "--api-url",
            "http://127.0.0.1:8024/api/v1",
        ],
    )
    original = environment.read_bytes()
    with pytest.raises(installer.DeploymentError, match="正在部署"):
        installer.main()
    assert environment.read_bytes() == original
    assert not (tmp_path / ".shuzi-cube-deployer-shuzi/cube_local_deployer.py").exists()


def test_linux_install_preserves_systemd_stop_copy_reload_enable_and_verify(
    installer, monkeypatch, tmp_path
):
    compose = tmp_path / "compose.yml"
    environment = tmp_path / "private.env"
    compose.write_text("services: {}\n")
    environment.write_text('CUBE_AGENT_SECRET="' + "s" * 32 + '"\n')
    environment.chmod(0o600)
    runtime = tmp_path / "runtime"
    runtime.mkdir()
    runtime_docker(installer, monkeypatch, (compose,), runtime)
    unit_dir = tmp_path / "systemd"
    unit_dir.mkdir()
    unit_path = unit_dir / "shuzi-cube-deployer-shuzi.service"
    unit_path.write_text("old unit\n")
    monkeypatch.setattr(installer.platform, "system", lambda: "Linux")
    monkeypatch.setattr(installer.os, "geteuid", lambda: 0)

    monkeypatch.setattr(
        installer.Config, "validate", lambda config: config.state_dir.mkdir(mode=0o700)
    )
    monkeypatch.setattr(
        installer, "Path", lambda value: unit_dir if value == "/etc/systemd/system" else Path(value)
    )
    monkeypatch.setattr(installer.shutil, "which", lambda name: "/usr/bin/" + name)
    monkeypatch.setattr(installer, "inspect_service", lambda *a, **kw: "cube:image")
    monkeypatch.setattr(installer, "request", lambda config: None)
    synchronized = []
    monkeypatch.setattr(installer, "synchronize_environment", synchronized.append)
    commands = []
    monkeypatch.setattr(
        installer.subprocess, "run", lambda arguments, **kw: commands.append(arguments)
    )
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "install_cube_local_deployer.py",
            "--project",
            "shuzi",
            "--compose-file",
            str(compose),
            "--env-file",
            str(environment),
            "--api-url",
            "http://127.0.0.1:8024/api/v1",
        ],
    )
    installer.main()
    unit = unit_path.name
    assert [command[1:] for command in commands] == [
        ["stop", unit],
        ["daemon-reload"],
        ["enable", unit],
        ["restart", unit],
        ["is-active", "--quiet", unit],
    ]
    assert synchronized[0].runtime_volume is None
    assert synchronized[0].compose_overrides == ()
    assert unit_path.stat().st_mode & 0o777 == 0o644
    assert 'ExecStart="/usr/bin/python3"' in unit_path.read_text()
    assert (compose.parent / ".shuzi-cube-deployer-shuzi/cube_local_deployer.py").is_file()


@pytest.mark.parametrize(
    ("ports", "url"),
    [
        (
            [{"HostIp": "0.0.0.0", "HostPort": "8024"}, {"HostIp": "::", "HostPort": "8024"}],
            "http://127.0.0.1:8024",
        ),
        ([{"HostIp": "127.0.0.1", "HostPort": "8024"}], "http://127.0.0.1:8024"),
        ([{"HostIp": "10.0.0.240", "HostPort": "8024"}], "http://10.0.0.240:8024"),
        ([{"HostIp": "::1", "HostPort": "8024"}], None),
        ([], None),
    ],
)
def test_api_url_follows_the_address_the_api_is_published_on(installer, ports, url):
    assert installer.api_url_from_ports(ports) == url
