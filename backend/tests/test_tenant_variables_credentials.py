from __future__ import annotations

from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from contracts.errors import ForbiddenError
from core.crypto import get_cipher
from core.settings import get_settings
from db.models import FlowCredential
from db.variable_models import Variable, VariableGroup
from modules.data_platform import credentials, variables
from modules.governance.execution import bind_credential_use

pytestmark = pytest.mark.integration


@pytest.fixture
def db():
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        yield connection
        transaction.rollback()
    engine.dispose()


def _session(connection, tenant: str) -> Session:
    return Session(bind=connection, info={"tenant_id": tenant})


def test_variables_of_another_tenant_do_not_resolve(db) -> None:
    group = VariableGroup(
        id=str(uuid4()), tenant_id="t_var_a", scope="system", owner_id="", name=f"g{uuid4().hex}"
    )
    var = Variable(id=str(uuid4()), group_id=group.id, name="rate", value="0.035")
    with _session(db, "t_var_a") as session:
        session.add(group)
        session.flush()
        session.add(var)
        session.flush()
        assert variables.resolve(session, [var.id]) == {"rate": "0.035"}
    with _session(db, "t_var_b") as session:
        assert variables.resolve(session, [var.id]) == {}


def test_credentials_need_a_bound_check_before_decrypting(db) -> None:
    code = f"cred_{uuid4().hex[:8]}"
    with _session(db, "t_cred") as session:
        session.add(
            FlowCredential(
                id=str(uuid4()),
                tenant_id="t_cred",
                code=code,
                name=code,
                secret_enc=get_cipher().encrypt("s3cret"),
            )
        )
        session.flush()
        with pytest.raises(ForbiddenError, match="复查"):
            credentials.resolve(session, [code])
        bind_credential_use(session)
        assert credentials.resolve(session, [code]) == {code: "s3cret"}

    with _session(db, "t_other") as session:
        bind_credential_use(session)
        assert credentials.resolve(session, [code]) == {}
