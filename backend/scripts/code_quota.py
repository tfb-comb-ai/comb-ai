from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import db.models  # noqa: E402, F401
from db.code_models import TenantQuota  # noqa: E402
from db.models import AuditLog  # noqa: E402
from db.session import session_scope  # noqa: E402
from modules.codebase import quota  # noqa: E402


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="租户的代码仓库配额")
    parser.add_argument("action", choices=["show", "set"])
    parser.add_argument("tenant")
    parser.add_argument("--files", type=int)
    parser.add_argument("--mib", type=int, help="单仓库大小上限（MiB，按主线文件字节数算）")
    parser.add_argument("--changes", type=int, help="每个仓库未关闭的变更数上限")
    parser.add_argument("--reset", action="store_true", help="删掉这个租户的配额，回到缺省值")
    args = parser.parse_args(argv)
    with session_scope() as session:
        if args.action == "set":
            row = session.get(TenantQuota, args.tenant)
            if args.reset:
                if row is not None:
                    session.delete(row)
            else:
                if row is None:
                    row = TenantQuota(tenant_id=args.tenant, updated_by="code_quota.py")
                    session.add(row)
                if args.files is not None:
                    row.max_repo_files = args.files
                if args.mib is not None:
                    row.max_repo_bytes = args.mib * 1024 * 1024
                if args.changes is not None:
                    row.max_open_changes = args.changes
            session.add(
                AuditLog(
                    actor_type="system",
                    actor_id="code_quota.py",
                    action="code.quota.set",
                    resource=args.tenant,
                    detail={
                        "files": args.files,
                        "mib": args.mib,
                        "changes": args.changes,
                        "reset": args.reset,
                    },
                )
            )
            session.flush()
        current = quota.of(session, args.tenant)
        print(
            f"{args.tenant}：文件 {current.files} 个，大小 {current.bytes // 1024 // 1024} MiB，"
            f"未关闭变更 {current.open_changes} 个"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
