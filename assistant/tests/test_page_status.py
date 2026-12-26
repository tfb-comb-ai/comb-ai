from __future__ import annotations

import asyncio
import uuid

from shuzi_assistant.contracts import PageStatusReport
from shuzi_assistant.page_status import StatusBoard, digest, summarize


def report(content: str, state: str = "ready") -> PageStatusReport:
    return PageStatusReport(
        version=1,
        sha256=digest(content),
        cards=[{"card": "k", "state": state, "query": "q", "title": "收入"}],
        queries=[{"name": "q", "state": "ok", "rows": 3, "ms": 5}],
    )


def test_waits_for_the_matching_content_and_ignores_stale_reports():
    async def run():
        board, aid = StatusBoard(), uuid.uuid4()
        await board.put(aid, report("旧的"))
        waiter = asyncio.create_task(board.wait_for(aid, digest("新的"), timeout=2))
        await asyncio.sleep(0.05)
        assert not waiter.done()
        await board.put(aid, report("新的"))
        return await waiter

    found = asyncio.run(run())
    assert found is not None and summarize(found)["cards"][0]["rows"] == 3


def test_times_out_with_nothing_or_with_the_loading_one():
    async def run():
        board, aid = StatusBoard(), uuid.uuid4()
        nothing = await board.wait_for(aid, digest("x"), timeout=0.05)
        await board.put(aid, report("x", "loading"))
        loading = await board.wait_for(aid, digest("x"), timeout=0.1)
        return nothing, loading

    nothing, loading = asyncio.run(run())
    assert nothing is None and loading is not None and loading.cards[0].state == "loading"


def test_handwritten_cards_are_listed_as_not_checked():

    from shuzi_assistant.page_status import with_unchecked

    content = (
        '<section data-sz="kpi@1" data-card="k"></section>'
        '<section data-card="gap" data-card-title="预算缺口"><script>1</script></section>'
    )
    out = with_unchecked({"status": "reported", "note": "n"}, content)
    assert out["unchecked"] == [{"card": "gap", "title": "预算缺口"}]
    assert "全部正常" in out["note"] and out["note"].startswith("n")
    plain = {"status": "reported", "note": "n"}
    assert with_unchecked(dict(plain), '<section data-sz="kpi@1" data-card="k"></section>') == plain


def test_cards_without_a_script_are_not_listed_as_unchecked():

    from shuzi_assistant.page_status import with_unchecked

    content = (
        '<section data-card="intro" data-card-title="说明"><p>本月口径……</p></section>'
        '<section data-card="gap"><div></div><script>1</script></section>'
    )
    out = with_unchecked({"status": "reported", "note": "n"}, content)
    assert out["unchecked"] == [{"card": "gap"}]
