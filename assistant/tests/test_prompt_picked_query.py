from datetime import date

from shuzi_assistant.contracts import ChatContextItem
from shuzi_assistant.prompt import build_system_prompt

ART = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
QUERY = {"model_id": "m", "view": "v", "query": {"measures": ["v.gmv"]}}


def item(**over) -> ChatContextItem:
    return ChatContextItem(
        kind="element",
        id=f"{ART}#k",
        label="净销售收入",
        element={
            "artifact_id": ART,
            "version": 2,
            "card": "k",
            "path": "section",
            "tag": "section",
            "text": "6,339,797.65",
        },
        **over,
    )


def runtime(context: list[ChatContextItem]) -> str:
    text = build_system_prompt(
        today=date(2026, 11, 16), timezone="Asia/Shanghai", locale="zh-CN", context=context
    )
    return text.split("## 当前环境")[1]


def test_picked_card_with_its_query_says_rerun_it_with_cube_query():
    lines = runtime([item(query=QUERY)]).splitlines()
    hint = [line for line in lines if "cube_query 重跑" in line]
    assert len(hint) == 1 and "不要只复述页面上显示的数字" in hint[0]

    assert lines.index(hint[0]) > next(
        i for i, line in enumerate(lines) if line.startswith("    位置：")
    )


def test_no_rerun_hint_without_a_query():
    assert "cube_query 重跑" not in runtime([item()])
