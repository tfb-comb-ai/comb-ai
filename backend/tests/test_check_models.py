from __future__ import annotations

import pytest

from modules.data_platform import member_sql
from scripts import check_models


@pytest.mark.parametrize(
    ("over", "line"),
    [
        ({"meta": {"title": "单价{元}"}}, "表 t / 附加信息（meta） / 显示名：去掉文字里的花括号"),
        ({"meta": {"{a}": "x"}}, "表 t / 附加信息（meta）：这个键名里不要有"),
        (
            {"dimensions": [{"name": "d", "sql": "{CUBE}.a ~ '\\d'"}]},
            "表 t / 维度 d / SQL：SQL 里的反斜杠写成两个",
        ),
        (
            {"measures": [{"name": "m", "type": "count", "sql": "{CUBE}.a ~ 'a{2}'"}]},
            "表 t / 度量 m / SQL：SQL 的花括号只用来引用表和字段",
        ),
        ({"segments": [{"name": "s", "sql": "{gone} = 1"}]}, "表 t / 筛选 s / SQL：花括号里的名字"),
        ({"meta": {"a": {"b": "{x}"}}}, "表 t / 附加信息（meta） / a / b：去掉文字里的花括号"),
        ({"public": "a b"}, "表 t / public：这里只写字段名"),
    ],
)
def test_each_problem_says_where_and_how_to_fix(over: dict, line: str) -> None:
    (found,) = check_models.check({"cubes": [{"name": "t", "sql": "SELECT 1 AS a", **over}]})
    assert found.startswith(line)


def test_direct_models_get_the_complete_expression_hint() -> None:
    member = {"name": "d", "sql": "({CUBE}.a"}
    cube = {"name": "t", "data_source": "wh_hive_" + "0" * 16, "dimensions": [member]}
    assert check_models.check({"cubes": [cube]}) == [
        f"表 t / 维度 d / SQL：{check_models.OTHERWISE}"
    ]
    assert member_sql.problems({"cubes": [{"name": "t", "title": "收入（元）"}]}, None) == []
