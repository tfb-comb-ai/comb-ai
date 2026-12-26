









from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
import re
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

SERVICES = ("cube", "cube-refresh-worker", "cubestore")
PHASES = {"api": ("cube",), "dependencies": ("cube-refresh-worker", "cubestore")}
VARIABLES = {
    "cube": ("CUBE_IMAGE", "CUBE_VERSION"),
    "cube-refresh-worker": ("CUBE_REFRESH_IMAGE", "CUBE_REFRESH_VERSION"),
    "cubestore": ("CUBESTORE_IMAGE", "CUBESTORE_VERSION"),
}
VERSION = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+$")
IMAGE = re.compile(r"^[a-z0-9][a-z0-9._:/-]*@sha256:[0-9a-f]{64}$")
PROJECT = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
VOLUME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$")
ENV_LINE = re.compile(rb"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=.*$")

REGISTRY = re.compile(r"^[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?(/[a-z0-9][a-z0-9._-]*)*$")



DEFAULT_MIRRORS = ("docker.1ms.run", "docker.m.daocloud.io", "dockerproxy.net", "docker.1panel.live")
INSPECT = "{{json .Config.Labels}}\n{{json .Mounts}}\n{{json .Config.Image}}\n{{json .State.Running}}"
VERSION_INSPECT = (
    '{{range .Config.Env}}{{if eq (printf "%.19s" .) "SHUZI_CUBE_VERSION="}}'
    "{{json .}}{{end}}{{end}}"
)
VOLUME_INSPECT = "{{json .Name}}\n{{json .Mountpoint}}\n{{json .Labels}}"

HEARTBEAT_SCRIPT = r"""
const fs = require('node:fs');
const crypto = require('node:crypto');
const root = '/runtime';
const target = root + '/deployer.running';
const check = () => {
  let item;
  try { item = fs.lstatSync(target); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (!item.isFile() || item.isSymbolicLink()) throw new Error('unsafe heartbeat');
};
if (!fs.lstatSync(root).isDirectory()) throw new Error('unsafe runtime');
check();
if (process.argv[1] === undefined) {
  try { fs.unlinkSync(target); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
} else {
  const value = JSON.parse(process.argv[1]);
  if (Object.keys(value).sort().join(',') !== 'started_at,updated_at' ||
      Object.values(value).some(item => typeof item !== 'string' || !Number.isFinite(Date.parse(item)))) {
    throw new Error('invalid heartbeat');
  }
  const temporary = root + '/.deployer-' + crypto.randomBytes(16).toString('hex');
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT |
      fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o644);
    fs.writeFileSync(descriptor, JSON.stringify(value));
    fs.fsyncSync(descriptor);
    fs.fchmodSync(descriptor, 0o644);
    fs.closeSync(descriptor);
    descriptor = undefined;
    check();
    fs.renameSync(temporary, target);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    try { fs.unlinkSync(temporary); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
"""


class DeploymentError(Exception):
    ...


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def safe_path(path: Path, *, directory: bool = False) -> Path:
    if path.is_symlink():
        raise DeploymentError("部署路径不能是符号链接")
    try:
        resolved = path.resolve(strict=True)
    except OSError as exc:
        raise DeploymentError("部署路径不存在或无法读取") from exc
    if not (resolved.is_dir() if directory else resolved.is_file()):
        raise DeploymentError("部署路径类型不正确")
    return resolved


def agent_secret(path: Path) -> str:
    safe_path(path)
    if stat.S_IMODE(path.stat().st_mode) != 0o600:
        raise DeploymentError("私有环境文件权限必须是 0600")
    values: dict[str, str] = {}
    try:
        for line in path.read_text().splitlines():
            match = ENV_LINE.match(line.encode())
            if not match:
                continue
            key = match.group(1).decode()
            if key not in ("CUBE_AGENT_SECRET", "SHUZI_AGENT_SECRET"):
                continue
            value = line.split("=", 1)[1].strip()
            if value.startswith('"') and value.endswith('"'):
                value = str(json.loads(value)).replace("$$", "$")
            elif value.startswith("'") and value.endswith("'"):
                value = value[1:-1]
            else:
                value = value.split(" #", 1)[0].strip()
            values[key] = value
    except (OSError, UnicodeError, ValueError) as exc:
        raise DeploymentError("无法读取私有代理身份配置") from exc
    candidates = {value for value in values.values() if value}
    if len(candidates) != 1:
        raise DeploymentError("需要唯一且一致的本机代理密钥，不能使用模型密钥")
    secret = candidates.pop()
    if len(secret.encode()) < 32 or any(char in secret for char in "\r\n\0"):
        raise DeploymentError("本机代理密钥格式无效")
    return secret


def api_base(value: str) -> str:
    parsed = urlsplit(value)
    if (
        parsed.scheme not in ("http", "https")
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path.rstrip("/") not in ("", "/api/v1")
    ):
        raise DeploymentError("平台 API 地址必须是明确的 HTTP(S) API 根地址")
    return value.rstrip("/") + ("/api/v1" if not parsed.path.rstrip("/") else "")


@dataclass(frozen=True)
class Config:
    api_url: str
    project: str
    compose_file: Path
    env_file: Path
    runtime_dir: Path
    compose_overrides: tuple[Path, ...] = ()
    runtime_volume: str | None = None

    @property
    def state_dir(self) -> Path:
        return self.compose_file.parent / f".shuzi-cube-deployer-{self.project}"

    def validate(self) -> None:
        if not PROJECT.fullmatch(self.project):
            raise DeploymentError("Compose 项目名无效")
        safe_path(self.compose_file)
        safe_path(self.env_file)
        for override in self.compose_overrides:
            safe_path(override)
        if self.runtime_volume is None:
            safe_path(self.runtime_dir, directory=True)
        elif (
            not VOLUME.fullmatch(self.runtime_volume)
            or not self.runtime_dir.is_absolute()
            or ".." in self.runtime_dir.parts
            or self.runtime_dir == Path("/")
        ):
            raise DeploymentError("Docker 运行卷名称或来源路径无效")
        agent_secret(self.env_file)
        if any(
            path.is_relative_to(self.runtime_dir)
            for path in (
                self.compose_file,
                self.env_file,
                *self.compose_overrides,
                self.state_dir,
            )
        ):
            raise DeploymentError("Compose 和私有环境配置必须位于共享运行卷之外")
        if self.state_dir.is_symlink():
            raise DeploymentError("私有部署目录不能是符号链接")
        with suppress(FileExistsError):
            self.state_dir.mkdir(mode=0o700)
        metadata = self.state_dir.stat()
        if (
            not stat.S_ISDIR(metadata.st_mode)
            or metadata.st_uid != os.geteuid()
            or stat.S_IMODE(metadata.st_mode) != 0o700
        ):
            raise DeploymentError("私有部署目录必须为执行器所有且权限为 0700")


def env_value(path: Path, key: str) -> str:

    if not path.is_file():
        return ""
    for line in path.read_text(errors="replace").splitlines():
        name, sep, value = line.strip().removeprefix("export ").partition("=")
        if sep and name.strip() == key:
            return value.strip().strip('"').strip("'")
    return ""


def image_mirrors(env_file: Path) -> tuple[str, ...]:

    configured = env_value(env_file, "CUBE_IMAGE_MIRRORS")
    if not configured:
        return DEFAULT_MIRRORS
    return tuple(
        host.strip().rstrip("/")
        for host in configured.split(",")
        if REGISTRY.fullmatch(host.strip().rstrip("/"))
    )


def pull_sources(image: str, registry: str, mirrors: tuple[str, ...]) -> list[str]:



    canonical = "cubejs/" + image.rsplit("cubejs/", 1)[-1]
    hosts = [registry.rstrip("/")] if registry and REGISTRY.fullmatch(registry.rstrip("/")) else []
    sources = [f"{host}/{canonical}" for host in [*hosts, *mirrors]]

    sources += [image, f"docker.io/{canonical}"]
    return list(dict.fromkeys(sources))


def same_image(left: str, right: str) -> bool:



    def key(image: str) -> tuple[str, str]:
        name, _, digest = image.partition("@")
        return name.rsplit("cubejs/", 1)[-1], digest

    return bool(left) and "@sha256:" in left and key(left) == key(right)


def valid_image(image: Any, service: str, version: str) -> bool:
    if not isinstance(image, str) or not IMAGE.fullmatch(image) or "://" in image:
        return False
    repository = "cubejs/cubestore" if service == "cubestore" else "cubejs/cube"
    tag = f"v{version}" + ("" if service == "cubestore" else "-jdk")
    name = f"{repository}:{tag}"
    before = image.split("@", 1)[0]
    return before == name or before.endswith("/" + name)


def validate_plan(body: Any) -> dict[str, Any] | None:
    if body is None:
        return None
    if not isinstance(body, dict):
        raise DeploymentError("本机部署计划格式无效")
    try:
        UUID(body["job_id"])
    except (KeyError, ValueError, TypeError, AttributeError) as exc:
        raise DeploymentError("本机部署计划的任务编号无效") from exc
    version, phase, images = body.get("version"), body.get("phase"), body.get("images")
    if (
        not isinstance(version, str)
        or not VERSION.fullmatch(version)
        or not isinstance(phase, str)
        or phase not in PHASES
    ):
        raise DeploymentError("本机部署计划的阶段或版本无效")
    if not isinstance(images, dict) or set(images) != set(SERVICES):
        raise DeploymentError("本机部署计划只能包含 Cube 固定服务")
    if any(not valid_image(images[name], name, version) for name in SERVICES):
        raise DeploymentError("本机部署镜像必须匹配服务、版本并按 sha256 固定")
    if images["cube"] != images["cube-refresh-worker"]:
        raise DeploymentError("Cube API 与刷新进程必须使用相同的固定镜像")
    return body


def plan_fingerprint(plan: dict[str, Any] | None) -> str:
    return hashlib.sha256(json.dumps(plan, sort_keys=True).encode()).hexdigest()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_: Any, **__: Any) -> None:
        return None


def request(
    config: Config, suffix: str = "", body: dict[str, Any] | None = None
) -> Any:
    headers = {"X-Shuzi-Agent-Secret": agent_secret(config.env_file)}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    outgoing = urllib.request.Request(
        config.api_url + "/internal/cube/local-deployment" + suffix,
        data=data,
        headers=headers,
    )
    try:
        with urllib.request.build_opener(
            urllib.request.ProxyHandler({}), NoRedirect()
        ).open(outgoing, timeout=10) as response:
            if body is not None:
                return None
            raw = response.read(65537)
            if len(raw) > 65536:
                raise DeploymentError("本机部署计划响应过大")
            return json.loads(raw)
    except urllib.error.HTTPError as exc:
        raise DeploymentError(
            f"平台部署请求失败（HTTP {exc.code}），未跟随重定向"
        ) from exc
    except (OSError, ValueError, urllib.error.URLError) as exc:
        raise DeploymentError(f"平台部署请求失败（{type(exc).__name__}）") from exc


def docker(arguments: list[str], stage: str, *, timeout: int = 30) -> str:
    try:
        result = subprocess.run(
            ["docker", *arguments],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise DeploymentError(f"docker {stage} 超时") from exc
    except OSError as exc:
        raise DeploymentError(
            f"无法执行 docker {stage}（{type(exc).__name__}）"
        ) from exc
    if result.returncode:
        raise DeploymentError(f"docker {stage} 失败（退出码 {result.returncode}）")
    return result.stdout


def inspect_service(
    config: Config,
    service: str,
    *,
    include_version: bool = False,
    require_running: bool = False,
    container_id: bool = False,
) -> str | tuple[str, str]:
    ids = docker(
        [
            "ps",
            "--all",
            "--filter",
            f"label=com.docker.compose.project={config.project}",
            "--filter",
            f"label=com.docker.compose.service={service}",
            "--format",
            "{{.ID}}",
        ],
        "inspect",
    ).split()
    if len(ids) != 1 or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", ids[0]):
        raise DeploymentError("固定项目的 Cube 服务缺失或实例数量异常")
    try:
        output = docker(
            [
                "inspect",
                "--format",
                INSPECT + ("\n" + VERSION_INSPECT if include_version else ""),
                ids[0],
            ],
            "inspect",
        ).splitlines()
        labels, mounts, image, _running = [json.loads(line) for line in output[:4]]
        compose_files = labels.get("com.docker.compose.project.config_files", "").split(
            ","
        )
        expected_files = [str(config.compose_file), *map(str, config.compose_overrides)]
        trailing = compose_files[len(expected_files) :]
        own_overlay = (
            len(trailing) == 1
            and Path(trailing[0]).parent == config.state_dir
            and (
                Path(trailing[0]).name == "deployer-compose.json"
                or re.fullmatch(
                    r"\.deployer-compose-[A-Za-z0-9_-]+\.json", Path(trailing[0]).name
                )
            )
        )
        runtime = [item for item in mounts if item.get("Destination") == "/runtime"]
        if config.runtime_volume is None:
            matching_runtime = (
                len(runtime) == 1
                and Path(runtime[0].get("Source", "")).resolve() == config.runtime_dir
            )
        else:
            matching_runtime = (
                len(runtime) == 1
                and runtime[0].get("Type") == "volume"
                and runtime[0].get("Name") == config.runtime_volume
                and runtime[0].get("Source") == str(config.runtime_dir)
                and (service != "cube-agent" or runtime[0].get("RW") is True)
            )
        if (
            labels.get("com.docker.compose.project") != config.project
            or labels.get("com.docker.compose.service") != service
            or compose_files[: len(expected_files)] != expected_files
            or (trailing and not own_overlay)
            or not matching_runtime
        ):
            raise DeploymentError("Docker 项目、Compose 路径或运行卷与配置不匹配")
        if not isinstance(image, str):
            raise DeploymentError("Docker 未提供当前服务镜像")
        if not include_version:
            value = ids[0] if container_id else image
            return value if not require_running or _running is True else ""
        value = json.loads(output[4]) if len(output) > 4 and output[4] else ""
        version = (
            value.removeprefix("SHUZI_CUBE_VERSION=") if isinstance(value, str) else ""
        )
        if not VERSION.fullmatch(version):
            raise DeploymentError("副服务未声明真实运行版本，不能推测其版本或提前升级")
        return image, version
    except (ValueError, TypeError, AttributeError) as exc:
        raise DeploymentError("无法验证固定项目的 Docker 运行配置") from exc


def atomic_write(
    path: Path, data: bytes, mode: int = 0o600, *, owner: tuple[int, int] | None = None
) -> None:
    if path.is_symlink():
        raise DeploymentError("拒绝写入符号链接部署状态")
    descriptor, temporary = tempfile.mkstemp(prefix=".deployer-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
            if owner is not None:
                os.fchown(handle.fileno(), *owner)
            os.fchmod(handle.fileno(), mode)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def read_state(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    if path.is_symlink():
        raise DeploymentError("部署状态不能是符号链接")
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(descriptor, "rb") as handle:
            metadata = os.fstat(handle.fileno())
            if (
                not stat.S_ISREG(metadata.st_mode)
                or metadata.st_uid != os.geteuid()
                or stat.S_IMODE(metadata.st_mode) & 0o077
            ):
                raise DeploymentError("部署状态必须为执行器所有的私有普通文件")
            raw = handle.read(1024 * 1024 + 1)
            if len(raw) > 1024 * 1024:
                raise DeploymentError("部署状态文件过大")
        body = json.loads(raw)
        if not isinstance(body, dict):
            raise TypeError
        return body
    except (OSError, ValueError, TypeError) as exc:
        raise DeploymentError("本机部署状态无法读取") from exc


def persist_environment(
    config: Config,
    plan: dict[str, Any],
    *,
    frozen: dict[str, str] | None = None,
    images: dict[str, str] | None = None,
) -> None:
    safe_path(config.env_file)
    original = config.env_file.read_bytes()
    metadata = config.env_file.stat()
    desired = dict(frozen or {})
    for service in PHASES[plan["phase"]]:
        image_var, version_var = VARIABLES[service]
        desired[image_var] = (images or plan["images"])[service]
        desired[version_var] = plan["version"]
    replaced = set()
    result = []
    for line in original.splitlines(keepends=True):
        match = ENV_LINE.match(line.rstrip(b"\r\n"))
        key = match.group(1).decode() if match else ""
        if key not in desired:
            result.append(line)
            continue
        newline = b"\r\n" if line.endswith(b"\r\n") else b"\n"
        result.append(f'{key}="{desired[key]}"'.encode() + newline)
        replaced.add(key)
    content = b"".join(result)
    if content and not content.endswith(b"\n"):
        content += b"\n"
    for key, value in desired.items():
        if key not in replaced:
            content += f'{key}="{value}"\n'.encode()
    if content == original:
        return
    atomic_write(
        config.env_file,
        content,
        stat.S_IMODE(metadata.st_mode),
        owner=(metadata.st_uid, metadata.st_gid),
    )


class Deployer:
    def __init__(self, config: Config) -> None:
        self.config = config
        self.started_at = utc_now()
        self.connected = False
        self.stop = threading.Event()
        self.heartbeat_lock = threading.Lock()

    def heartbeat(self) -> None:
        with self.heartbeat_lock:
            if self.stop.is_set():
                return
            self.config.validate()
            inspect_service(self.config, "cube")
            data = json.dumps({"started_at": self.started_at, "updated_at": utc_now()})
            if self.config.runtime_volume is None:
                atomic_write(
                    self.config.runtime_dir / "deployer.running", data.encode(), 0o644
                )
            else:
                self.volume_heartbeat(data)

    def volume_heartbeat(self, data: str | None = None) -> None:
        try:
            name, source, labels = [
                json.loads(line)
                for line in docker(
                    [
                        "volume",
                        "inspect",
                        "--format",
                        VOLUME_INSPECT,
                        str(self.config.runtime_volume),
                    ],
                    "inspect",
                ).splitlines()
            ]
        except (ValueError, TypeError) as exc:
            raise DeploymentError("无法验证 Docker 运行卷") from exc
        if (
            name != self.config.runtime_volume
            or source != str(self.config.runtime_dir)
            or not isinstance(labels, dict)
            or labels.get("com.docker.compose.project") != self.config.project
            or labels.get("com.docker.compose.volume") != "cube-runtime"
        ):
            raise DeploymentError("Docker 运行卷不属于固定项目或来源不匹配")
        container = inspect_service(
            self.config, "cube-agent", require_running=True, container_id=True
        )
        if not container or not isinstance(container, str):
            raise DeploymentError("固定项目的配置代理未运行，无法写入部署心跳")
        docker(
            [
                "exec",
                container,
                "node",
                "-e",
                HEARTBEAT_SCRIPT,
                *([] if data is None else [data]),
            ],
            "heartbeat",
        )

    def clear_heartbeat(self) -> None:
        with self.heartbeat_lock:
            if self.config.runtime_volume is None:
                path = self.config.runtime_dir / "deployer.running"
                if path.is_symlink():
                    raise DeploymentError("拒绝清理符号链接部署状态")
                with suppress(FileNotFoundError):
                    path.unlink()
            else:
                self.volume_heartbeat()

    def heartbeat_loop(self) -> None:
        while not self.stop.wait(5):
            if self.connected:
                try:
                    self.heartbeat()
                except (DeploymentError, OSError):
                    self.connected = False
                    with suppress(DeploymentError, OSError):
                        self.clear_heartbeat()

    def note(self, plan: dict[str, Any], message: str, level: str = "info") -> None:

        with suppress(DeploymentError, OSError):
            request(
                self.config,
                "/log",
                {
                    "job_id": plan["job_id"],
                    "phase": plan["phase"],
                    "level": level,
                    "message": message[:400],
                },
            )

    @contextmanager
    def progress(self, plan: dict[str, Any], what: str) -> Iterator[None]:


        started = time.monotonic()
        finished = threading.Event()

        def elapsed() -> int:
            return int(time.monotonic() - started)

        def ticker() -> None:
            while not finished.wait(15):
                self.note(plan, f"{what}：进行中，已 {elapsed()} 秒")

        self.note(plan, f"开始{what}")
        thread = threading.Thread(target=ticker, daemon=True)
        thread.start()
        try:
            yield
        except DeploymentError as exc:
            self.note(plan, f"{what}：失败，{exc}", "error")
            raise
        else:
            self.note(plan, f"{what}：完成，用时 {elapsed()} 秒")
        finally:
            finished.set()
            thread.join(timeout=1)

    def frozen_dependencies(self, plan: dict[str, Any]) -> dict[str, str]:
        if plan["phase"] != "api":
            return {}
        frozen: dict[str, str] = {}
        for service in PHASES["dependencies"]:
            observed = inspect_service(self.config, service, include_version=True)
            assert isinstance(observed, tuple)
            image, version = observed
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/@-]*", image):
                raise DeploymentError("副服务当前镜像格式无法安全保留")
            image_var, version_var = VARIABLES[service]
            frozen[image_var], frozen[version_var] = image, version
        return frozen

    def apply(self, plan: dict[str, Any]) -> None:
        selected = PHASES[plan["phase"]]
        names = "、".join(selected)

        self.note(
            plan,
            "目标镜像："
            + "；".join(
                f"{name} {plan['images'][name].split('@')[0]}" for name in selected
            ),
        )
        if all(
            same_image(
                str(inspect_service(self.config, name, require_running=True)),
                plan["images"][name],
            )
            for name in selected
        ):
            self.note(plan, f"{names} 已经在跑目标镜像，不用拉取和重启")
            self.confirm_plan(plan)
            persist_environment(
                self.config, plan, frozen=self.frozen_dependencies(plan)
            )
            return
        overlay_path = self.config.state_dir / "deployer-compose.json"
        previous = read_state(overlay_path)
        overlay: dict[str, dict[str, Any]] = {"services": {}}
        for service, item in previous.get("services", {}).items():
            if (
                service not in SERVICES
                or not isinstance(item, dict)
                or set(item) != {"image", "environment"}
                or not isinstance(item.get("environment"), dict)
                or set(item["environment"]) != {"SHUZI_CUBE_VERSION"}
                or not isinstance(item["environment"]["SHUZI_CUBE_VERSION"], str)
                or not VERSION.fullmatch(item["environment"]["SHUZI_CUBE_VERSION"])
                or not valid_image(
                    item["image"], service, item["environment"]["SHUZI_CUBE_VERSION"]
                )
            ):
                raise DeploymentError("已有 Compose 覆盖文件包含未授权内容")
            overlay["services"][service] = item

        with self.progress(plan, f"准备镜像（{names}）"):
            resolved = self.resolve_images(plan, selected)
        images = resolved or {name: plan["images"][name] for name in SERVICES}
        for service in selected:
            overlay["services"][service] = {
                "image": images[service],
                "environment": {"SHUZI_CUBE_VERSION": plan["version"]},
            }
        descriptor, temporary = tempfile.mkstemp(
            prefix=".deployer-compose-", suffix=".json", dir=self.config.state_dir
        )
        try:
            with os.fdopen(descriptor, "w") as handle:
                json.dump(overlay, handle)
            prefix = [
                "compose",
                "--project-name",
                self.config.project,
                "--env-file",
                str(self.config.env_file),
                "-f",
                str(self.config.compose_file),
            ]
            for override in self.config.compose_overrides:
                prefix.extend(["-f", str(override)])
            prefix.extend(["-f", temporary])
            policy = ["--policy", "missing"] if self.config.runtime_volume else []
            if resolved is None:
                with self.progress(plan, f"拉取镜像（{names}）"):
                    docker([*prefix, "pull", *policy, *selected], "pull", timeout=600)


            self.confirm_plan(plan)
            frozen = self.frozen_dependencies(plan)
            with self.progress(plan, f"启动 {names}"):
                docker(
                    [*prefix, "up", "-d", "--no-deps", "--pull", "never", *selected],
                    "up",
                    timeout=120,
                )
            persist_environment(self.config, plan, frozen=frozen, images=images)
            self.note(plan, "镜像摘要与版本已写回环境文件，下次重启不会退回旧镜像")
            atomic_write(overlay_path, json.dumps(overlay).encode())
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)

    def resolve_images(self, plan: dict[str, Any], selected: tuple[str, ...]) -> dict[str, str] | None:







        registry = (
            env_value(self.config.env_file, "CUBE_IMAGE_REGISTRY")
            or env_value(self.config.env_file, "IMAGE_REGISTRY")
        ).rstrip("/")
        if not registry and not env_value(self.config.env_file, "CUBE_IMAGE_MIRRORS"):
            return None
        mirrors = image_mirrors(self.config.env_file)
        images = {name: plan["images"][name] for name in SERVICES}
        for name in selected:
            sources = [
                source
                for source in pull_sources(images[name], registry, mirrors)
                if valid_image(source, name, plan["version"])
            ]
            found = next((s for s in sources if self.present(s)), None)
            for source in sources if found is None else []:
                try:
                    docker(["pull", "-q", source], "pull", timeout=600)
                except DeploymentError:
                    self.note(plan, f"{source.split('/', 1)[0]} 拉不到 {name} 的镜像，换下一个")
                    continue
                found = source
                break
            if found is None:
                raise DeploymentError(f"{name} 的镜像在公司仓库、各镜像站和官方都拉不到")
            self.note(plan, f"{name} 用 {found.split('@')[0]}")
            images[name] = found
        return images

    @staticmethod
    def present(image: str) -> bool:
        try:
            docker(["image", "inspect", "--format", "{{.Id}}", image], "inspect")
        except DeploymentError:
            return False
        return True

    def confirm_plan(self, plan: dict[str, Any]) -> None:
        if self.stop.is_set():
            raise DeploymentError("本机部署执行器已停止，停止启动服务")
        current = validate_plan(request(self.config))
        if self.stop.is_set() or plan_fingerprint(current) != plan_fingerprint(plan):
            raise DeploymentError("本机部署计划已取消或更换，停止启动服务")

    def tick(self) -> int:
        self.config.validate()
        try:
            body = request(self.config)
        except DeploymentError:
            self.connected = False
            with suppress(DeploymentError, OSError):
                self.clear_heartbeat()
            raise
        self.connected = True
        self.heartbeat()
        plan = validate_plan(body)
        if plan is None:
            return 0
        fingerprint = plan_fingerprint(plan)
        state_path = self.config.state_dir / "deployer.state.json"
        state = read_state(state_path)
        key = f"{plan['job_id']}/{plan['phase']}"
        cached = state.get(key)
        if not isinstance(cached, dict) or cached.get("fingerprint") != fingerprint:
            result = {
                "job_id": plan["job_id"],
                "phase": plan["phase"],
                "status": "applied",
                "error": "",
            }
            try:
                self.apply(plan)
            except (DeploymentError, OSError) as exc:
                error = (
                    str(exc)
                    if isinstance(exc, DeploymentError)
                    else f"部署配置写入失败（{type(exc).__name__}）"
                )
                result.update(status="failed", error=error)
            cached = {
                "fingerprint": fingerprint,
                "result": result,
                "acknowledged": False,
            }
            state[key] = cached
            atomic_write(state_path, json.dumps(state).encode())
        if not cached.get("acknowledged"):
            request(self.config, "/result", cached["result"])
            cached["acknowledged"] = True
            atomic_write(state_path, json.dumps(state).encode())
        return 0 if cached["result"]["status"] == "applied" else 1


@contextmanager
def single_executor(config: Config) -> Iterator[None]:
    descriptor = os.open(
        config.state_dir / ".deployer.lock",
        os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW,
        0o600,
    )
    try:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise DeploymentError("同一运行卷已有本机部署执行器") from exc
        yield
    finally:
        os.close(descriptor)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description="仅为当前平台固定项目执行 Cube 本机部署"
    )
    parser.add_argument("--api-url", required=True)
    parser.add_argument("--project", required=True)
    parser.add_argument("--compose-file", type=Path, required=True)
    parser.add_argument("--env-file", type=Path, required=True)
    parser.add_argument("--runtime-dir", type=Path, required=True)
    parser.add_argument("--compose-override", type=Path, action="append", default=[])
    parser.add_argument("--runtime-volume")
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args(argv)
    controller = None
    try:
        config = Config(
            api_base(args.api_url),
            args.project,
            safe_path(args.compose_file),
            safe_path(args.env_file),
            args.runtime_dir
            if args.runtime_volume
            else safe_path(args.runtime_dir, directory=True),
            tuple(safe_path(path) for path in args.compose_override),
            args.runtime_volume,
        )
        config.validate()
        controller = Deployer(config)
        with single_executor(config):
            try:
                if args.once:
                    return controller.tick()
                signal.signal(signal.SIGTERM, lambda *_: controller.stop.set())
                heartbeat = threading.Thread(
                    target=controller.heartbeat_loop, daemon=True
                )
                heartbeat.start()
                while not controller.stop.is_set():
                    try:
                        controller.tick()
                    except (DeploymentError, OSError) as exc:
                        message = (
                            str(exc)
                            if isinstance(exc, DeploymentError)
                            else type(exc).__name__
                        )
                        print(f"cube-local-deployer: {message}", file=sys.stderr)
                    controller.stop.wait(5)
                return 0
            finally:
                controller.stop.set()
                if not args.once:
                    with suppress(DeploymentError, OSError):
                        controller.clear_heartbeat()
    except KeyboardInterrupt:
        return 0
    except (DeploymentError, OSError) as exc:
        message = str(exc) if isinstance(exc, DeploymentError) else type(exc).__name__
        print(f"cube-local-deployer: {message}", file=sys.stderr)
        return 1
    finally:
        if controller is not None:
            controller.stop.set()


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
