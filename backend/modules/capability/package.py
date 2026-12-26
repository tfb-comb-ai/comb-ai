from __future__ import annotations

import hashlib
import shutil
import subprocess
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from contracts.capability import MAX_PACKAGE_BYTES, PluginUpload
from contracts.errors import ErrorCode, InvalidRequestError

MAX_UNPACKED_BYTES = 512 * 1024 * 1024

MAX_MEMBERS = 20_000


_REQUIRED_DIRS = ("_assets",)


@dataclass(frozen=True)
class Installed:
    digest: str
    root: Path
    manifest: dict[str, Any]

    def __post_init__(self) -> None:
        object.__setattr__(self, "root", self.root.resolve())

    @property
    def venv_python(self) -> Path:
        return self.root / ".venv" / "bin" / "python"

    @property
    def ready(self) -> bool:
        return self.venv_python.exists()


def digest_of(blob: bytes) -> str:
    return hashlib.sha256(blob).hexdigest()


def _safe_extract(zf: zipfile.ZipFile, dest: Path) -> None:

    total = 0
    members = zf.infolist()
    if len(members) > MAX_MEMBERS:
        raise InvalidRequestError(
            f"这个包里有 {len(members)} 个文件，超过上限 {MAX_MEMBERS}",
            code=ErrorCode.INVALID_CONFIG,
        )
    dest = dest.resolve()
    for member in members:
        name = member.filename
        if name.startswith("/") or ".." in Path(name).parts:
            raise InvalidRequestError(
                f"这个包里有一个越界的路径：{name}。包可能被改过，没有解开。",
                code=ErrorCode.INVALID_CONFIG,
            )
        total += member.file_size
        if total > MAX_UNPACKED_BYTES:
            raise InvalidRequestError(
                "这个包解开之后太大了（超过 512MB），没有继续",
                code=ErrorCode.INVALID_CONFIG,
            )
        target = (dest / name).resolve()
        if not str(target).startswith(str(dest) + "/") and target != dest:
            raise InvalidRequestError(
                f"这个包里有一个越界的路径：{name}", code=ErrorCode.INVALID_CONFIG
            )
        if member.is_dir():
            target.mkdir(parents=True, exist_ok=True)
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        with zf.open(member) as src, target.open("wb") as out:
            shutil.copyfileobj(src, out, 1024 * 64)


def _load_yaml(path: Path) -> dict[str, Any]:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError) as exc:
        raise InvalidRequestError(
            f"读不了 {path.name}：{exc}", code=ErrorCode.INVALID_CONFIG
        ) from exc
    return data if isinstance(data, dict) else {}


def unpack(blob: bytes, root: Path) -> Installed:

    root = root.resolve()
    if len(blob) > MAX_PACKAGE_BYTES:
        raise InvalidRequestError(
            f"这个包 {len(blob) // 1024 // 1024}MB，超过上限 {MAX_PACKAGE_BYTES // 1024 // 1024}MB",
            code=ErrorCode.INVALID_CONFIG,
        )
    digest = digest_of(blob)
    target = root / digest
    manifest_path = target / "manifest.yaml"
    if not manifest_path.exists():
        staging = root / f".staging-{digest}"
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
        staging.mkdir(parents=True, exist_ok=True)
        try:
            import io

            with zipfile.ZipFile(io.BytesIO(blob)) as zf:
                _safe_extract(zf, staging)
        except zipfile.BadZipFile as exc:
            shutil.rmtree(staging, ignore_errors=True)
            raise InvalidRequestError(
                "这不是一个 .difypkg（打不开，它应该是个 zip）",
                code=ErrorCode.INVALID_CONFIG,
            ) from exc
        if not (staging / "manifest.yaml").exists():
            inner = next(
                (item for item in staging.iterdir() if (item / "manifest.yaml").exists()), None
            )
            if inner is None:
                shutil.rmtree(staging, ignore_errors=True)
                raise InvalidRequestError(
                    "包里没有 manifest.yaml，这不像一个 Dify 插件",
                    code=ErrorCode.INVALID_CONFIG,
                )
            staging = inner
        for name in _REQUIRED_DIRS:
            (staging / name).mkdir(exist_ok=True)
        if target.exists():
            shutil.rmtree(target, ignore_errors=True)
        staging.rename(target)

    return Installed(digest=digest, root=target, manifest=_load_yaml(manifest_path))


def unpack_installed(root: Path, digest: str) -> Installed:

    root = root.resolve()
    return Installed(digest=digest, root=root, manifest=_load_yaml(root / "manifest.yaml"))


def describe(installed: Installed) -> PluginUpload:

    manifest = installed.manifest
    raw_plugins = manifest.get("plugins")
    plugins: dict[str, Any] = raw_plugins if isinstance(raw_plugins, dict) else {}
    label = manifest.get("label")
    if isinstance(label, dict):
        label = label.get("zh_Hans") or label.get("en_US") or ""
    description = manifest.get("description")
    if isinstance(description, dict):
        description = description.get("zh_Hans") or description.get("en_US") or ""

    unsupported = [
        key
        for key in ("models", "endpoints", "agent_strategies", "datasources", "triggers")
        if plugins.get(key)
    ]
    return PluginUpload(
        digest=installed.digest,
        name=str(manifest.get("name") or ""),
        label=str(label or manifest.get("name") or ""),
        version=str(manifest.get("version") or ""),
        author=str(manifest.get("author") or ""),
        description=str(description or ""),
        icon=str(manifest.get("icon") or ""),
        tool_providers=[str(item) for item in (plugins.get("tools") or [])],
        unsupported=unsupported,
    )


def tool_providers(installed: Installed) -> list[dict[str, Any]]:

    manifest = installed.manifest
    raw_plugins = manifest.get("plugins")
    plugins: dict[str, Any] = raw_plugins if isinstance(raw_plugins, dict) else {}
    out: list[dict[str, Any]] = []
    for rel in plugins.get("tools") or []:
        path = installed.root / str(rel)
        if not path.exists():
            continue
        provider = _load_yaml(path)
        tools: list[dict[str, Any]] = []
        for tool_rel in provider.get("tools") or []:
            tool_path = installed.root / str(tool_rel)
            if tool_path.exists():
                tools.append(_load_yaml(tool_path))
        provider["__tools__"] = tools
        out.append(provider)
    return out


def find_python(configured: str = "") -> str:

    if configured:
        return configured
    uv = shutil.which("uv")
    if uv:
        found = subprocess.run(  # noqa: S603
            [uv, "python", "find", ">=3.12"],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        if found.returncode == 0 and found.stdout.strip():
            return found.stdout.strip()
    for name in ("python3.14", "python3.13", "python3.12"):
        path = shutil.which(name)
        if path:
            return path
    raise InvalidRequestError(
        "这台机器上没有 Python 3.12 或更新的版本，装不了插件"
        "（Dify 的插件 SDK 要求 ≥3.12）。装一个，或者配 PLUGIN_PYTHON 指过去。",
        code=ErrorCode.INVALID_CONFIG,
    )


def build_venv(installed: Installed, *, python: str = "", timeout_s: float = 600) -> None:

    if installed.ready:
        return
    uv = shutil.which("uv")
    if not uv:
        raise InvalidRequestError(
            "找不到 uv，建不了插件的运行环境。装一个：https://docs.astral.sh/uv/",
            code=ErrorCode.INVALID_CONFIG,
        )
    interpreter = find_python(python)
    venv = installed.root / ".venv"
    steps: list[list[str]] = [[uv, "venv", "--python", interpreter, str(venv)]]
    requirements = installed.root / "requirements.txt"
    if requirements.exists():
        steps.append(
            [
                uv,
                "pip",
                "install",
                "--python",
                str(venv / "bin" / "python"),
                "-r",
                str(requirements),
            ]
        )
    else:
        steps.append(
            [uv, "pip", "install", "--python", str(venv / "bin" / "python"), "dify_plugin"]
        )
    for step in steps:
        done = subprocess.run(  # noqa: S603
            step, capture_output=True, text=True, timeout=timeout_s, check=False
        )
        if done.returncode != 0:
            shutil.rmtree(venv, ignore_errors=True)
            tail = (done.stderr or done.stdout or "").strip()[-600:]
            raise InvalidRequestError(f"装插件依赖失败：{tail}", code=ErrorCode.INVALID_CONFIG)


def remove(root: Path, digest: str) -> None:
    shutil.rmtree(root / digest, ignore_errors=True)
