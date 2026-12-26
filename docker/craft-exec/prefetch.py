







import hashlib
import platform
import sys
import urllib.request
from pathlib import Path

import yaml

ARCH = {"amd64": "x86_64", "arm64": "aarch64"}.get(
    platform.machine().lower(), platform.machine()
)


def _fetch(url: str, sha256: str) -> bytes | None:
    print(f"== 下载 {url}", file=sys.stderr, flush=True)
    try:
        with urllib.request.urlopen(url, timeout=120) as r:
            data = r.read()
    except OSError as error:
        print(f"   失败：{error}", file=sys.stderr, flush=True)
        return None
    digest = hashlib.sha256(data).hexdigest()
    if digest != sha256:
        raise SystemExit(f"❌ {url} 的 sha256 不对：{digest}，清单里是 {sha256}")
    return data


def main(versions: str, dest: str, proxy: str, mirror: str = "") -> None:
    out = Path(dest)
    out.mkdir(parents=True, exist_ok=True)
    mirror = mirror.rstrip("/")
    for app, spec in yaml.safe_load(Path(versions).read_text())["apps"].items():
        version = next(v for v in spec["versions"] if v["version"] == spec["current"])
        cli = version["cli"][ARCH]
        path = f"{app}/v{version['version']}/{cli['file']}"
        data = (mirror and _fetch(f"{mirror}/{path}", cli["sha256"])) or _fetch(
            f"{proxy}https://github.com/storytold/{app}/releases/download/"
            f"v{version['version']}/{cli['file']}",
            cli["sha256"],
        )
        if data is None:
            raise SystemExit(f"❌ {cli['file']} 镜像和代理都下载不了")
        (out / cli["file"]).write_bytes(data)


if __name__ == "__main__":
    main(*sys.argv[1:5])
