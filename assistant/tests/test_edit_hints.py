from shuzi_assistant.edit_hints import many_hint, miss_hint, nearest, occurrences

PAGE = (
    "<html><head><title>商品销售经营看板</title></head><body>"
    '<h1 class="sz-title" style="font-size: 26px">商品销售经营看板</h1>'
    '<p class="sz-sub">基于商品销售模型</p></body></html>'
)


def test_nearest_shows_the_tag_as_it_is_now_after_the_user_edited_it():

    snippet = nearest(PAGE, '<h1 class="sz-title">商品销售经营看板</h1>')
    assert snippet is not None
    assert '<h1 class="sz-title" style="font-size: 26px">商品销售经营看板</h1>' in snippet


def test_no_hint_when_nothing_on_the_page_looks_like_it():
    assert nearest(PAGE, "完全不相干的一句话XYZ") is None
    assert miss_hint(PAGE, "完全不相干的一句话XYZ") == ""


def test_long_needle_is_cut_around_the_best_overlap():
    page = "前" * 2000 + "关键的那一段文字" + "后" * 2000
    snippet = nearest(page, "关键的那一段文字" + "别" * 1000)
    assert snippet is not None and "关键的那一段文字" in snippet and len(snippet) <= 300


def test_many_hint_lists_each_place_with_context():
    spots = occurrences(PAGE, "商品销售经营看板")
    assert len(spots) == 2
    assert "<title>" in spots[0] and "sz-title" in spots[1]
    hint = many_hint(PAGE, "商品销售经营看板")
    assert "1. <<<" in hint and "2. <<<" in hint
