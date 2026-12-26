
















from __future__ import annotations

import ipaddress
import os
import re
import secrets
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

KEY = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)=(.*)$")


class EnvError(Exception):
    pass


def _unquote(raw: str) -> str:
    raw = raw.strip()
    if raw.startswith("'") and raw.endswith("'") and len(raw) >= 2:
        return raw[1:-1]
    if raw.startswith('"') and raw.endswith('"') and len(raw) >= 2:
        out, body, index = [], raw[1:-1], 0
        while index < len(body):
            char = body[index]
            if char == "\\" and index + 1 < len(body):
                nxt = body[index + 1]
                out.append({"n": "\n", "t": "\t"}.get(nxt, nxt))
                index += 2
                continue
            out.append(char)
            index += 1
        return "".join(out).replace("$$", "$")
    return raw.split(" #", 1)[0].strip()


def read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in path.read_text().splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = KEY.match(line.strip())
        if match:
            values[match.group(1)] = _unquote(match.group(2))
    return values


def _line(key: str, value: str) -> str:

    escaped = (
        value.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("$", "$$")
        .replace("\n", "\\n")
        .replace("\t", "\\t")
    )
    return f'{key}="{escaped}"\n'


def _append(path: Path, additions: dict[str, str]) -> None:
    content = path.read_text()
    if content and not content.endswith("\n"):
        content += "\n"
    content += "".join(_line(key, value) for key, value in additions.items())
    mode = path.stat().st_mode & 0o777
    descriptor, temporary = tempfile.mkstemp(prefix=".cube-cluster-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w") as stream:
            stream.write(content)
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def _remote_reachable(host: str) -> bool:

    if host.lower() == "localhost":
        return False
    try:
        return not ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return "." in host


def _strong(value: str) -> bool:
    return len(value.encode()) >= 32


def plan(cube: dict[str, str], api: dict[str, str]) -> tuple[dict[str, str], dict[str, str]]:

    add_cube: dict[str, str] = {}
    add_api: dict[str, str] = {}

    secrets_seen = {v for v in (cube.get("CUBE_AGENT_SECRET"), api.get("CUBE_AGENT_SECRET")) if v}
    if len(secrets_seen) > 1:
        raise EnvError("cube/.env 与 cube/api.env 的 CUBE_AGENT_SECRET 不一致")
    agent = secrets_seen.pop() if secrets_seen else secrets.token_urlsafe(48)
    if not _strong(agent):
        raise EnvError("CUBE_AGENT_SECRET 太短（至少 32 字节）")
    if not cube.get("CUBE_AGENT_SECRET"):
        add_cube["CUBE_AGENT_SECRET"] = agent
    if not api.get("CUBE_AGENT_SECRET"):
        add_api["CUBE_AGENT_SECRET"] = agent

    host = cube.get("CUBE_PG_HOST", "")
    reader = [cube.get(k, "") for k in ("CUBE_READER_USER", "CUBE_READER_PASSWORD")]
    database = cube.get("CUBE_PG_DATABASE", "")
    complete = host and all(reader) and database and _remote_reachable(host)
    if "CUBE_NODE_DB_URL" not in api and complete:
        netloc_host = f"[{host}]" if ":" in host else host
        user, password = (quote(part, safe="") for part in reader)
        port = cube.get("CUBE_PG_PORT") or "5432"
        add_api["CUBE_NODE_DB_URL"] = (
            f"postgresql://{user}:{password}@{netloc_host}:{port}/{quote(database, safe='')}"
        )

    image = cube.get("CUBE_IMAGE", "")

    prefix, separator, _ = image.partition("/cubejs/")
    host = prefix.split("/", 1)[0]
    if "CUBE_IMAGE_MIRROR" not in api and separator and ("." in host or ":" in host):
        add_api["CUBE_IMAGE_MIRROR"] = prefix
    return add_cube, add_api


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("用法: cube_cluster_env.py <仓库目录>")
        return 2
    repo = Path(argv[0])
    cube_path, api_path = repo / "cube/.env", repo / "cube/api.env"
    try:
        add_cube, add_api = plan(read_env(cube_path), read_env(api_path))
    except (EnvError, OSError) as error:
        message = str(error) if isinstance(error, EnvError) else "读不了 cube/.env 或 cube/api.env"
        print(f"cube_cluster_env: {message}，没有改动")
        return 1
    added: list[str] = []
    for path, additions in ((cube_path, add_cube), (api_path, add_api)):
        if not additions:
            continue
        relative = path.relative_to(repo)
        try:
            _append(path, additions)
        except OSError:

            progress = "已补上 " + "、".join(added) if added else "没有改动"
            print(f"cube_cluster_env: 写入 {relative} 失败，{progress}；请检查文件及目录权限后重试")
            return 1
        added.extend(f"{key}（{relative}）" for key in additions)
    print("cube_cluster_env: " + ("补上 " + "、".join(added) if added else "无需补充"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
