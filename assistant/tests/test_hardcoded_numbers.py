from __future__ import annotations

import json

from shuzi_assistant.hardcoded import cells_from_llm_text, hardcoded_numbers

CELLS = {"565503.710000", "0.051594495029", "101829.660000", "12", "2026", "-34908.310000"}


def test_a_value_copied_verbatim_is_found_however_it_is_written():
    page = "<td>565,503.71</td><td>565503.71</td><td>565503.710000</td>"
    assert hardcoded_numbers(page, CELLS) == ["565,503.71", "565503.71", "565503.710000"]


def test_negative_values_and_values_inside_scripts_are_found():
    page = "<script>const rows = [{v: -34908.31}, {v: 101829.66}];</script>"
    assert hardcoded_numbers(page, CELLS) == ["34908.31", "101829.66"]


def test_a_truncated_copy_of_a_long_number_is_found_too():

    assert hardcoded_numbers("<b>565,503.7</b>", CELLS) == ["565,503.7"]


def test_small_numbers_years_and_unrelated_numbers_are_left_alone():
    page = (
        "<h1>2026 年报表</h1><div style='width:565px'>第 12 页</div>"
        "<p>共 3 项</p><span>0.05</span><i>#1a2b3c</i>"
    )

    assert hardcoded_numbers(page, CELLS) == []


def test_a_page_that_fetches_at_runtime_has_nothing_to_report():
    page = "<script>shuzi.query({model_id:'m',view:'v',query:{measures:['v.n']}}).then(render)</script>"
    assert hardcoded_numbers(page, CELLS) == []


def test_each_value_is_reported_once_and_at_most_five_are_listed():
    cells = {str(100000 + i) for i in range(20)}
    page = " ".join(str(100000 + i) for i in range(20)) + " 100000 100000"
    found = hardcoded_numbers(page, cells)
    assert len(found) == 5 and len(set(found)) == 5


def test_cells_are_collected_from_what_the_model_was_shown():
    text = json.dumps(
        {
            "query_id": "q1",
            "data": [{"v.region": "西南", "v.n": "101829.660000", "v.c": 7, "v.big": 123456}],
            "annotation": {"measures": {"v.n": {"title": "金额 99999"}}},
        },
        ensure_ascii=False,
    )
    assert cells_from_llm_text(text) == {"101829.660000", "7", "123456"}
    assert cells_from_llm_text("不是 JSON") == set()
    assert cells_from_llm_text(json.dumps({"data": "x"})) == set()


def test_numbers_the_copy_started_with_are_not_reported():

    from shuzi_assistant.hardcoded import new_hardcoded_numbers

    first = "<td>565,503.71</td>"
    assert new_hardcoded_numbers(first + "<p>改了别处</p>", first, CELLS) == []
    assert new_hardcoded_numbers(first + "<td>34908.31</td>", first, CELLS) == ["34908.31"]


def test_a_new_number_is_reported_even_behind_many_old_ones():

    from shuzi_assistant.hardcoded import new_hardcoded_numbers

    cells = [f"{n}1234.56" for n in range(1, 8)]
    old = "".join(f"<td>{c}</td>" for c in cells[:6])
    assert new_hardcoded_numbers(old + f"<td>{cells[6]}</td>", old, cells) == [cells[6]]
