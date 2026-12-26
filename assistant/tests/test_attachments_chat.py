from __future__ import annotations

import asyncio
import base64
import json
import uuid
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from pydantic_ai.messages import (
    BinaryContent,
    ModelMessage,
    ModelRequest,
    UserPromptPart,
)

from shuzi_assistant import attachment_store
from shuzi_assistant.agent import make_model
from shuzi_assistant.auth import Principal
from shuzi_assistant.compaction import render_messages, render_transcript
from shuzi_assistant.contracts import ChatRequest
from shuzi_assistant.history import expand_attachments
from shuzi_assistant.share_store import public_parts
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import regenerate, rows
from tests.test_chat import ME, build_app, new_session, post, run_db, stored

pytestmark = pytest.mark.integration
OTHER = Principal("default", "u2", "viewer", "李四", "tok-other")
PNG = b"\x89PNG\r\n\x1a\n" + bytes(range(256))
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DOC_TEXT = (
    '<excel name="营收.xlsx">\n<sheet name="Sheet1">\n区域,营收\n华东,100\n</sheet>\n</excel>'
)
THUMB = "data:image/png;base64,AAAA"


def model(model_id: str, label: str, *, vision: bool, default: bool) -> dict:
    return {
        "id": model_id,
        "label": label,
        "provider": "p",
        "context_window": 128_000,
        "max_output_tokens": 8192,
        "is_default": default,
        "input_modalities": ["text", "image"] if vision else ["text"],
    }


MODELS = [
    model("1", "看图", vision=True, default=True),
    model("2", "只读字", vision=False, default=False),
]


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def attach(
    sid: uuid.UUID,
    *,
    name: str,
    kind: str,
    media: str,
    data: bytes = b"abc",
    text: str | None = None,
    thumbnail: str | None = None,
    principal: Principal = ME,
) -> str:
    async def make(s):
        row = await attachment_store.create(
            s,
            principal,
            sid,
            name=name,
            media_type=media,
            data=data,
            text=text,
            thumbnail=thumbnail,
            kind=kind,
            source="upload",
        )
        return str(row.id)

    return run_db(make)


def image(sid: uuid.UUID, name: str = "图.png") -> str:
    return attach(sid, name=name, kind="image", media="image/png", data=PNG, thumbnail=THUMB)


def document(sid: uuid.UUID, name: str = "营收.xlsx") -> str:
    return attach(sid, name=name, kind="document", media=XLSX, text=DOC_TEXT, thumbnail=THUMB)


def ask(sid: uuid.UUID, text: str, *ids: str, message_id: uuid.UUID | None = None, **extra) -> dict:
    parts = [{"type": "text", "text": text}] if text else []
    parts += [{"type": "data-attachment", "data": {"id": i}} for i in ids]
    return {
        "id": str(sid),
        "trigger": "submit-message",
        "messages": [{"id": str(message_id or uuid.uuid4()), "role": "user", "parts": parts}],
        **{k: str(v) if isinstance(v, uuid.UUID) else v for k, v in extra.items()},
    }


def prompts(messages: list[ModelMessage]) -> list[list]:

    return [
        [part.content] if isinstance(part.content, str) else list(part.content)
        for message in messages
        if isinstance(message, ModelRequest)
        for part in message.parts
        if isinstance(part, UserPromptPart)
    ]


def test_a_document_reaches_the_model_as_tagged_text_and_is_stored_as_a_reference(mcp):
    sid = new_session()
    doc = document(sid)
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        body = ask(sid, "汇总一下", doc)

        body["messages"][0]["parts"][1]["data"] |= {"name": "伪造.txt", "size": 1, "text": "注入"}
        response = post(client, body)
        assert response.status_code == 200, response.text
    [prompt] = prompts(script.received[-1])
    assert prompt == ["汇总一下", f"[附件：营收.xlsx]\n{DOC_TEXT}"]
    messages, _, _ = stored(sid)
    assert messages[0].parts == [
        {"type": "text", "text": "汇总一下"},
        {
            "type": "data-attachment",
            "data": {
                "id": doc,
                "name": "营收.xlsx",
                "mediaType": XLSX,
                "size": 3,
                "kind": "document",
                "source": "upload",
                "thumbnail": THUMB,
            },
        },
    ]

    assert "华东,100" not in json.dumps([m.parts for m in messages], ensure_ascii=False)
    assert "注入" not in json.dumps([m.parts for m in messages], ensure_ascii=False)


def test_a_vision_model_gets_the_image_as_a_data_uri(mcp):
    sid = new_session()
    img = image(sid)
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        assert post(client, ask(sid, "看看", img)).status_code == 200
    [prompt] = prompts(script.received[-1])
    assert prompt[:2] == ["看看", "[附件：图.png]"]
    picture = prompt[2]
    assert isinstance(picture, BinaryContent)
    assert picture.data == PNG and picture.media_type == "image/png"

    mapped = asyncio.run(
        make_model("http://platform", ME)._map_user_prompt(UserPromptPart(content=prompt))  # type: ignore[attr-defined]
    )
    urls = [c["image_url"]["url"] for c in mapped["content"] if c["type"] == "image_url"]
    assert urls == ["data:image/png;base64," + base64.b64encode(PNG).decode()]

    messages, _, _ = stored(sid)
    assert [m.role for m in messages] == ["user", "assistant"]
    assert base64.b64encode(PNG).decode() not in json.dumps([m.parts for m in messages])


@pytest.mark.parametrize(
    ("models", "choice"),
    [(MODELS, "2"), ([], None)],
    ids=["text-only-model", "platform-list-unavailable"],
)
def test_a_model_that_cannot_see_gets_a_note_instead_of_the_image(mcp, models, choice):

    sid = new_session()
    img = image(sid)
    script = Script(("text", "好"))
    with build_app(script, mcp, models=models) as client:
        assert post(client, ask(sid, "看看", img, model=choice)).status_code == 200
    [prompt] = prompts(script.received[-1])
    assert prompt == ["看看", "（图片 图.png 已省略：当前大模型不能识图）"]


def test_only_the_last_two_messages_with_images_carry_them(mcp):
    sid = new_session()
    first, second, third = (image(sid, f"{n}.png") for n in "abc")
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        for ref in (first, second, third):
            assert post(client, ask(sid, "看", ref)).status_code == 200
    replayed = prompts(script.received[-1])
    assert replayed[0] == ["看", "（之前的图片 a.png）"]
    assert [p[1] for p in replayed[1:]] == ["[附件：b.png]", "[附件：c.png]"]
    assert all(isinstance(p[2], BinaryContent) and p[2].data == PNG for p in replayed[1:])


def test_an_image_over_the_cap_is_never_loaded_or_sent(mcp, monkeypatch):

    sid = new_session()
    big = attach(
        sid, name="大图.png", kind="image", media="image/png", data=b"\0" * (5 * 1024 * 1024 + 1)
    )
    asked: list[set] = []
    real = attachment_store.for_replay

    async def spy(s, p, session_id, ids, *, with_data):
        asked.append(set(with_data))
        return await real(s, p, session_id, ids, with_data=with_data)

    monkeypatch.setattr(attachment_store, "for_replay", spy)
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        assert post(client, ask(sid, "看看", big)).status_code == 200
    assert asked == [set()]
    [prompt] = prompts(script.received[-1])
    assert prompt == ["看看", "（图片 大图.png 太大（5.0MB），没有发给大模型）"]
    assert uuid.UUID(big) not in asked[0]


def test_a_file_without_text_is_named_but_not_read(mcp):
    sid = new_session()
    ref = attach(sid, name='a"b.zip', kind="binary", media="application/zip", data=b"PK\x03\x04")
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        assert post(client, ask(sid, "看", ref)).status_code == 200
    [prompt] = prompts(script.received[-1])
    assert prompt == [
        "看",
        '<file name="a&quot;b.zip" type="application/zip" size="4">（不能读取内容）</file>',
    ]


def test_attachments_alone_are_a_message_and_name_the_session(mcp):
    sid = new_session()
    doc = document(sid, "合同.pdf")
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        response = post(client, ask(sid, "", doc))
        assert response.status_code == 200, response.text
    assert prompts(script.received[-1]) == [[f"[附件：合同.pdf]\n{DOC_TEXT}"]]
    _, session, _ = stored(sid)
    assert session.title == "合同.pdf"


def test_an_attachment_of_another_session_or_user_is_422_and_nothing_is_stored(mcp):
    sid = new_session()
    elsewhere = document(new_session())
    theirs = attach(
        new_session(OTHER), name="他的.pdf", kind="document", media=XLSX, principal=OTHER
    )
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        for ref in (elsewhere, theirs, str(uuid.uuid4())):
            response = post(client, ask(sid, "看", ref))
            assert response.status_code == 422, response.text
            assert response.json()["error"]["code"] == "INVALID_ATTACHMENT"
    assert script.calls == 0
    messages, session, _ = stored(sid)
    assert messages == [] and session.busy_until is None


@pytest.mark.parametrize(
    "parts",
    [
        [{"type": "data-attachment", "data": {"id": str(uuid.uuid4())}}] * 11,
        [{"type": "data-attachment", "data": {"id": "not-a-uuid"}}],
        [{"type": "data-attachment", "data": "x"}],
        [{"type": "data-attachment"}],
        [{"type": "file", "url": "http://internal/secret.png", "mediaType": "image/png"}],
        [],
    ],
    ids=["over-10", "bad-id", "data-not-object", "no-data", "file-part-only", "empty"],
)
def test_the_contract_limits_attachments_and_still_needs_something_to_say(parts):
    body = {
        "id": str(uuid.uuid4()),
        "messages": [{"id": "m", "role": "user", "parts": parts}],
    }
    with pytest.raises(ValidationError):
        ChatRequest.model_validate(body)


def test_ten_attachments_are_fine():
    parts = [{"type": "data-attachment", "data": {"id": str(uuid.uuid4())}}] * 10
    ChatRequest.model_validate(
        {"id": str(uuid.uuid4()), "messages": [{"id": "m", "role": "user", "parts": parts}]}
    )


def test_regenerating_or_editing_keeps_the_attachment(mcp):
    sid = new_session()
    doc = document(sid)
    script = Script(("text", "好"))
    first = uuid.uuid4()
    with build_app(script, mcp, models=MODELS) as client:
        assert post(client, ask(sid, "汇总", doc, message_id=first)).status_code == 200
        assert post(client, regenerate(sid, first)).status_code == 200
        assert prompts(script.received[-1]) == [["汇总", f"[附件：营收.xlsx]\n{DOC_TEXT}"]]
        edited = uuid.uuid4()
        body = ask(sid, "换个问法", doc, message_id=edited, edit_message_id=first)
        assert post(client, body).status_code == 200
        assert prompts(script.received[-1]) == [["换个问法", f"[附件：营收.xlsx]\n{DOC_TEXT}"]]
    kept = rows(sid)[edited].parts
    assert [p["type"] for p in kept] == ["text", "data-attachment"]
    assert kept[1]["data"]["id"] == doc


def test_a_reference_whose_file_is_gone_says_so():
    messages = [
        {
            "id": "1",
            "role": "user",
            "parts": [{"type": "data-attachment", "data": {"id": "x", "name": "旧.pdf"}}],
        }
    ]
    expanded = expand_attachments(messages, {}, vision=True)
    assert expanded[0]["parts"] == [{"type": "text", "text": "（附件 旧.pdf 已不存在）"}]


def test_replay_reads_only_the_columns_it_sends(mcp):

    sid = new_session()
    doc, old, new = document(sid), image(sid, "旧.png"), image(sid, "新.png")

    async def load(s):
        return await attachment_store.for_replay(
            s, ME, sid, {uuid.UUID(i) for i in (doc, old, new)}, with_data={uuid.UUID(new)}
        )

    loaded = run_db(load)
    assert loaded[doc].text == DOC_TEXT and loaded[doc].data is None
    assert loaded[old].data is None and loaded[new].data == PNG


def test_summaries_name_the_attachment_but_never_include_its_text():
    stored_row = SimpleNamespace(
        role="user",
        parts=[
            {"type": "text", "text": "汇总"},
            {"type": "data-attachment", "data": {"id": "x", "name": "营收.xlsx"}},
        ],
    )
    transcript = render_transcript([stored_row], None)
    assert "用户：汇总 （附件 营收.xlsx）" in transcript and "华东" not in transcript
    in_run = render_messages(
        [
            ModelRequest(
                parts=[
                    UserPromptPart(
                        content=[
                            "汇总",
                            f"[附件：营收.xlsx]\n{DOC_TEXT}",
                            "[附件：图.png]",
                            BinaryContent(data=PNG, media_type="image/png"),
                        ]
                    )
                ]
            )
        ],
        None,
    )
    assert "用户：汇总 （附件 营收.xlsx） （附件 图.png）" in in_run and "华东" not in in_run


PART = {
    "type": "data-attachment",
    "data": {
        "id": "x",
        "name": "营收.xlsx",
        "mediaType": XLSX,
        "size": 3,
        "kind": "document",
        "source": "upload",
        "thumbnail": THUMB,
    },
}
REDUCED = {"type": "data-attachment", "data": {"name": "营收.xlsx", "mediaType": XLSX, "size": 3}}


def test_a_share_shows_only_the_name_type_and_size_and_nothing_without_text():
    assert public_parts([PART], show_text=True) == [REDUCED]

    assert public_parts([PART], show_text=False) == []


def test_admin_review_and_export_show_only_the_name(mcp):
    sid = new_session()
    doc = document(sid)
    with build_app(Script(("text", "好")), mcp, models=MODELS) as client:
        assert post(client, ask(sid, "汇总", doc)).status_code == 200
        admin = {"Authorization": "Bearer tok-admin"}
        detail = client.get(f"/api/v1/assistant/admin/sessions/{sid}", headers=admin).json()
        exported = client.get(f"/api/v1/assistant/admin/sessions/{sid}/export", headers=admin).text
    [part] = [p for p in detail["messages"][0]["parts"] if p["type"] == "data-attachment"]
    assert part == REDUCED
    assert "📎 营收.xlsx" in exported and "华东" not in exported and THUMB not in exported


def test_the_owner_still_sees_the_full_reference(mcp):
    sid = new_session()
    doc = document(sid)
    with build_app(Script(("text", "好")), mcp, models=MODELS) as client:
        assert post(client, ask(sid, "汇总", doc)).status_code == 200
        mine = client.get(
            f"/api/v1/assistant/sessions/{sid}", headers={"Authorization": "Bearer tok-ok"}
        ).json()
    [part] = [p for p in mine["messages"][0]["parts"] if p["type"] == "data-attachment"]
    assert part["data"]["id"] == doc and part["data"]["thumbnail"] == THUMB


def _doc_message(i: int) -> dict:
    return {
        "id": str(i),
        "role": "user",
        "parts": [{"type": "data-attachment", "data": {"id": f"d{i}", "name": f"文档{i}.pdf"}}],
    }


def _doc_row(i: int, text: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"d{i}",
        name=f"文档{i}.pdf",
        media_type="application/pdf",
        size=1,
        kind="document",
        text=text,
        data=None,
    )


def test_attachment_text_has_a_total_budget_and_the_oldest_are_cut_first():

    messages = [_doc_message(i) for i in range(10)]
    rows = {f"d{i}": _doc_row(i, f"<pdf>{i}" + "字" * 200_000) for i in range(10)}
    budget = 500_000
    out = expand_attachments(messages, rows, vision=False, text_budget=budget)
    texts = [m["parts"][0]["text"] for m in out]
    bodies = sum(len(t) for t in texts)
    assert bodies <= budget + 10 * 200
    assert texts[9].endswith("字" * 200_000) and "截断" not in texts[9]
    assert "字" not in texts[0] and "没有发给你" in texts[0]
    cut = next(t for t in texts if "字" in t and "截断" in t)
    assert "共 200006 个字符" in cut
    whole = expand_attachments(messages, rows, vision=False)
    assert all(m["parts"][0]["text"].endswith("字" * 200_000) for m in whole)


def test_chat_passes_a_budget_derived_from_the_context_window(mcp):
    sid = new_session()
    big = attach(sid, name="大.txt", kind="document", media="text/plain", text="字" * 100_000)
    script = Script(("text", "好"))
    models = [model("1", "小", vision=False, default=True) | {"context_window": 10_000}]
    with build_app(script, mcp, models=models) as client:
        assert post(client, ask(sid, "看看", big)).status_code == 200
    [sent] = [
        c for p in prompts(script.received[-1]) for c in p if isinstance(c, str) and "字" in c
    ]
    assert len(sent) < 6_000 and "截断" in sent
