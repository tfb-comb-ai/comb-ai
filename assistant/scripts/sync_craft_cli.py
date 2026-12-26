#!/usr/bin/env python


from __future__ import annotations

import argparse
import hashlib
import os
import platform
import shutil
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]

MIRROR = os.environ.get("CRAFT_MIRROR", "").rstrip("/")
ARCH = {"amd64": "x86_64", "arm64": "aarch64"}.get(platform.machine().lower(), platform.machine())


def download(app: str, version: dict[str, object], arch: str, dest: Path) -> Path:

    spec = version["cli"][arch]  # type: ignore[index]
    tarball = dest / "downloads" / spec["file"]
    if tarball.is_file() and hashlib.sha256(tarball.read_bytes()).hexdigest() == spec["sha256"]:
        return tarball
    url = (
        f"{MIRROR}/{app}/v{version['version']}/{spec['file']}"
        if MIRROR
        else f"https://github.com/storytold/{app}/releases/download/v{version['version']}/{spec['file']}"
    )
    print(f"== 下载 {url}", file=sys.stderr)
    tarball.parent.mkdir(parents=True, exist_ok=True)
    part = tarball.with_suffix(".part")
    with urllib.request.urlopen(url, timeout=300) as r, part.open("wb") as f:  # noqa: S310
        shutil.copyfileobj(r, f)
    digest = hashlib.sha256(part.read_bytes()).hexdigest()
    if digest != spec["sha256"]:
        part.unlink()
        raise SystemExit(f"❌ {spec['file']} 的 sha256 不对：{digest}，清单里是 {spec['sha256']}")
    part.replace(tarball)
    return tarball


def fetch(app: str, version: dict[str, object], arch: str, dest: Path) -> Path:
    target = dest / f"{app}-{version['version']}"
    cli = target / "bin" / f"{app}-cli"
    if cli.is_file():
        return cli
    tarball = download(app, version, arch, dest)
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "x"
        with tarfile.open(tarball) as t:
            t.extractall(out, filter="data")
        (top,) = out.iterdir()
        dest.mkdir(parents=True, exist_ok=True)
        shutil.move(str(top), target)
    return cli


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dest", default=str(ROOT / ".cache" / "craft"))
    parser.add_argument("--versions", default=str(ROOT / "craft" / "versions.yml"))
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--only", help="gridcraft@0.20.0,wordcraft@0.18.1")
    parser.add_argument("--every-arch", action="store_true")
    args = parser.parse_args()
    arch = ARCH
    apps = yaml.safe_load(Path(args.versions).read_text())["apps"]
    only = dict(x.strip().split("@") for x in args.only.split(",")) if args.only else None
    for app, spec in apps.items():
        for version in spec["versions"]:
            if only is not None:
                if only.get(app) != version["version"]:
                    continue
            elif not (args.all or version["version"] == spec["current"]):
                continue
            print(fetch(app, version, arch, Path(args.dest)))
            if args.every_arch:
                for other in version["cli"]:
                    print(download(app, version, other, Path(args.dest)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
