"""开通非默认租户在查询副本库里的只读角色（多租户方案 §5.4）。平台运营方用，开通租户时跑一次。

    cd backend && CUBE_SNAPSHOT_ADMIN_URL='postgresql+psycopg://管理员@主机/cube_snapshots' \\
        .venv/bin/python scripts/tenant_snapshot_reader.py 租户

管理连接要能建角色、给库授权（库的属主或超级用户）；scheduler 的写库账号刻意没有这个权限。
可以重复跑：角色已有就重置口令（Cube 的连接池会继续用旧口令到连接回收为止，重置后建议重启 Cube）。
开通之前，这个租户的查询副本不发布，它的模型查不出数。
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import create_engine  # noqa: E402

import db.models  # noqa: E402, F401
from db.models import AuditLog  # noqa: E402
from db.session import session_scope  # noqa: E402
from modules.data_platform import snapshot_readers  # noqa: E402


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print(__doc__)
        return 2
    url = os.environ.get("CUBE_SNAPSHOT_ADMIN_URL")
    if not url:
        print("要设 CUBE_SNAPSHOT_ADMIN_URL（查询副本库的管理连接）")
        return 2
    tenant = argv[0]
    admin = create_engine(url)
    try:
        with session_scope() as session:
            role = snapshot_readers.provision(admin, session, tenant)
            session.add(
                AuditLog(
                    actor_type="system",
                    actor_id="tenant_snapshot_reader.py",
                    action="tenant.snapshot_reader.provision",
                    resource=tenant,
                    detail={"role": role},
                )
            )
    finally:
        admin.dispose()
    print(f"{tenant}：只读角色 {role}，数据源 {snapshot_readers.data_source(tenant)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
