




















# ruff: noqa: UP006, UP035
import json
import os
import re
import shlex
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from typing import Dict, List
from urllib.parse import quote

KEY = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


class ApolloError(Exception):
    ...


def fetch(env: Dict[str, str]) -> Dict[str, str]:
    meta = env.get("APOLLO_META", "").rstrip("/")
    app_id = env.get("APOLLO_APP_ID", "")
    if not meta or not app_id:
        raise ApolloError("APOLLO_META 和 APOLLO_APP_ID 都要设")
    path = "/configs/" + "/".join(
        quote(part, safe="")
        for part in (
            app_id,
            env.get("APOLLO_CLUSTER") or "default",
            env.get("APOLLO_NAMESPACE") or "application",
        )
    )
    request = urllib.request.Request(meta + path)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = json.load(response)
    except urllib.error.HTTPError as error:
        raise ApolloError(f"Apollo 回了 {error.code}（{path}）") from None
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        raise ApolloError(
            f"连不上 Apollo 或回的不是 JSON（{type(error).__name__}）"
        ) from None
    configurations = body.get("configurations")
    if not isinstance(configurations, dict) or not configurations:
        raise ApolloError(f"命名空间是空的（{path}）")
    return {str(k): str(v) for k, v in configurations.items()}


def render(configurations: Dict[str, str], namespace: str) -> str:
    if namespace.endswith(".txt"):
        return configurations.get("content", "").rstrip("\n") + "\n"
    lines = ["# 由 scripts/apollo_env.py 从 Apollo 生成，别手改：下次部署会被覆盖\n"]
    for key in sorted(configurations):
        value = configurations[key]
        if not KEY.fullmatch(key):
            raise ApolloError(f"参数名不合法：{key}")


        if "\\" in value or "\n" in value or "\r" in value:
            raise ApolloError(
                f"{key} 的值含反斜杠或换行，改用 txt 命名空间存整份 production.env"
            )
        lines.append(f"{key}='{value.replace(chr(39), chr(92) + chr(39))}'\n")
    return "".join(lines)


def exports(
    configurations: Dict[str, str], namespace: str, keys: List[str], env: Dict[str, str]
) -> str:


    if namespace.endswith(".txt"):
        values: Dict[str, str] = {}
        for line in configurations.get("content", "").splitlines():
            key, separator, raw = line.strip().partition("=")
            if not separator or key.startswith("#"):
                continue
            raw = raw.strip()
            if len(raw) >= 2 and raw[0] == raw[-1] == "'":
                raw = raw[1:-1].replace("\\'", "'")
            elif len(raw) >= 2 and raw[0] == raw[-1] == '"':
                raw = raw[1:-1]
            values[key.strip()] = raw
        configurations = values
    return "".join(
        f"export {key}={shlex.quote(configurations[key])}\n"
        for key in keys
        if KEY.fullmatch(key) and configurations.get(key) and not env.get(key)
    )


def write_private(target: Path, content: str) -> None:
    descriptor, temporary = tempfile.mkstemp(prefix=".apollo-", dir=target.parent)
    try:
        with os.fdopen(descriptor, "w") as stream:
            stream.write(content)
        os.chmod(temporary, 0o600)
        os.replace(temporary, target)
    except BaseException:
        if os.path.exists(temporary):
            os.unlink(temporary)
        raise


def main(argv: List[str]) -> int:
    namespace = os.environ.get("APOLLO_NAMESPACE") or "application"
    if len(argv) > 1 and argv[1] == "--exports":
        try:
            print(
                exports(fetch(dict(os.environ)), namespace, argv[2:], dict(os.environ)),
                end="",
            )
        except ApolloError as error:
            print(f"apollo_configuration_failed: {error}", file=sys.stderr)
            return 1
        return 0
    target = Path(argv[1] if len(argv) > 1 else "production.env")
    try:
        content = render(
            fetch(dict(os.environ)), os.environ.get("APOLLO_NAMESPACE") or "application"
        )
        write_private(target, content)
    except ApolloError as error:
        print(f"apollo_configuration_failed: {error}", file=sys.stderr)
        return 1
    print(f"apollo_configuration_written: {target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
