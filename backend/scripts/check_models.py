from __future__ import annotations

import importlib.util
import os
import re
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent

sys.path[:0] = [os.getcwd(), str(HERE.parent)]


def _beside(name: str, file: str) -> None:

    if (HERE / file).is_file():
        spec = importlib.util.spec_from_file_location(name, HERE / file)
        assert spec and spec.loader
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
        setattr(importlib.import_module(name.rpartition(".")[0]), file.removesuffix(".py"), module)


_beside("core.sql_gate", "sql_gate.py")
_beside("modules.data_platform.member_sql", "member_sql.py")

from sqlalchemy import text  # noqa: E402

from db.session import get_engine  # noqa: E402
from modules.data_platform import member_sql, warehouse  # noqa: E402

ONLINE = """
    SELECT m.id, m.draft->>'name', w.name, a.model
    FROM semantic_model m
    JOIN semantic_model_release r ON r.id = m.published_release_id
    JOIN cube_model_artifact a ON a.id = r.artifact_id
    LEFT JOIN workspace w ON w.id = m.space_id
    ORDER BY w.name, m.id
"""

PLACES = {
    **{"cubes": "表", "views": "视图", "dimensions": "维度", "measures": "度量"},
    **{"segments": "筛选", "joins": "关联", "pre_aggregations": "预聚合"},
}
FIELDS = {"title": "显示名", "description": "说明", "meta": "附加信息（meta）", "sql": "SQL"}


FIXES = (
    ("键：", "这个键名里不要有花括号和反斜杠"),
    ("SQL 以外的文字不能有花括号", "去掉文字里的花括号 { }，可以换成圆括号"),
    ("文字里的反斜杠", "去掉文字末尾或引号前面的反斜杠"),
    ("有不支持的反斜杠写法", "SQL 里的反斜杠写成两个，例如 \\d 写成 \\\\d"),
    ("反斜杠后面不能紧跟花括号", "把反斜杠和花括号隔开，或换一种不用它们的写法"),
    ("末尾不能是反斜杠", "去掉 SQL 末尾的反斜杠"),
    ("只能写在列名的位置", "花括号引用只能用在列的位置，不要放进引号或注释里"),
    (
        "花括号里只能写",
        "SQL 的花括号只用来引用表和字段，前后不要紧挨着引号；"
        "字符串或正则里要用花括号的，换一种写法，例如 [0-9]{2} 写成 [0-9][0-9]",
    ),
    ("引用的表或成员不在模型里", "花括号里的名字改成模型里已有的表或字段"),
    ("筛选下推", "筛选下推里只写表名和字段名"),
    ("这里只能", "这里只写字段名、true / false 或数字"),
    ("单引号要写成两个", "文字里的单引号写成两个"),
    ("别名只能", "别名只用文字、数字、空格、下划线、点和横线"),
    ("字段名只能用", "属性名只用字母、数字和下划线"),
)
OTHERWISE = "改成一条完整的表达式：括号和引号成对，末尾不带注释和分号，不用少见的数据库特有语法"


def place(where: str) -> str:

    parts, out = where.split("."), []
    while len(parts) > 1 and parts[0] in PLACES:
        out.append(f"{PLACES[parts[0]]} {parts[1]}")
        parts = parts[2:]

    out += [FIELDS.get(part, part) for part in parts if re.fullmatch(r"[\w\[\]-]+", part)]
    return " / ".join(out)


def fix(reason: str) -> str:
    return next((how for mark, how in FIXES if mark in reason), OTHERWISE)


def check(model: dict[str, Any]) -> list[str]:

    sources = [str(cube.get("data_source") or "") for cube in model.get("cubes") or []]
    kinds = [found[1] for name in sources if (found := warehouse.DATASOURCE.fullmatch(name))]
    found = member_sql.findings(model, kinds[0] if kinds else None)
    return list(dict.fromkeys(f"{place(item.where)}：{fix(item.reason)}" for item in found))


def main() -> int:
    total = bad = 0
    with get_engine().connect() as db:
        db.execute(text("SET TRANSACTION READ ONLY"))
        for code, name, space, model in db.execute(text(ONLINE)):
            total += 1
            if lines := check(model):
                bad += 1
                print(f"要改：空间「{space or '平台'}」的模型「{name or code}」（{code}）")
                for line in lines:
                    print(f"    {line}")
    print(f"已上线的模型 {total} 个，要改 {bad} 个")
    return int(bad > 0)


if __name__ == "__main__":
    sys.exit(main())
