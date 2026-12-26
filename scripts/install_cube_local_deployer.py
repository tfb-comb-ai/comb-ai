"""为固定 Compose 项目安装宿主机部署服务；部署流水线与手动开发部署共用。"""

from __future__ import annotations

import argparse
import ipaddress
import json
import os
import platform
import plistlib
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

from cube_local_deployer import (
    Config,
    Deployer,
    DeploymentError,
    api_base,
    atomic_write,
    docker,
    inspect_service,
    persist_environment,
    request,
    safe_path,
    single_executor,
)


def synchronize_environment(config: Config) -> None:

    actual = inspect_service(config, "cube", include_version=True)
    assert isinstance(actual, tuple)
    image, version = actual
    plan = {"phase": "api", "version": version, "images": {"cube": image}}
    persist_environment(config, plan, frozen=Deployer(config).frozen_dependencies(plan))


def executor_arguments(config: Config, executable: Path, python: str) -> list[str]:
    args = [
        python,
        str(executable),
        "--api-url",
        config.api_url,
        "--project",
        config.project,
        "--compose-file",
        str(config.compose_file),
        "--env-file",
        str(config.env_file),
        "--runtime-dir",
        str(config.runtime_dir),
    ]
    for override in config.compose_overrides:
        args.extend(("--compose-override", str(override)))
    if config.runtime_volume:
        args.extend(("--runtime-volume", config.runtime_volume))
    return args


def unit_text(config: Config, executable: Path) -> str:
    def quote(value: object) -> str:

        return json.dumps(str(value).replace("%", "%%"), ensure_ascii=False)

    args = executor_arguments(config, executable, "/usr/bin/python3")
    return (
        "[Unit]\nDescription=Cube deployment executor (" + config.project + ")\n"
        "After=network-online.target docker.service\nRequires=docker.service\n\n"
        "[Service]\nType=simple\nExecStart=" + " ".join(map(quote, args)) + "\n"
        "Restart=always\nRestartSec=5\nUMask=0077\nNoNewPrivileges=true\n"
        "PrivateTmp=true\n\n[Install]\nWantedBy=multi-user.target\n"
    )


def launchagent_path() -> str:

    return ":".join(
        (
            "/usr/local/bin",
            "/opt/homebrew/bin",
            str(Path.home() / ".docker/bin"),
            "/Applications/Docker.app/Contents/Resources/bin",
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
        )
    )


def local_docker_context() -> str:
    context = docker(["context", "show"], "inspect").strip()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", context):
        raise DeploymentError("无法确定本机 Docker context")
    try:
        metadata = json.loads(
            docker(["context", "inspect", "--format", "{{json .}}", context], "inspect")
        )
        endpoint = urlsplit(metadata["Endpoints"]["docker"]["Host"])
        if (
            metadata.get("Name") != context
            or endpoint.scheme != "unix"
            or endpoint.netloc
            or not Path(endpoint.path).is_absolute()
            or ".." in Path(endpoint.path).parts
            or endpoint.query
            or endpoint.fragment
        ):
            raise DeploymentError("macOS 执行器只能连接本机 Docker Unix socket")
        return context
    except (ValueError, TypeError, KeyError, AttributeError) as exc:
        raise DeploymentError("无法验证本机 Docker context") from exc


def plist_text(config: Config, executable: Path, docker_context: str) -> bytes:
    return plistlib.dumps(
        {
            "Label": "com.shuzi.cube-deployer." + config.project,
            "ProgramArguments": executor_arguments(
                config, executable, str(Path(sys.executable).resolve())
            ),
            "WorkingDirectory": str(config.compose_file.parent),
            "EnvironmentVariables": {
                "PATH": launchagent_path(),
                "DOCKER_CONTEXT": docker_context,
            },
            "KeepAlive": True,
            "RunAtLoad": True,
            "ThrottleInterval": 5,
            "Umask": 0o077,
            "StandardOutPath": str(config.state_dir / "stdout.log"),
            "StandardErrorPath": str(config.state_dir / "stderr.log"),
        }
    )


def detect_runtime(
    project: str, compose_files: tuple[Path, ...]
) -> tuple[Path, str | None]:
    ids = docker(
        [
            "ps",
            "--all",
            "--filter",
            f"label=com.docker.compose.project={project}",
            "--filter",
            "label=com.docker.compose.service=cube",
            "--format",
            "{{.ID}}",
        ],
        "inspect",
    ).split()
    if len(ids) != 1 or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", ids[0]):
        raise DeploymentError("固定项目必须已有唯一 Cube 容器")
    try:
        output = docker(
            [
                "inspect",
                "--format",
                "{{json .Config.Labels}}\n{{json .Mounts}}",
                ids[0],
            ],
            "inspect",
        ).splitlines()
        labels, mounts = (json.loads(line) for line in output)
        configured = tuple(str(path) for path in compose_files)
        actual = tuple(
            labels.get("com.docker.compose.project.config_files", "").split(",")
        )
        state_dir = compose_files[0].parent / f".shuzi-cube-deployer-{project}"
        if len(actual) == len(configured) + 1:
            overlay = Path(actual[-1])
            if overlay.parent == state_dir and (
                overlay.name == "deployer-compose.json"
                or re.fullmatch(
                    r"\.deployer-compose-[A-Za-z0-9_-]+\.json", overlay.name
                )
            ):
                actual = actual[:-1]
        if (
            labels.get("com.docker.compose.project") != project
            or labels.get("com.docker.compose.service") != "cube"
            or actual != configured
        ):
            raise DeploymentError("Docker 项目或 Compose 文件顺序与配置不匹配")
        runtime = [item for item in mounts if item.get("Destination") == "/runtime"]
        if len(runtime) != 1 or runtime[0].get("RW") is not True:
            raise DeploymentError(
                "Cube 缺少唯一可写的共享运行卷；先更新 Compose 并启动代理"
            )
        mount = runtime[0]
        source = Path(mount["Source"])
        if not source.is_absolute() or ".." in source.parts:
            raise DeploymentError("共享运行卷路径无效")
        try:
            local = safe_path(source, directory=True)
        except DeploymentError:
            local = None
        if local is not None and os.access(local, os.R_OK | os.W_OK | os.X_OK):
            return local, None

        name = mount.get("Name", "")
        if mount.get("Type") != "volume" or not re.fullmatch(
            r"[A-Za-z0-9][A-Za-z0-9_.-]*", name
        ):
            raise DeploymentError("宿主不可访问运行目录，且 Docker 未提供有效命名卷")
        volume = json.loads(
            docker(["volume", "inspect", "--format", "{{json .}}", name], "inspect")
        )
        volume_labels = volume.get("Labels") or {}
        if (
            volume.get("Name") != name
            or volume.get("Mountpoint") != str(source)
            or volume_labels.get("com.docker.compose.project") != project
            or volume_labels.get("com.docker.compose.volume") != "cube-runtime"
        ):
            raise DeploymentError("Docker 运行卷名称、路径或项目标签与配置不匹配")
        return source, name
    except (ValueError, TypeError, KeyError, AttributeError) as exc:
        raise DeploymentError("无法验证固定项目的 Docker 运行卷配置") from exc


def install_launchagent(config: Config, docker_context: str) -> str:
    label = "com.shuzi.cube-deployer." + config.project
    domain = f"gui/{os.getuid()}"
    target = domain + "/" + label
    launchctl = shutil.which("launchctl") or "/bin/launchctl"
    directory = Path.home() / "Library/LaunchAgents"
    directory.mkdir(parents=True, exist_ok=True)
    safe_path(directory, directory=True)
    if directory.stat().st_uid != os.geteuid():
        raise DeploymentError("LaunchAgents 目录须属于当前用户")
    plist_path = directory / (label + ".plist")
    loaded = subprocess.run(
        [launchctl, "print", target], check=False, capture_output=True
    )
    if loaded.returncode == 0:
        subprocess.run([launchctl, "bootout", target], check=True)
    executable = config.state_dir / "cube_local_deployer.py"
    with single_executor(config):
        synchronize_environment(config)
        atomic_write(
            executable, Path(__file__).with_name("cube_local_deployer.py").read_bytes()
        )
        atomic_write(plist_path, plist_text(config, executable, docker_context))
    subprocess.run([launchctl, "bootstrap", domain, str(plist_path)], check=True)
    subprocess.run([launchctl, "kickstart", "-k", target], check=True)
    subprocess.run([launchctl, "print", target], check=True, capture_output=True)
    return label


def api_url_from_ports(ports: list[dict]) -> str | None:







    for item in ports:
        if item.get("HostIp") in ("127.0.0.1", "0.0.0.0"):
            return f"http://127.0.0.1:{item['HostPort']}"
    for item in ports:
        host = item.get("HostIp") or ""
        try:
            if ipaddress.ip_address(host).version == 4:
                return f"http://{host}:{item['HostPort']}"
        except ValueError:
            continue
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--compose-file", type=Path, required=True)
    parser.add_argument("--compose-override", type=Path, action="append", default=[])
    parser.add_argument("--env-file", type=Path, required=True)
    parser.add_argument("--api-url")
    args = parser.parse_args()
    operating_system = platform.system()
    docker_context = ""
    if operating_system not in ("Linux", "Darwin"):
        parser.error("宿主服务仅支持 Linux/systemd 或 macOS/LaunchAgent")
    if operating_system == "Linux" and os.geteuid() != 0:
        parser.error("安装 systemd 服务需要宿主机 root 权限")
    if operating_system == "Darwin":
        if os.geteuid() == 0 or os.getuid() != os.geteuid():
            parser.error("macOS LaunchAgent 须以当前登录用户安装，请不要使用 sudo")
        path = launchagent_path()
        if not shutil.which("docker", path=path):
            parser.error("未找到 Docker Desktop CLI，请先安装并启动 Docker Desktop")
        os.environ["PATH"] = path
        docker_context = local_docker_context()
        os.environ["DOCKER_CONTEXT"] = docker_context
    compose_file = safe_path(args.compose_file)
    compose_overrides = tuple(safe_path(path) for path in args.compose_override)
    runtime, runtime_volume = detect_runtime(
        args.project, (compose_file, *compose_overrides)
    )
    url = args.api_url
    if not url:
        ids = docker(
            [
                "ps",
                "--filter",
                f"label=com.docker.compose.project={args.project}",
                "--filter",
                "label=com.docker.compose.service=api",
                "--format",
                "{{.ID}}",
            ],
            "inspect",
        ).split()
        if len(ids) != 1:
            parser.error("无法确定同项目 API，请显式提供 --api-url")
        ports = (
            json.loads(
                docker(
                    [
                        "inspect",
                        "--format",
                        "{{json .NetworkSettings.Ports}}",
                        ids[0],
                    ],
                    "inspect",
                )
            ).get("8000/tcp")
            or []
        )
        url = api_url_from_ports(ports)
        if not url:
            parser.error("API 没有 IPv4 本机发布端口，请显式提供 --api-url")
    config = Config(
        api_base(url),
        args.project,
        compose_file,
        safe_path(args.env_file),
        runtime,
        compose_overrides=compose_overrides,
        runtime_volume=runtime_volume,
    )
    config.validate()
    for service in ("cube", "cube-refresh-worker", "cubestore"):
        inspect_service(config, service)
    if request(config) is not None:
        raise DeploymentError("当前 Cube 正在部署或回退，请等待结束后更新宿主服务")
    if operating_system == "Darwin":
        label = install_launchagent(config, docker_context)
        print("已安装并启动 " + label + "；页面能力状态以代理新鲜心跳为准")
        return
    unit = "shuzi-cube-deployer-" + config.project + ".service"
    unit_path = Path("/etc/systemd/system") / unit
    systemctl = shutil.which("systemctl") or "/usr/bin/systemctl"
    if unit_path.exists():
        subprocess.run([systemctl, "stop", unit], check=True)

    executable = config.state_dir / "cube_local_deployer.py"
    with single_executor(config):
        synchronize_environment(config)
        atomic_write(
            executable, Path(__file__).with_name("cube_local_deployer.py").read_bytes()
        )
        atomic_write(unit_path, unit_text(config, executable).encode(), 0o644)
    subprocess.run([systemctl, "daemon-reload"], check=True)
    subprocess.run([systemctl, "enable", unit], check=True)
    subprocess.run([systemctl, "restart", unit], check=True)
    subprocess.run([systemctl, "is-active", "--quiet", unit], check=True)
    print("已安装并启动 " + unit + "；页面能力状态以代理新鲜心跳为准")


if __name__ == "__main__":
    main()
