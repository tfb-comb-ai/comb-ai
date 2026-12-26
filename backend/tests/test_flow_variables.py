from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.errors import ForbiddenError, InvalidRequestError
from contracts.flow import FlowNode, FlowSpec
from contracts.outbound_policy import OutboundPolicyRules
from contracts.variable import VariableGroupSave, VariableSave
from core.settings import get_settings
from modules.data_platform import variables as store
from modules.flow import graph as flow_graph
from modules.flow.engine import GraphEngine
from modules.flow.nodes import RUNNERS, NodeOutput
from modules.governance.execution import bind_controlled_sessions

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT name FROM variable LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    bind_controlled_sessions(factory)
    with factory() as s:
        yield s
        s.rollback()


@pytest.fixture
def stub_http(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(
        RUNNERS,
        "http",
        lambda node, ctx: NodeOutput(value="ok", note="stub"),  # noqa: ARG005
    )


def _variable(session: Session, group_name: str, name: str, value: str) -> str:
    group = store.save_group(
        session,
        VariableGroupSave(name=group_name, scope="personal"),
        tenant_id="default",
        user_id="tester",
        is_admin=False,
    )
    row = store.save_variable(
        session,
        group.id,
        VariableSave(name=name, value=value),
        tenant_id="default",
        user_id="tester",
        is_admin=False,
    )
    session.flush()
    return row.id


def _run(session: Session, tmp_path: Path, url: str, enabled: list[str]) -> list[str]:
    spec = flow_graph.normalize(
        FlowSpec(
            nodes=[FlowNode(id="a", kind="http", label="取数", config={"url": url})],
            edges=[],
            variables=enabled,
        )
    )
    runner = GraphEngine(
        session=session,
        session_factory=sessionmaker(bind=session.get_bind(), expire_on_commit=False),
        data_root=tmp_path,
        outbound_policy=OutboundPolicyRules(site_rules=["example.com"]),
    )
    runner.run(spec)
    return list(runner.last_pool.snapshot())


def test_an_enabled_variable_can_be_referenced(
    session: Session, tmp_path: Path, stub_http: None
) -> None:
    vid = _variable(session, "组一", "curr_scenario", "Plan")
    _run(session, tmp_path, "https://example.com/x?s={{var.curr_scenario}}", [vid])


def test_referencing_a_variable_that_is_not_enabled_fails_before_anything_runs(
    session: Session, tmp_path: Path, stub_http: None
) -> None:

    _variable(session, "组二", "curr_period", "2026-09")

    with pytest.raises(InvalidRequestError, match="没开启的变量"):
        _run(session, tmp_path, "https://example.com/x?p={{var.curr_period}}", [])


def test_the_enable_list_survives_a_rename(
    session: Session, tmp_path: Path, stub_http: None
) -> None:

    group = store.save_group(
        session,
        VariableGroupSave(name="组三", scope="personal"),
        tenant_id="default",
        user_id="tester",
        is_admin=False,
    )
    row = store.save_variable(
        session,
        group.id,
        VariableSave(name="old_name", value="v"),
        tenant_id="default",
        user_id="tester",
        is_admin=False,
    )
    session.flush()
    store.save_variable(
        session,
        group.id,
        VariableSave(name="new_name", value="v"),
        tenant_id="default",
        user_id="tester",
        is_admin=False,
        variable_id=row.id,
    )
    session.flush()

    assert store.resolve(session, [row.id]) == {"new_name": "v"}


def _variable_in(
    session: Session, scope: str, group_name: str, name: str, value: str, space: str = "sp-a"
) -> str:

    group = store.save_group(
        session,
        VariableGroupSave(name=group_name, scope=scope, space_id=space),
        tenant_id="default",
        user_id="tester",
        is_admin=True,
        space_ids={"sp-a", "sp-b"},
    )
    row = store.save_variable(
        session,
        group.id,
        VariableSave(name=name, value=value),
        tenant_id="default",
        user_id="tester",
        is_admin=True,
        space_ids={"sp-a", "sp-b"},
    )
    session.flush()
    return row.id


def test_two_enabled_variables_with_the_same_name_in_one_scope_are_refused(
    session: Session,
) -> None:

    a = _variable(session, "组四", "dup_name", "来自组四")
    b = _variable(session, "组五", "dup_name", "来自组五")

    with pytest.raises(InvalidRequestError, match="两个都叫"):
        store.resolve(session, [a, b])


def test_the_nearest_scope_wins_when_enabled_variables_share_a_name(session: Session) -> None:

    system = _variable_in(session, "system", "全局默认", "layered", "系统值")
    space = _variable_in(session, "space", "团队约定", "layered", "空间值")
    personal = _variable_in(session, "personal", "我的试验", "layered", "个人值")

    assert store.resolve(session, [system, space, personal], space_id="sp-a") == {
        "layered": "个人值"
    }
    assert store.resolve(session, [personal, space, system], space_id="sp-a") == {
        "layered": "个人值"
    }
    assert store.resolve(session, [system, space], space_id="sp-a") == {"layered": "空间值"}
    assert store.resolve(session, [system, personal], space_id="sp-a") == {"layered": "个人值"}


def test_a_tie_at_the_nearest_scope_is_still_refused(session: Session) -> None:

    mine = _variable_in(session, "personal", "我的一", "tied", "甲")
    also_mine = _variable_in(session, "personal", "我的二", "tied", "乙")
    system = _variable_in(session, "system", "全局默认", "tied", "系统值")

    with pytest.raises(InvalidRequestError, match="两个都叫"):
        store.resolve(session, [mine, also_mine, system], space_id="sp-a")


def test_a_variable_from_another_space_is_not_rescued_by_a_nearer_personal_one(
    session: Session,
) -> None:

    other_space = _variable_in(session, "space", "别组空间", "scoped", "他人值", space="sp-b")
    personal = _variable_in(session, "personal", "我的试验", "scoped", "个人值")

    with pytest.raises(ForbiddenError, match="另一个空间"):
        store.resolve(session, [other_space, personal], space_id="sp-a")


def test_amount_like_values_must_be_declared_decimal(session: Session) -> None:

    group = store.save_group(
        session,
        VariableGroupSave(name="组六", scope="personal"),
        tenant_id="default",
        user_id="tester",
        is_admin=False,
    )
    with pytest.raises(InvalidRequestError, match="十进制"):
        store.save_variable(
            session,
            group.id,
            VariableSave(name="threshold", type="decimal", value="不是数字"),
            tenant_id="default",
            user_id="tester",
            is_admin=False,
        )


def test_a_personal_group_is_invisible_to_other_people(session: Session) -> None:
    _variable(session, "组七", "mine", "x")
    others = store.visible_groups(session, tenant_id="default", user_id="someone-else")
    assert all(g.name != "组七" for g in others)


def test_a_run_pins_the_values_it_actually_used(
    session: Session, tmp_path: Path, stub_http: None
) -> None:

    from modules.data_platform import credentials as credential_store

    vid = _variable(session, "组八", "pinned_scenario", "Plan")
    credential_store.save(session, code="pinned_key", secret="s3cr3t")
    session.flush()

    spec = flow_graph.normalize(
        FlowSpec(
            nodes=[
                FlowNode(
                    id="a",
                    kind="http",
                    label="取数",
                    config={
                        "url": "https://example.com/x?s={{var.pinned_scenario}}",
                        "headers": {"X-Key": "{{secret.pinned_key}}"},
                    },
                )
            ],
            edges=[],
            variables=[vid],
        )
    )
    runner = GraphEngine(
        session=session,
        session_factory=sessionmaker(bind=session.get_bind(), expire_on_commit=False),
        data_root=tmp_path,
        outbound_policy=OutboundPolicyRules(site_rules=["example.com"]),
    )
    result = runner.run(spec)

    assert result.inputs.variables == {"pinned_scenario": "Plan"}

    assert set(result.inputs.secrets) == {"pinned_key"}
    assert "s3cr3t" not in str(result.inputs.secrets)
    assert len(result.inputs.secrets["pinned_key"]) == 16
