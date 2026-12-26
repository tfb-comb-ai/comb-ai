from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import text  # noqa: E402
from sqlalchemy.exc import IntegrityError  # noqa: E402

from db.session import get_engine  # noqa: E402

PATTERN = (
    r"^(user_id|owner_id|actor_id|created_by|updated_by|author_id|approved_by|"
    r"requested_by|subject_id|recipient_user_id|manager_id)$"
)


def _move(conn, name, schema, table, column, ctid, new) -> str:  # type: ignore[no-untyped-def]

    savepoint = conn.begin_nested()
    try:
        conn.execute(
            text(f'UPDATE {name} SET "{column}" = :new WHERE ctid = :c'), {"new": new, "c": ctid}
        )
        savepoint.commit()
        return "moved"
    except IntegrityError as error:
        savepoint.rollback()
        state = getattr(error.orig, "sqlstate", "")
    if state == "23505":
        return "duplicate"
    if state != "23503":
        raise RuntimeError(f"{name} 改不了：{state}")
    cols = [
        r[0]
        for r in conn.execute(
            text(
                "SELECT column_name FROM information_schema.columns WHERE table_schema = :s "
                "AND table_name = :t AND is_generated = 'NEVER' ORDER BY ordinal_position"
            ),
            {"s": schema, "t": table},
        )
    ]
    listed = ", ".join(f'"{c}"' for c in cols)
    values = ", ".join(":new" if c == column else f'"{c}"' for c in cols)
    savepoint = conn.begin_nested()
    try:
        conn.execute(
            text(f"INSERT INTO {name} ({listed}) SELECT {values} FROM {name} WHERE ctid = :c"),
            {"new": new, "c": ctid},
        )
        savepoint.commit()
        return "copied"
    except IntegrityError as error:
        savepoint.rollback()
        return "duplicate" if getattr(error.orig, "sqlstate", "") == "23505" else "later"


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="合并两个账号")
    parser.add_argument("--keep", required=True, help="留下的账号（用户编码）")
    parser.add_argument("--drop", required=True, help="并进去、然后停用的账号（用户编码）")
    parser.add_argument("--tenant", default="default")
    parser.add_argument("--commit", action="store_true", help="不加就只演练，最后回滚")
    args = parser.parse_args(argv)

    with get_engine().connect() as conn:
        tx = conn.begin()
        users = {
            r.code: r
            for r in conn.execute(
                text("SELECT * FROM app_user WHERE tenant_id = :t AND code IN (:a, :b)"),
                {"t": args.tenant, "a": args.keep, "b": args.drop},
            )
        }
        if args.keep not in users or args.drop not in users or args.keep == args.drop:
            print(f"找不到账号：要两个不同的、都在租户 {args.tenant} 里", file=sys.stderr)
            return 2
        keep, drop = users[args.keep], users[args.drop]
        print(f"留下 {keep.code} ({keep.id})，并入并停用 {drop.code} ({drop.id})")

        columns = conn.execute(
            text(
                "SELECT n.nspname, c.relname, a.attname FROM pg_attribute a "
                "JOIN pg_class c ON c.oid = a.attrelid "
                "JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname IN ('public', 'assistant') AND c.relkind IN ('r', 'p') "
                "AND a.attnum > 0 AND NOT a.attisdropped AND a.attname ~ :p "
                "AND a.atttypid IN ('varchar'::regtype, 'text'::regtype) ORDER BY 1, 2, 3"
            ),
            {"p": PATTERN},
        ).all()

        pending: list[tuple[str, str, str, object]] = []
        for schema, table, column in columns:
            name = f'"{schema}"."{table}"'
            if not conn.execute(
                text("SELECT has_table_privilege(:n, 'SELECT, INSERT, UPDATE, DELETE')"),
                {"n": name},
            ).scalar():
                print(f"  跳过 {schema}.{table}.{column}：连库账号没有写权限")
                continue
            where = f'"{column}" = :old'
            if (schema, table, column) == ("public", "workspace", "owner_id"):
                where += " AND kind <> 'personal'"
            for (ctid,) in conn.execute(
                text(f"SELECT ctid FROM {name} WHERE {where}"), {"old": drop.id}
            ):
                pending.append((schema, table, column, ctid))

        stats: dict[str, list[int]] = {}
        retire: list[tuple[str, object]] = []
        while pending:
            left = []
            for schema, table, column, ctid in pending:
                name, key = f'"{schema}"."{table}"', f"{schema}.{table}.{column}"
                count = stats.setdefault(key, [0, 0, 0])
                outcome = _move(conn, name, schema, table, column, ctid, keep.id)
                if outcome == "moved":
                    count[0] += 1
                elif outcome == "copied":
                    count[0] += 1
                    retire.append((name, ctid))
                elif outcome == "duplicate":
                    conn.execute(text(f"DELETE FROM {name} WHERE ctid = :c"), {"c": ctid})
                    count[1] += 1
                else:
                    left.append((schema, table, column, ctid))
            if len(left) == len(pending):
                for schema, table, column, _ in left:
                    stats[f"{schema}.{table}.{column}"][2] += 1
                break
            pending = left
        for name, ctid in retire:
            conn.execute(text(f"DELETE FROM {name} WHERE ctid = :c"), {"c": ctid})
        for key, (moved, dropped, stuck) in stats.items():
            note = f"，重复删掉 {dropped} 行" if dropped else ""
            note += f"，改不了 {stuck} 行（留在旧账号）" if stuck else ""
            print(f"  {key}: 改了 {moved} 行{note}")

        conn.execute(
            text(
                "UPDATE app_user SET enabled = false, auth_version = auth_version + 1, "
                "email = NULL, "
                "source_provider_id = NULL, external_id = NULL, "
                "remark = concat_ws('；', nullif(remark, ''), CAST(:note AS text)) WHERE id = :id"
            ),
            {"id": drop.id, "note": f"已合并到 {keep.code}"},
        )
        conn.execute(
            text(
                "UPDATE app_user SET email = coalesce(email, :email), "
                "email_verified = email_verified "
                "OR (email IS NULL AND CAST(:verified AS boolean)), "
                "source_provider_id = coalesce(source_provider_id, :provider), "
                "external_id = coalesce(external_id, :external), "
                "role = CASE WHEN CAST(:role AS text) = 'admin' THEN 'admin' ELSE role END "
                "WHERE id = :id"
            ),
            {
                "id": keep.id,
                "email": drop.email,
                "verified": drop.email_verified,
                "provider": drop.source_provider_id,
                "external": drop.external_id,
                "role": drop.role,
            },
        )
        after = conn.execute(
            text("SELECT code, email, role, enabled FROM app_user WHERE id IN (:a, :b)"),
            {"a": keep.id, "b": drop.id},
        ).all()
        for row in after:
            print(
                f"  账号 {row.code}: 邮箱 {row.email}，角色 {row.role}，"
                f"{'启用' if row.enabled else '停用'}"
            )

        if args.commit:
            tx.commit()
            print("已提交。两个账号的登录都失效了，用 SSO 重新登录即可。")
        else:
            tx.rollback()
            print("只是演练，已回滚。确认无误后加 --commit 再跑一次。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
