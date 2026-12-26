#!/usr/bin/env python
"""本地开发用的 PostgreSQL。

    python scripts/devdb.py start     # 起容器并输出连接串
    python scripts/devdb.py url       # 只输出连接串
    python scripts/devdb.py stop      # 停容器（数据留着）
    python scripts/devdb.py reset     # 删库重建（**会丢数据**）
    python scripts/devdb.py adopt     # 把老的 pgserver 库整个搬进容器

**从 pgserver 换成容器，为什么。** 原来用 pgserver 起一个用户态 PostgreSQL，
好处是不需要 root/Docker；代价是它跑在 Unix socket 上、版本跟着 Python 包走，
和生产形态（根 `docker-compose.yml` 的 postgres 服务）不是同一个东西。
换过来之后开发和生产用同一个镜像、同一个连接串形状，
"本地好好的、上生产不对"这类问题少一类。

**老的 pgserver 数据目录不删。** `adopt` 只读它、不动它——搬完之后校验行数，
对不上就停下来。真要清理是人手动的事，脚本不替人做这个决定。
"""

from __future__ import annotations

import json
import os
import shlex
import shutil
import subprocess
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
COMPOSE = REPO / "docker" / "compose.db.yml"

LEGACY_PGDATA = Path(
    os.environ.get("SHUZI_PGDATA_SOURCE", str(Path.home() / ".local/share/shuzi/pgdata"))
).expanduser()

DBNAME = os.environ.get("POSTGRES_DB", "shuzi")
DBUSER = os.environ.get("POSTGRES_USER", "shuzi")
DBPASS = os.environ.get("POSTGRES_PASSWORD", "shuzi")
DBPORT = os.environ.get("POSTGRES_PORT", "55432")
SERVICE = "postgres"


def url() -> str:
    return f"postgresql+psycopg://{DBUSER}:{DBPASS}@127.0.0.1:{DBPORT}/{DBNAME}"


def _sg(cmd: list[str]) -> list[str]:

    return ["sg", "docker", "-c", shlex.join(cmd)] if shutil.which("sg") else cmd


def _docker(*args: str, check: bool = True, capture: bool = False) -> subprocess.CompletedProcess:

    cmd = ["docker", *args]
    done = subprocess.run(  # noqa: S603
        cmd, check=False, capture_output=True, text=True
    )
    if done.returncode != 0 and shutil.which("sg"):
        done = subprocess.run(  # noqa: S603
            _sg(cmd), check=False, capture_output=True, text=True
        )
    if done.returncode != 0:
        if check:
            detail = (done.stderr or done.stdout or "").strip()
            raise SystemExit(f"docker 命令失败（{shlex.join(cmd)}）：{detail}")
    elif not capture:
        sys.stdout.write(done.stdout)
    return done


def _compose(*args: str, check: bool = True) -> subprocess.CompletedProcess:
    return _docker("compose", "-f", str(COMPOSE), *args, check=check)


def _healthy(timeout_s: float = 60) -> bool:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        done = _compose_ps()
        if done and done.get("Health") == "healthy":
            return True
        time.sleep(1)
    return False


def _compose_ps() -> dict | None:
    done = _docker(
        "compose", "-f", str(COMPOSE), "ps", "--format", "json", check=False, capture=True
    )
    text = (done.stdout or "").strip()
    for line in text.splitlines():
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(row, dict) and row.get("Service") == SERVICE:
            return row
        if isinstance(row, list):
            for item in row:
                if isinstance(item, dict) and item.get("Service") == SERVICE:
                    return item
    return None


def start() -> str:
    _compose("up", "-d")
    if not _healthy():
        raise SystemExit(
            f"容器起来了但健康检查一直不过。看日志：\n  docker compose -f {COMPOSE} logs {SERVICE}"
        )
    return url()


def stop() -> None:
    _compose("down")
    print("已停止（数据卷保留）")


def reset() -> None:

    _compose("down", "-v")
    print("已删除数据卷")
    print(start())


_TABLES_SQL = "select tablename from pg_tables where schemaname = 'public' order by tablename"


def _count_sql(tables: list[str]) -> str:

    parts = [f"select '{name}' as t, count(*) as c from public.\"{name}\"" for name in tables]
    return " union all ".join(parts)


def _parse_counts(text: str) -> dict[str, int]:
    out: dict[str, int] = {}
    for line in text.splitlines():
        if "\t" in line:
            name, count = line.split("\t", 1)
            if count.strip().isdigit() and int(count) > 0:
                out[name.strip()] = int(count)
    return out


def _legacy_bin(name: str) -> Path:
    import pgserver

    path = Path(pgserver.__file__).parent / "pginstall" / "bin" / name
    if not path.exists():
        raise SystemExit(f"找不到 {name}（pgserver 里应该有）：{path}")
    return path


def _legacy_counts() -> dict[str, int]:

    names = [line.strip() for line in _legacy_psql(_TABLES_SQL).splitlines() if line.strip()]
    if not names:
        return {}
    return _parse_counts(_legacy_psql(_count_sql(names)))


def _legacy_psql(sql: str) -> str:
    done = subprocess.run(  # noqa: S603
        [
            str(_legacy_bin("psql")),
            "-h",
            str(LEGACY_PGDATA),
            "-U",
            "postgres",
            "-d",
            DBNAME,
            "-At",
            "-F",
            "\t",
            "-c",
            sql,
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    return done.stdout


def _new_counts() -> dict[str, int]:
    names = [line.strip() for line in _new_psql(_TABLES_SQL).splitlines() if line.strip()]
    if not names:
        return {}
    return _parse_counts(_new_psql(_count_sql(names)))


def _new_psql(sql: str) -> str:
    done = _docker(
        "compose",
        "-f",
        str(COMPOSE),
        "exec",
        "-T",
        SERVICE,
        "psql",
        "-U",
        DBUSER,
        "-d",
        DBNAME,
        "-At",
        "-F",
        "\t",
        "-c",
        sql,
        capture=True,
    )
    return done.stdout or ""


def adopt() -> None:

    if not LEGACY_PGDATA.exists():
        raise SystemExit(f"老库不在：{LEGACY_PGDATA}（没什么可搬的）")

    print("① 先确认容器就绪…")
    start()

    print("② 统计老库…")
    before = _legacy_counts()
    print(f"   {len(before)} 张有数据的表，共 {sum(before.values())} 行")

    print("③ 导出…")
    dump = REPO / f".pgdump-{int(time.time())}.sql"
    with dump.open("wb") as handle:
        subprocess.run(  # noqa: S603
            [
                str(_legacy_bin("pg_dump")),
                "-h",
                str(LEGACY_PGDATA),
                "-U",
                "postgres",
                "-d",
                DBNAME,
                "--no-owner",
                "--no-privileges",
                "--clean",
                "--if-exists",
            ],
            check=True,
            stdout=handle,
        )
    print(f"   {dump.name}  {dump.stat().st_size // 1024} KB")

    print("④ 导入容器…")
    with dump.open("rb") as handle:
        done = subprocess.run(  # noqa: S603
            _sg(
                [
                    "docker",
                    "compose",
                    "-f",
                    str(COMPOSE),
                    "exec",
                    "-T",
                    SERVICE,
                    "psql",
                    "-v",
                    "ON_ERROR_STOP=1",
                    "-U",
                    DBUSER,
                    "-d",
                    DBNAME,
                ]
            ),
            stdin=handle,
            check=False,
            capture_output=True,
            text=True,
        )
    if done.returncode != 0:
        raise SystemExit(f"导入失败，老库没有动过。dump 留在 {dump}\n{done.stderr[-1500:]}")

    print("⑤ 逐表对行数…")
    after = _new_counts()
    bad = [
        (name, count, after.get(name)) for name, count in before.items() if after.get(name) != count
    ]
    if bad:
        print("   对不上：")
        for name, old, new in bad:
            print(f"     {name}: 老库 {old} 行，新库 {new}")
        raise SystemExit(f"行数对不上，**没有切换**。老库还在 {LEGACY_PGDATA}，dump 在 {dump}")

    dump.unlink()
    print(f"   {len(before)} 张表全部一致，共 {sum(before.values())} 行 ✓")
    print()
    print("搬完了。把这行放进 backend/.env：")
    print(f"  DATABASE_URL={url()}")
    print()
    print(f"老库原封不动留在 {LEGACY_PGDATA}（{_du(LEGACY_PGDATA)}）。")
    print("确认新库跑几天没问题再自己删——脚本不替你做这个决定。")


def _du(path: Path) -> str:
    total = sum(f.stat().st_size for f in path.rglob("*") if f.is_file())
    return f"{total // 1024 // 1024} MB"


def main() -> int:
    command = sys.argv[1] if len(sys.argv) > 1 else "start"
    if command == "start":
        print("PostgreSQL 已就绪。把下面这行放进 .env：\n")
        print(f"DATABASE_URL={start()}")
    elif command == "url":
        print(f"DATABASE_URL={url()}")
    elif command == "stop":
        stop()
    elif command == "reset":
        reset()
    elif command == "adopt":
        adopt()
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
