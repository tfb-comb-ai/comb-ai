from __future__ import annotations

import uuid
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from shuzi_assistant import store
from shuzi_assistant.app import create_app
from shuzi_assistant.compaction import SUMMARY_PROMPT, compact, render_transcript, should_compact
from shuzi_assistant.config import Settings
from shuzi_assistant.db import Database
from shuzi_assistant.models import MessageRow, SessionRow
from shuzi_assistant.platform import PlatformClient
from shuzi_assistant.types import NewMessage
from tests.conftest import TEST_URL
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import detail, submit
from tests.test_chat import ME, new_session, post, run_db

AMOUNT = "123456789012345678.129"


def row(role: str, text: str, parts: list[dict] | None = None, mid: uuid.UUID | None = None):
    return SimpleNamespace(
        id=mid or uuid.uuid4(),
        role=role,
        parts=parts or [{"type": "text", "text": text}],
    )


def conversation(turns: int):

    out = []
    for i in range(turns):
        out.append(row("user", f"问题{i}"))
        out.append(row("assistant", f"回答{i}"))
    return out


class Spy:
    def __init__(self, result: str = "摘要正文") -> None:
        self.seen: list[str] = []
        self.result = result

    async def __call__(self, transcript: str) -> str:
        self.seen.append(transcript)
        return self.result


def test_should_compact_needs_a_known_window_and_the_threshold():
    assert should_compact(8_000, 10_000, 0.8) is True
    assert should_compact(7_999, 10_000, 0.8) is False
    assert should_compact(10**9, None, 0.8) is False
    assert should_compact(0, 0, 0.8) is False


def test_transcript_has_text_and_tool_names_but_never_query_result_rows():
    cube = row(
        "assistant",
        "",
        [
            {
                "type": "tool-cube_query",
                "toolCallId": "c1",
                "state": "output-available",
                "input": {"model_id": "m", "view": "v", "query": {"measures": ["v.amount"]}},
                "output": {"queryId": "c1", "columns": ["v.amount"], "rowCount": 1},
            },
            {"type": "text", "text": "共 1 行"},
        ],
    )
    text = render_transcript([row("user", "营收"), cube], existing_summary="更早：用户在看估值")
    assert "更早：用户在看估值" in text and "营收" in text and "共 1 行" in text
    assert "查询 c1 m.v" in text and "v.amount" in text
    assert AMOUNT not in text


def test_transcript_describes_a_compare_by_its_arguments_not_its_compiled_query():
    from tests.support.compare import COMPARE_ARGS, COMPILED

    compare = row(
        "assistant",
        "",
        [
            {
                "type": "tool-cube_compare",
                "toolCallId": "c1",
                "state": "output-available",
                "input": COMPARE_ARGS,
                "output": {"queryId": "c1", "columns": [], "rowCount": 2, "request": COMPILED},
            }
        ],
    )
    text = render_transcript([row("user", "为什么涨了"), compare], existing_summary=None)
    assert "对比 valuation.v：v.amount，按v.region" in text
    assert "overlay" not in text and "x_c0" not in text


async def test_compact_summarizes_everything_before_the_recent_tail_and_stops_at_a_user_row():
    branch = conversation(6)
    spy = Spy()
    result = await compact(branch, existing_summary=None, keep_recent=4, summarizer=spy, limit=1000)
    assert result is not None

    assert result.through == branch[7].id
    assert "问题0" in spy.seen[0] and "回答3" in spy.seen[0] and "问题4" not in spy.seen[0]


async def test_compact_does_nothing_when_there_is_not_enough_to_summarize():
    spy = Spy()
    lone = conversation(1)[:1]
    assert (
        await compact(lone, existing_summary=None, keep_recent=6, summarizer=spy, limit=1000)
        is None
    )
    assert spy.seen == []


async def test_a_short_conversation_can_still_be_compacted():

    two = conversation(2)
    spy = Spy()
    result = await compact(two, existing_summary=None, keep_recent=6, summarizer=spy, limit=1000)
    assert result is not None and result.through == two[1].id, "退到最后一个用户消息之前"
    assert "回答0" in spy.seen[0] and "问题1" not in spy.seen[0]
    one = conversation(1)
    result = await compact(one, existing_summary=None, keep_recent=6, summarizer=spy, limit=1000)
    assert result is not None and result.through == one[1].id


async def test_summary_is_capped_and_an_old_summary_is_part_of_the_input():
    spy = Spy("长" * 5000)
    result = await compact(
        conversation(6), existing_summary="旧摘要内容", keep_recent=4, summarizer=spy, limit=300
    )
    assert result is not None and len(result.summary) <= 300
    assert "旧摘要内容" in spy.seen[0]


pytestmark_integration = pytest.mark.integration


ASKED: list[str | None] = []


def build(script: Script, mcp: str, *, window: int | None, summarizer) -> TestClient:
    def handler(request: httpx.Request) -> httpx.Response:
        who = {"tenant_id": "default", "actor_id": "u1", "role": "viewer", "display_name": "张三"}
        if request.url.path == "/api/v1/auth/me":
            return httpx.Response(200, json=who)
        if request.url.path == "/api/v1/ai/llm/info":
            if window is None:
                return httpx.Response(404, json={})
            return httpx.Response(200, json={"model": "m", "context_window": window})
        return httpx.Response(404)

    app = create_app(
        platform=PlatformClient("http://platform", transport=httpx.MockTransport(handler)),
        db=Database(TEST_URL),
        model_factory=lambda principal, model_id=None: script.model(),
        summarizer=lambda principal, model_id=None: (ASKED.append(model_id), summarizer)[1],
        settings=Settings(
            platform_url=mcp, database_url=TEST_URL, compact_threshold=0.8, keep_recent=4
        ),
    )
    return TestClient(app)


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def seed_long_session(used: int) -> tuple[uuid.UUID, list[uuid.UUID]]:

    sid = new_session()
    ids: list[uuid.UUID] = []

    async def go(s):
        parent = None
        for i in range(5):
            for role, text in (("user", f"问题{i}"), ("assistant", f"回答{i}")):
                usage = {"input_tokens": used} if (role == "assistant" and i == 4) else None
                [made] = await store.append_messages(
                    s,
                    sid,
                    parent,
                    [
                        NewMessage(
                            id=uuid.uuid4(),
                            role=role,
                            parts=[{"type": "text", "text": text}],
                            usage=usage,
                        )
                    ],
                )
                parent = made.id
                ids.append(made.id)

    run_db(go)
    return sid, ids


def received_text(script: Script) -> str:
    return " ".join(
        str(getattr(p, "content", "")) + str(getattr(m, "instructions", "") or "")
        for messages in script.received
        for m in messages
        for p in getattr(m, "parts", [])
    )


@pytest.mark.integration
def test_chat_compacts_first_when_the_context_is_nearly_full(mcp):
    sid, ids = seed_long_session(used=9_000)
    spy = Spy("用户在对比各区域营收；口径：账面价值")
    script = Script(("text", "好的"))
    with build(script, mcp, window=10_000, summarizer=spy) as client:
        body, _ = submit(sid, "接着看华东")
        assert post(client, body).status_code == 200
        data = detail(client, sid)
    assert len(spy.seen) == 1
    seen = received_text(script)
    assert "用户在对比各区域营收" in seen
    assert "问题0" not in seen and "回答1" not in seen
    assert "问题4" in seen and "接着看华东" in seen
    assert data["session"]["compacted_through"] is not None
    assert data["summary"] == "用户在对比各区域营收；口径：账面价值"

    async def count(s):
        return len((await s.scalars(select(MessageRow).where(MessageRow.session_id == sid))).all())

    assert run_db(count) >= 11


@pytest.mark.integration
def test_below_the_threshold_nothing_happens(mcp):
    sid, _ = seed_long_session(used=2_000)
    spy = Spy()
    with build(Script(("text", "好")), mcp, window=10_000, summarizer=spy) as client:
        body, _ = submit(sid, "继续")
        post(client, body)
    assert spy.seen == []


@pytest.mark.integration
def test_a_failing_summarizer_does_not_block_the_message_or_lose_history(mcp):
    sid, _ = seed_long_session(used=9_500)

    async def boom(transcript: str) -> str:
        raise RuntimeError("摘要服务不可用")

    script = Script(("text", "好的"))
    with build(script, mcp, window=10_000, summarizer=boom) as client:
        body, _ = submit(sid, "继续")
        assert post(client, body).status_code == 200
    seen = received_text(script)
    assert "问题0" in seen and "继续" in seen
    session = run_db(lambda s: s.get(SessionRow, sid))
    assert session.summary is None and session.compacted_through is None


@pytest.mark.integration
def test_manual_compaction_is_owner_only_and_respects_the_busy_lock(mcp):
    sid, _ = seed_long_session(used=100)
    spy = Spy("手动摘要")
    with build(Script(("text", "x")), mcp, window=10_000, summarizer=spy) as client:

        def call(token="tok-ok"):
            return client.post(
                f"/api/v1/assistant/sessions/{sid}/compact",
                headers={"Authorization": f"Bearer {token}"},
            )

        theirs = new_session(ME.__class__("default", "u2", "viewer", "李四", "t"))
        other = client.post(
            f"/api/v1/assistant/sessions/{theirs}/compact",
            headers={"Authorization": "Bearer tok-ok"},
        )
        assert other.status_code == 404
        ok = call()
        assert ok.status_code == 200 and ok.json()["compacted"] is True
        assert len(spy.seen) == 1

        async def hold(s):
            return await store.try_acquire_busy(s, sid)

        assert run_db(hold) is True
        assert call().status_code == 409


@pytest.mark.integration
def test_a_branch_that_does_not_contain_the_boundary_ignores_the_summary(mcp):
    sid, ids = seed_long_session(used=9_000)
    spy = Spy("只属于旧分支的摘要")
    script = Script(("text", "一"), ("text", "二"))
    with build(script, mcp, window=10_000, summarizer=spy) as client:
        body, _ = submit(sid, "接着看")
        post(client, body)

        edited, _ = submit(sid, "换个问法", edit_message_id=ids[2])
        post(client, edited)
    last = " ".join(
        str(getattr(p, "content", "")) + str(getattr(m, "instructions", "") or "")
        for m in script.received[-1]
        for p in getattr(m, "parts", [])
    )
    assert "只属于旧分支的摘要" not in last


@pytest.mark.integration
def test_context_says_where_the_summary_ends_so_the_ui_can_draw_the_divider(mcp):
    sid, ids = seed_long_session(used=100)
    with build(Script(("text", "x")), mcp, window=10_000, summarizer=Spy("手动摘要")) as client:
        headers = {"Authorization": "Bearer tok-ok"}
        base = f"/api/v1/assistant/sessions/{sid}"
        before = client.get(f"{base}/context", headers=headers).json()
        assert before["summary"] is None and before["kept_from"] is None
        assert client.post(f"{base}/compact", headers=headers).status_code == 200
        after = client.get(f"{base}/context", headers=headers).json()

    assert after["compacted"] is True and after["summary"] == "手动摘要"
    assert after["kept_from"] == str(ids[6])


@pytest.mark.integration
def test_context_on_a_branch_without_the_boundary_has_no_summary(mcp):
    sid, ids = seed_long_session(used=9_000)
    script = Script(("text", "一"), ("text", "二"))
    with build(script, mcp, window=10_000, summarizer=Spy("旧分支的摘要")) as client:
        body, _ = submit(sid, "接着看")
        post(client, body)
        edited, _ = submit(sid, "换个问法", edit_message_id=ids[2])
        post(client, edited)
        context = client.get(
            f"/api/v1/assistant/sessions/{sid}/context", headers={"Authorization": "Bearer tok-ok"}
        ).json()
    assert context["compacted"] is False
    assert context["summary"] is None and context["kept_from"] is None


def test_summary_prompt_asks_for_the_structured_sections():
    for section in (
        "目标",
        "约束与偏好",
        "进展",
        "关键决定",
        "下一步",
        "关键上下文",
        "查询编号",
        "回执",
    ):
        assert section in SUMMARY_PROMPT, section


def test_transcript_keeps_query_ids_proposals_and_receipts_but_not_rows():
    cube = row(
        "assistant",
        "",
        [
            {
                "type": "tool-cube_query",
                "toolCallId": "q7",
                "state": "output-available",
                "input": {"model_id": "m", "view": "v", "query": {"measures": ["v.amount"]}},
                "output": {"queryId": "q7", "columns": ["v.amount"], "rowCount": 1},
            },
            {
                "type": "tool-propose_edit",
                "toolCallId": "e1",
                "state": "output-available",
                "input": {"summary": "订单表取 2", "edits": [{"kind": "dataset", "code": "sales"}]},
            },
        ],
    )
    receipt = row(
        "user",
        '[[edit-receipt]]{"v":1,"call":"e1:abc","items":[{"kind":"dataset","code":"sales","status":"applied"}]}\n'
        "浏览器的写入结果（不是用户说的话）：\n- 数据集 sales：applied",
    )
    text = render_transcript([row("user", "改订单表"), cube, receipt], existing_summary=None)
    assert "q7" in text and "订单表取 2" in text and "dataset sales" in text
    assert "回执" in text and "applied" in text and '{"v":1' not in text


def test_keep_instructions_go_into_the_summarizer_input():
    text = render_transcript(
        [row("user", "问")], existing_summary=None, keep="华东的口径一定要留着"
    )
    assert "华东的口径一定要留着" in text and text.index("华东") < text.index("[需要压缩的对话]")


@pytest.mark.integration
def test_manual_compaction_can_say_what_to_keep(mcp):
    sid, _ = seed_long_session(used=100)
    spy = Spy("手动摘要")
    with build(Script(("text", "x")), mcp, window=10_000, summarizer=spy) as client:
        ok = client.post(
            f"/api/v1/assistant/sessions/{sid}/compact",
            json={"keep": "华东的口径一定要留着"},
            headers={"Authorization": "Bearer tok-ok"},
        )
    assert ok.status_code == 200, ok.text
    assert "华东的口径一定要留着" in spy.seen[0]


def test_transcript_keeps_what_the_user_interjected_mid_turn():
    reply = row("assistant", "华东 100")
    reply.parts.append({"type": "data-steer", "data": {"id": "s1", "text": "改看华南"}})
    text = render_transcript([row("user", "问华东"), reply], existing_summary=None)
    assert "（用户插话：改看华南）" in text


@pytest.mark.integration
def test_chat_counts_what_it_is_about_to_send_not_only_what_the_last_turn_reported(mcp):

    sid, _ = seed_long_session(used=100)
    spy = Spy("发之前压的摘要")
    with build(Script(("text", "好")), mcp, window=10_000, summarizer=spy) as client:
        body, _ = submit(sid, "看看这段：" + "数" * 9_000)
        assert post(client, body).status_code == 200
    session = run_db(lambda s: s.get(SessionRow, sid))
    assert session.summary == "发之前压的摘要" and session.compacted_through is not None


def _compact(client, sid, **params):
    return client.post(
        f"/api/v1/assistant/sessions/{sid}/compact",
        params=params,
        headers={"Authorization": "Bearer tok-ok"},
    )


@pytest.mark.integration
def test_manual_compaction_rescues_a_short_conversation(mcp):

    sid = new_session()

    async def one_turn(s):
        [user] = await store.append_messages(
            s,
            sid,
            None,
            [NewMessage(id=uuid.uuid4(), role="user", parts=[{"type": "text", "text": "读定义"}])],
        )
        await store.append_messages(
            s,
            sid,
            user.id,
            [
                NewMessage(
                    id=uuid.uuid4(), role="assistant", parts=[{"type": "text", "text": "读完了"}]
                )
            ],
        )

    run_db(one_turn)
    spy = Spy("一轮的摘要")
    with build(Script(("text", "x")), mcp, window=10_000, summarizer=spy) as client:
        done = _compact(client, sid)
    assert done.status_code == 200 and done.json()["compacted"] is True
    assert "读定义" in spy.seen[0]


@pytest.mark.integration
def test_manual_compaction_says_so_when_there_is_nothing_to_do_or_it_failed(mcp):

    empty = new_session()
    failing, _ = seed_long_session(used=100)

    async def broken(transcript: str) -> str:
        raise RuntimeError("摘要服务不可用")

    with build(Script(("text", "x")), mcp, window=10_000, summarizer=Spy()) as client:
        nothing = _compact(client, empty)
    assert nothing.status_code == 409 and nothing.json()["error"]["code"] == "NOTHING_TO_COMPACT"
    with build(Script(("text", "x")), mcp, window=10_000, summarizer=broken) as client:
        failed = _compact(client, failing)
        assert failed.status_code == 502 and failed.json()["error"]["code"] == "SUMMARY_FAILED"
        assert _compact(client, failing).status_code == 502, "失败之后忙锁放掉了"


@pytest.mark.integration
def test_manual_compaction_summarizes_with_the_model_the_caller_names(mcp):
    sid, _ = seed_long_session(used=100)
    ASKED.clear()
    with build(Script(("text", "x")), mcp, window=10_000, summarizer=Spy()) as client:
        assert _compact(client, sid, model="m-big").status_code == 200
    assert ASKED == ["m-big"], "以前不管对话用的是哪个大模型，摘要都交给平台默认的"


@pytest.mark.integration
def test_overflow_in_the_middle_of_a_chat_turn_is_recovered_and_the_ui_sees_no_error(mcp):

    sid, _ = seed_long_session(used=100)
    spy = Spy("超长之后压的摘要")
    script = Script(("tool", "cube_list_models", {}), ("overflow",), ("text", "接着做完了"))
    with build(script, mcp, window=10**7, summarizer=spy) as client:
        body, _ = submit(sid, "列一下模型")
        answer = post(client, body)
        data = detail(client, sid)
    assert answer.status_code == 200 and "接着做完了" in answer.text
    assert '"type":"error"' not in answer.text.replace(" ", ""), "界面上没有报错"
    assert len(spy.seen) == 1 and "超长之后压的摘要" in received_text(script)
    reply = [m for m in data["messages"] if m["role"] == "assistant"][-1]
    assert reply["status"] == "complete" and "接着做完了" in str(reply["parts"])
    assert data["summary"] is None, "只换了发给大模型的那一份：会话的摘要和历史都没动"
