from __future__ import annotations

from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.capability import (
    CapabilityDraft,
    ProviderSource,
    ToolOption,
    ToolParam,
    ToolResult,
    ToolSpec,
)
from contracts.errors import InvalidRequestError
from contracts.outbound_policy import OutboundPolicyRules, OutboundPolicySave
from core.settings import get_settings
from modules.capability import repository, service
from modules.data_platform import outbound_policy

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT id FROM capability_provider LIMIT 0"))
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as s:
        yield s
        s.rollback()


def _draft(**over: object) -> CapabilityDraft:
    base = {
        "kind": "openapi",
        "label": "测试能力",
        "source": ProviderSource(
            schema_text='{"openapi":"3.0.0","servers":[{"url":"https://a.example.com"}],'
            '"paths":{"/x":{"get":{"operationId":"x","responses":{}}}}}'
        ),
    }
    base.update(over)
    return CapabilityDraft.model_validate(base)


def _tool(name: str, *, desc: str = "") -> ToolSpec:
    return ToolSpec(name=name, label=name, description=desc)


def test_内容没变就不涨版本(session: Session) -> None:

    pid = repository.create(session, _draft())
    tools = [_tool("a"), _tool("b")]
    v1, created1, _ = repository.save_version(session, pid, tools)
    v2, created2, diff = repository.save_version(session, pid, list(tools))
    assert (v1, created1) == (1, True)
    assert (v2, created2) == (1, False), "逐字节相同不该涨版本"
    assert diff.empty


def test_变了要涨版本并说清差在哪(session: Session) -> None:

    pid = repository.create(session, _draft())
    repository.save_version(session, pid, [_tool("a"), _tool("gone")])
    version, created, diff = repository.save_version(
        session, pid, [_tool("a", desc="变了"), _tool("new")]
    )
    assert (version, created) == (2, True)
    assert diff.added == ["new"]
    assert diff.removed == ["gone"]
    assert diff.changed == ["a"]


def test_老版本还在原地(session: Session) -> None:

    pid = repository.create(session, _draft())
    repository.save_version(session, pid, [_tool("old_only")])
    repository.save_version(session, pid, [_tool("new_only")])

    assert [item.name for item in repository.tools_at(session, pid, 1)] == ["old_only"]
    assert [item.name for item in repository.tools_at(session, pid, 2)] == ["new_only"]
    assert repository.require_tool(session, pid, 1, "old_only").name == "old_only"


def test_钉的版本查不到就报出来不退回最新版(session: Session) -> None:

    pid = repository.create(session, _draft())
    repository.save_version(session, pid, [_tool("a")])
    with pytest.raises(InvalidRequestError, match="没有第 9 版"):
        repository.require_tool(session, pid, 9, "a")
    with pytest.raises(InvalidRequestError, match="没有工具「b」"):
        repository.require_tool(session, pid, 1, "b")


def test_选项的值和显示名分开存(session: Session) -> None:

    pid = repository.create(session, _draft())
    param = ToolParam(
        name="fetch",
        type="select",
        options=[ToolOption(value="allowed", label="白名单内")],
    )
    repository.save_version(session, pid, [ToolSpec(name="t", params=[param])])
    back = repository.tools_at(session, pid, 1)[0].params[0]
    assert back.options[0].value == "allowed"
    assert back.options[0].label == "白名单内"


def test_路由信息跟着快照一起存(session: Session) -> None:

    pid = repository.create(session, _draft())
    spec = ToolSpec(name="t", raw={"method": "get", "path": "/x", "base": "https://a.example.com"})
    repository.save_version(session, pid, [spec])
    assert repository.tools_at(session, pid, 1)[0].raw["path"] == "/x"


def test_调用从数据库读取出站策略(session: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    pid = repository.create(session, _draft())
    repository.save_version(
        session,
        pid,
        [
            ToolSpec(
                name="x",
                raw={"method": "get", "path": "/x", "base": "https://a.example.com"},
            )
        ],
    )
    outbound_policy.save(session, OutboundPolicySave(site_rules=["a.example.com"]), actor="admin")
    captured: list[OutboundPolicyRules] = []

    def fake_invoke(*args, **kwargs):  # noqa: ANN002, ANN003, ANN202
        captured.append(kwargs["outbound_policy"])
        return ToolResult(ok=True, data={})

    monkeypatch.setattr(service.openapi, "invoke", fake_invoke)

    service.invoke(session, pid, "x", {})

    assert captured == [OutboundPolicyRules(site_rules=["a.example.com"])]


def test_策略读取失败时不调用上游(session: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    pid = repository.create(session, _draft())
    repository.save_version(session, pid, [_tool("x")])
    called = []
    monkeypatch.setattr(
        service.outbound_policy, "rules", lambda _session: (_ for _ in ()).throw(RuntimeError("db"))
    )
    monkeypatch.setattr(service.openapi, "invoke", lambda *args, **kwargs: called.append(True))

    with pytest.raises(RuntimeError, match="db"):
        service.invoke(session, pid, "x", {})
    assert called == []


def test_凭证读回来是掩码原文只从一个函数出去(session: Session) -> None:
    pid = repository.create(session, _draft(credentials={"X-Token": "secret-abc"}))
    shown = repository.get(session, pid)
    assert shown.credentials == {"X-Token": repository.MASK}
    assert repository.plain_credentials(session, pid) == {"X-Token": "secret-abc"}


def test_原样回传掩码不会把凭证清空(session: Session) -> None:

    pid = repository.create(session, _draft(credentials={"X-Token": "secret-abc"}))
    repository.update(
        session, pid, _draft(label="改了名", credentials={"X-Token": repository.MASK})
    )
    assert repository.plain_credentials(session, pid) == {"X-Token": "secret-abc"}

    repository.update(session, pid, _draft(credentials={"X-Token": "new-value"}))
    assert repository.plain_credentials(session, pid) == {"X-Token": "new-value"}


def test_删掉的凭证键真的没了(session: Session) -> None:
    pid = repository.create(session, _draft(credentials={"A": "1", "B": "2"}))
    repository.update(session, pid, _draft(credentials={"A": repository.MASK}))
    assert repository.plain_credentials(session, pid) == {"A": "1"}


def test_不许改类型(session: Session) -> None:

    pid = repository.create(session, _draft())
    with pytest.raises(InvalidRequestError, match="不能改一个能力的类型"):
        repository.update(
            session,
            pid,
            CapabilityDraft(
                kind="mcp", label="x", source=ProviderSource(server_url="https://m.example.com")
            ),
        )


def test_缺料的草稿在契约层就被拦下(session: Session) -> None:

    with pytest.raises(ValueError, match="必须填服务器地址"):
        CapabilityDraft(kind="mcp", label="x").check()
    with pytest.raises(ValueError, match="必须贴一份 schema"):
        CapabilityDraft(kind="openapi", label="x").check()
    with pytest.raises(ValueError, match="必须上传一个 .difypkg"):
        CapabilityDraft(kind="difypkg", label="x").check()
