from __future__ import annotations

import argparse
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select  # noqa: E402

from contracts.user import UserCreate  # noqa: E402
from db.models import AppUser  # noqa: E402
from db.session import session_scope  # noqa: E402
from modules.governance import spaces, users  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="创建或提升一个管理员账号")
    parser.add_argument("code", help="登录码，通常是邮箱 @ 前面那截")
    parser.add_argument("--email", default="", help="邮箱。填了之后这个人用 SSO 登录会认领这一行")
    parser.add_argument("--name", default="", help="显示名")
    parser.add_argument("--tenant", default="default")
    args = parser.parse_args()

    password = getpass.getpass("口令（至少 8 位）：")
    if len(password) < 8:
        print("口令太短", file=sys.stderr)
        return 1
    if password != getpass.getpass("再输一遍："):
        print("两次输入不一致", file=sys.stderr)
        return 1

    with session_scope() as session:
        existing = session.execute(
            select(AppUser).where(AppUser.tenant_id == args.tenant, AppUser.code == args.code)
        ).scalar_one_or_none()
        if existing is not None:
            existing.role = "admin"
            existing.enabled = True
            users.set_password(session, existing, password)
            user = existing
            print(f"已把「{args.code}」提升为管理员并重置口令")
        else:
            user = users.create_user(
                session,
                args.tenant,
                UserCreate(
                    code=args.code,
                    email=args.email,
                    display_name=args.name or args.code,
                    role="admin",
                    password=password,
                ),
            )
            print(f"已创建管理员「{args.code}」")
        spaces.remember_person(session, args.tenant, user.id, user.display_name or user.code)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
