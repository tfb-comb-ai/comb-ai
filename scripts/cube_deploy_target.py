







from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from typing import Any

TARGET_URL = "http://127.0.0.1:8000/api/v1/internal/cube/target-version"
VERSION = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+$")

IMAGE = re.compile(
    r"^(?:[a-z0-9.-]+(?::[0-9]{1,5})?/)?[a-z0-9][a-z0-9._/-]*:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$"
)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_: Any, **__: Any) -> None:

        return None


def target_line(body: Any) -> str:
    if not isinstance(body, dict):
        raise ValueError("目标格式无效")
    version = body.get("version")
    if not isinstance(version, str) or not VERSION.fullmatch(version):
        raise ValueError("版本格式无效")
    images = []
    for field, repository, tag in (
        ("cube_image", "cubejs/cube", f"v{version}-jdk"),
        ("cubestore_image", "cubejs/cubestore", f"v{version}"),
    ):
        image = body.get(field)
        name = f"{repository}:{tag}"
        if (
            not isinstance(image, str)
            or not IMAGE.fullmatch(image)
            or not (image.startswith(name + "@") or image.split("@", 1)[0].endswith("/" + name))
        ):
            raise ValueError("摘要镜像与版本不一致")
        images.append(image)
    return " ".join([*images, version])


def pending_version(body: Any) -> str:
    if not isinstance(body, dict) or not isinstance(body.get("error"), dict):
        raise ValueError("等待响应格式无效")
    error = body["error"]
    if error.get("code") != "CONFLICT" or not isinstance(error.get("params"), dict):
        raise ValueError("等待响应格式无效")
    version = error["params"].get("target_version")
    if not isinstance(version, str) or not VERSION.fullmatch(version):
        raise ValueError("等待目标格式无效")
    return version


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="等待滚动升级允许部署本机镜像")
    parser.add_argument("--wait-seconds", type=float, default=900)
    parser.add_argument("--poll-seconds", type=float, default=5)
    args = parser.parse_args(argv)
    if not 0 < args.wait_seconds <= 900 or not 0 < args.poll_seconds <= 5:
        parser.error("等待时限应在 0–900 秒、轮询间隔应在 0–5 秒之间")
    secret = os.environ.get("CUBEJS_API_SECRET", "")
    if not secret:
        print("Cube 部署目标读取失败：缺少内部身份凭据", file=sys.stderr)
        return 1
    request = urllib.request.Request(TARGET_URL, headers={"X-Cube-Model-Secret": secret})
    opener = urllib.request.build_opener(NoRedirect())
    deadline = time.monotonic() + args.wait_seconds
    expected: str | None = None
    while True:
        if expected is not None and time.monotonic() >= deadline:
            print("等待 Cube 本机部署目标超时，停止部署", file=sys.stderr)
            return 1
        try:
            with opener.open(
                request, timeout=min(5, max(0.001, deadline - time.monotonic()))
            ) as response:
                if response.status != 200:
                    raise ValueError("HTTP 响应无效")
                body = json.loads(response.read(65536))
                selected = target_line(body)
                if expected is not None and body["version"] != expected:
                    raise ValueError("等待的升级目标已取消或变更")
            print(selected)
            return 0
        except urllib.error.HTTPError as exc:
            if exc.code != 409:
                print(f"Cube 部署目标读取失败：HTTP {exc.code}，停止部署", file=sys.stderr)
                return 1
            try:
                version = pending_version(json.loads(exc.read(65536)))
            except (OSError, ValueError, TypeError):
                print("Cube 升级等待响应无效，停止部署", file=sys.stderr)
                return 1
            if expected is not None and version != expected:
                print("Cube 升级等待目标已变更，停止部署", file=sys.stderr)
                return 1
            if expected is None:
                print("Cube 升级尚未允许本机部署，等待试点和排空完成", file=sys.stderr)
            expected = version
        except urllib.error.URLError as exc:
            if expected is None and isinstance(exc.reason, ConnectionRefusedError):
                print("首次连接 Cube 目标 API 被拒绝，未取得部署目标", file=sys.stderr)
                return 2
            print("Cube 部署目标连接失败，停止部署", file=sys.stderr)
            return 1
        except (OSError, ValueError, TypeError):
            print("Cube 部署目标响应无效或连接中断，停止部署", file=sys.stderr)
            return 1
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            print("等待 Cube 本机部署目标超时，停止部署", file=sys.stderr)
            return 1
        time.sleep(min(args.poll_seconds, remaining))


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
