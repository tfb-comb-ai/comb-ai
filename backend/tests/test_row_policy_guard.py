from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from contracts.errors import ConflictError, InvalidRequestError
from core.settings import get_settings
from db.models import TableAsset
from db.row_policy_models import RowPolicy
from db.space_models import Space
from modules.data_platform import repository
from modules.governance import recycle, row_policy
from modules.governance.recycle import DeleteOptions
from modules.governance.tokens import Principal
from tests import test_row_policy_values as base
from tests.test_row_policy_values import TENANT, Env

env = base.env
pytestmark = pytest.mark.integration


def admin() -> Principal:
    return Principal(actor_type="user", actor_id="admin585", role="admin", tenant_id=TENANT)


def member(env: Env) -> Principal:
    return Principal(
        actor_type="user", actor_id=env.users["zhang"].id, role="viewer", tenant_id=TENANT
    )


def foreign_rule(env: Env) -> RowPolicy:

    other = Space(
        id=str(uuid4()), tenant_id=TENANT, name=f"别处{env.tag}", kind="team", owner_id="x"
    )
    env.s.add(other)
    env.s.flush()
    rule = RowPolicy(
        id=f"rp_{uuid4().hex[:8]}",
        tenant_id=TENANT,
        space_id=other.id,
        name="别处的秘密规则",
        dataset_id=env.table.id,
        user_column="person",
        user_match="code",
        value_column="company",
        created_by="t",
        updated_by="t",
    )
    env.s.add(rule)
    env.s.flush()
    return rule


def test_下线权限表被拦_规则照常取值(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    policy = env.policy()
    with pytest.raises(ConflictError, match="基金权限"):
        recycle.retire(env.s, admin(), "table", env.table.id)
    with pytest.raises(ConflictError, match="基金权限"):
        recycle.remove(env.s, admin(), "table", env.table.id, DeleteOptions(recycle=True))
    env.s.expire_all()
    assert env.s.get(TableAsset, env.table.id).deleted_at is None
    assert env.values(policy, "zhang") == {"C1"}


def test_别的空间的规则也拦_看不到的空间只给个数(env: Env) -> None:
    rule = foreign_rule(env)
    gone = {env.table.id: None}
    hidden = row_policy.table_blockers(env.s, member(env), gone, lock=False)
    assert hidden is not None and "另有 1 条你看不到的空间里的规则" in hidden
    assert rule.name not in hidden
    shown = row_policy.table_blockers(env.s, admin(), gone, lock=False)
    assert shown is not None and rule.name in shown
    with pytest.raises(ConflictError):
        recycle.retire(env.s, admin(), "table", env.table.id)


def test_去掉规则用到的列被拦_去掉别的列可以(env: Env) -> None:
    env.policy()
    spec = repository.get_dataset(env.s, env.table.id)
    extra = spec.columns[0].model_copy(update={"column": "note"})
    repository.save_dataset(env.s, spec.model_copy(update={"columns": [*spec.columns, extra]}))
    repository.save_dataset(env.s, spec)
    for keep in ("person", "company"):
        narrowed = spec.model_copy(
            update={
                "columns": [c for c in spec.columns if c.column == keep],
                "primary_key": [keep],
            }
        )
        with pytest.raises(ConflictError, match="基金权限"):
            repository.save_dataset(env.s, narrowed)


def test_去掉列时别的空间的规则不写名字(env: Env) -> None:
    foreign_rule(env)
    spec = repository.get_dataset(env.s, env.table.id)
    narrowed = spec.model_copy(
        update={"columns": [c for c in spec.columns if c.column == "company"], "primary_key": []}
    )
    with pytest.raises(ConflictError) as raised:
        repository.save_dataset(env.s, narrowed)
    assert "别的空间的规则" in str(raised.value) and "秘密" not in str(raised.value)


def test_下线时锁住权限表_保存规则要等_下线后再存被拒() -> None:

    from apps.api.routers.row_policies import _check_dataset

    engine = create_engine(get_settings().database_url)
    tag = uuid4().hex[:8]
    space_id, table_id = str(uuid4()), f"perm_lock_{tag}"
    body = SimpleNamespace(dataset_id=table_id, user_column="person", value_column="company")
    with Session(engine, info={"tenant_id": TENANT}) as s:
        s.add(Space(id=space_id, tenant_id=TENANT, name=f"锁{tag}", kind="team", owner_id="x"))
        s.flush()
        s.add(
            TableAsset(
                id=table_id,
                tenant_id=TENANT,
                name="权限表",
                table_name=table_id,
                primary_key=[],
                columns=[
                    {"column": "person", "type": "string"},
                    {"column": "company", "type": "string"},
                ],
                space_id=space_id,
            )
        )
        s.commit()
    try:
        with (
            Session(engine, info={"tenant_id": TENANT}) as deleter,
            Session(engine, info={"tenant_id": TENANT}) as saver,
        ):
            assert repository.row_policies_on(deleter, {table_id: None}) == []
            saver.connection().exec_driver_sql("SET lock_timeout = '300ms'")
            with pytest.raises(OperationalError):
                _check_dataset(saver, space_id, body)  # type: ignore[arg-type]
            saver.rollback()
            deleter.get(TableAsset, table_id).deleted_at = datetime.now(timezone.utc)
            deleter.commit()
            saver.connection().exec_driver_sql("SET lock_timeout = '300ms'")
            with pytest.raises(InvalidRequestError):
                _check_dataset(saver, space_id, body)  # type: ignore[arg-type]
    finally:
        with Session(engine, info={"tenant_id": TENANT}) as s:
            s.query(TableAsset).filter(TableAsset.id == table_id).delete()
            s.query(Space).filter(Space.id == space_id).delete()
            s.commit()
        engine.dispose()
