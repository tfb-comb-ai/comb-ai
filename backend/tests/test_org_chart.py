from __future__ import annotations

import pytest

from contracts.errors import InvalidRequestError
from modules.governance import org_chart
from tests import test_row_policy_values as base
from tests.test_row_policy_values import Env

env = base.env


@pytest.mark.integration
def test_手动设上级_不许成环_清掉回到没有(env: Env) -> None:
    a, b = env.users["zhang"], env.users["li"]
    org_chart.set_manual(env.s, a, b.id)
    assert a.manager_id == b.id and a.manager_manual is True
    with pytest.raises(InvalidRequestError, match="成环"):
        org_chart.set_manual(env.s, a, a.id)
    with pytest.raises(InvalidRequestError, match="成环"):
        org_chart.set_manual(env.s, b, a.id)
    org_chart.set_manual(env.s, a, None)
    assert a.manager_id is None and a.manager_manual is False


def test_上级链防环且最多20层() -> None:
    assert org_chart.chain({"a": "b", "b": "c", "c": "a"}, "a") == ["b", "c"]
    long = {f"u{i}": f"u{i + 1}" for i in range(50)}
    assert len(org_chart.chain(long, "u0")) == org_chart.MAX_DEPTH
    assert org_chart.chain({}, None) == []
