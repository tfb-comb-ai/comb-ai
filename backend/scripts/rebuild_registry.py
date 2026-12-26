#!/usr/bin/env python


from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import create_engine, select  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

from core.settings import get_settings  # noqa: E402
from db.models import DataVersion, TableAsset  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="从 manifest 重建版本注册表")
    parser.add_argument("--dry-run", action="store_true", help="只打印，不写库")
    args = parser.parse_args()

    settings = get_settings()
    root = Path(settings.data_root)
    if not root.is_dir():
        print(f"数据目录不存在：{root}")
        return 1

    engine = create_engine(settings.database_url)
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    added = orphan = 0

    with factory() as session:
        known = {d.id for d in session.scalars(select(TableAsset))}
        for directory in sorted(p for p in root.iterdir() if p.is_dir()):
            manifests = sorted(v for v in directory.iterdir() if (v / "_manifest.json").is_file())
            if not manifests:
                continue
            if directory.name not in known:
                orphan += 1
                print(
                    f"⚠ {directory.name}：磁盘上有 {len(manifests)} 个版本，"
                    f"但库里没有这个数据集。主键和列定义不在 manifest 里，"
                    f"要先到「数据接入 → 数据集」把它建回来。"
                )
                continue

            existing = {
                row.version_id
                for row in session.scalars(
                    select(DataVersion).where(DataVersion.source_id == directory.name)
                )
            }
            missing = [
                v
                for v in manifests
                if json.loads((v / "_manifest.json").read_text())["version_id"] not in existing
            ]
            if not missing:
                print(f"✓ {directory.name}：{len(manifests)} 个版本都已登记")
                continue

            for index, version_dir in enumerate(missing):
                payload = json.loads((version_dir / "_manifest.json").read_text())

                is_latest = index == len(missing) - 1 and not existing
                if not args.dry_run:
                    session.add(
                        DataVersion(
                            source_id=directory.name,
                            version_id=payload["version_id"],
                            path=str(version_dir.resolve()),
                            status="ready",
                            row_counts=payload["row_counts"],
                            is_current=is_latest,
                            created_at=datetime.fromisoformat(
                                payload["created_at"].replace("Z", "+00:00")
                            ),
                        )
                    )
                added += 1
            print(f"+ {directory.name}：补登 {len(missing)} 个版本")

        if args.dry_run:
            session.rollback()
        else:
            session.commit()

    verb = "会补登" if args.dry_run else "已补登"
    print(f"\n{verb} {added} 个版本；{orphan} 个数据集在磁盘上但库里没有配置。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
