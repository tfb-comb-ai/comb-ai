












from __future__ import annotations

import sys
from collections.abc import Callable, Iterable
from pathlib import Path
from types import SimpleNamespace

HINT = (
    "多半是换了 compose 项目名、新建了空卷，或 CODE_STORE_ROOT / CODE_STORE_URL / DATA_ROOT 指错了。"
    "看 `docker volume ls` 里原来的卷（默认 shuzi_data、shuzi_code），"
    "在 production.env（或 cube/.env）用 SHUZI_DATA_VOLUME / SHUZI_CODE_VOLUME 指回去再部署"
)


def present_tables(conn) -> set[str]:
    from sqlalchemy import text

    names = ("code_repo", "code_ref", "data_version")
    found = conn.execute(
        text("select " + ", ".join(f"to_regclass('public.{n}') is not null" for n in names))
    ).first()
    return {name for name, present in zip(names, found or (), strict=False) if present}


def main_commits(conn) -> list[tuple[str, str, str]]:
    from sqlalchemy import text

    return [
        tuple(row)
        for row in conn.execute(
            text(
                "select r.id, r.tenant_id, f.commit_sha from code_repo r "

                "join code_ref f on f.repo_id = r.id and f.name = 'refs/heads/' || r.default_branch "
                "order by r.id"
            )
        ).all()
    ]


def current_versions(conn, *, has_deleted_at: bool | None = None) -> list[tuple[str, str, str]]:
    from sqlalchemy import text

    if has_deleted_at is None:
        has_deleted_at = bool(
            conn.execute(
                text(
                    "select exists (select 1 from information_schema.columns "
                    "where table_schema = 'public' and table_name = 'data_version' "
                    "and column_name = 'deleted_at')"
                )
            ).scalar()
        )
    deleted_filter = " and deleted_at is null" if has_deleted_at else ""
    return [
        tuple(row)
        for row in conn.execute(
            text(
                "select source_id, version_id, path from data_version "
                f"where is_current and status = 'ready'{deleted_filter}"
            )
        ).all()
    ]


def read_from_store(repo_id: str, tenant_id: str, sha: str) -> None:




    import db.models  # noqa: F401
    from modules.codebase import keys, storage
    from modules.repository import engine

    store = storage.open_for(
        SimpleNamespace(id=repo_id, tenant_id=tenant_id), keys.keyring(tenant_id)
    )
    engine.files_at(store, sha)


def code_problems(
    rows: Iterable[tuple[str, str, str]], read: Callable[[str, str, str], None]
) -> list[str]:
    problems = []
    for repo_id, tenant_id, sha in rows:
        try:
            read(repo_id, tenant_id, sha)
        except Exception as error:
            problems.append(
                f"仓库 {repo_id}（租户 {tenant_id}）的 main 指向 {sha[:12]}，"
                f"代码对象存储里读不到（{type(error).__name__}）"
            )
    return problems


def missing_versions(rows: Iterable[tuple[str, str, str]], data_root: Path) -> list[str]:

    return [
        f"{source}/{version}"
        for source, version, path in rows
        if not Path(path).is_dir() and not (data_root / source / version).is_dir()
    ]


def verdict(
    *, code: list[str], missing: list[str], total: int, data_root: Path
) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    if code:
        errors += [
            f"代码对象存储和数据库对不上（{len(code)} 个仓库的 main 读不到）：",
            *code[:10],
            HINT,
        ]
    if total and len(missing) == total:
        errors += [
            f"数据卷和数据库对不上：库里 {total} 个当前数据版本，DATA_ROOT={data_root} 里一个都找不到。",
            HINT,
        ]
    elif missing:
        warnings.append(
            f"提醒：{len(missing)}/{total} 个当前数据版本的目录不在（{', '.join(missing[:5])}），"
            "对应的表查询会失败，需要重新构建"
        )
    return errors, warnings


def main() -> int:
    from sqlalchemy import create_engine

    from core.settings import get_settings

    settings = get_settings()
    engine = create_engine(settings.database_url)
    try:
        with engine.connect() as conn:
            tables = present_tables(conn)
            commits = main_commits(conn) if {"code_repo", "code_ref"} <= tables else []
            versions = current_versions(conn) if "data_version" in tables else []
    finally:
        engine.dispose()
    data_root = Path(settings.data_root)
    errors, warnings = verdict(
        code=code_problems(commits, read_from_store),
        missing=missing_versions(versions, data_root),
        total=len(versions),
        data_root=data_root,
    )
    for line in warnings:
        print(line, file=sys.stderr)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"数据库与卷一致：{len(commits)} 个仓库的 main、{len(versions)} 个当前数据版本")
    return 0


if __name__ == "__main__":
    sys.exit(main())
