from __future__ import annotations

import os
import statistics
import time
import uuid

import pytest

from modules.codebase import applying
from tests.test_code_apply_deploy import (
    current,
    dataapp,
    enable_apply,
    named,
    setup_live,
)
from tests.test_code_deploy import (
    env,  # noqa: F401  pytest
    request,
    run,
    ship,
)
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(not os.environ.get("APPLY_BENCH"), reason="压测：APPLY_BENCH=1 才跑"),
]

N = int(os.environ.get("APPLY_BENCH_N", "50"))
CHARTS = [f"bench_{i:02d}" for i in range(20)]


def _pct(values: list[float], p: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(p / 100 * (len(ordered) - 1)))]


def _line(label: str, values: list[float]) -> str:
    ms = [v * 1000 for v in values]
    return (
        f"{label:<14} P50 {_pct(ms, 50):7.0f} ms  P95 {_pct(ms, 95):7.0f} ms  "
        f"P99 {_pct(ms, 99):7.0f} ms  平均 {statistics.mean(ms):7.0f} ms"
    )


class _Timer:
    def __init__(self, monkeypatch, name: str) -> None:
        self.samples: list[float] = []
        original = getattr(applying, name)

        def timed(*args, **kwargs):
            started = time.perf_counter()
            try:
                return original(*args, **kwargs)
            finally:
                self.samples.append(time.perf_counter() - started)

        monkeypatch.setattr(applying, name, timed)

    def take(self) -> list[float]:
        out, self.samples = self.samples, []
        return out


def _bench(e: Env, label: str, items_of, lock: _Timer, write: _Timer) -> list[str]:
    total: list[float] = []
    lock.take()
    write.take()
    for i in range(N):
        body = {"idempotency_key": str(uuid.uuid4()), "items": items_of(i)}
        started = time.perf_counter()
        response = e.call("POST", "/apply", json=body)
        total.append(time.perf_counter() - started)
        assert response.status_code == 200, response.text
        assert response.json()["state"] == "applied", response.json()["error"]
    return [
        _line(f"{label}·整次", total),
        _line(f"{label}·等锁", lock.take()),
        _line(f"{label}·写入", write.take()),
    ]


def test_apply_bench(env: Env, monkeypatch) -> None:  # noqa: F811
    setup_live(env)
    ship(env, [("chart", code, named(env, code), {"name": code}) for code in CHARTS])
    ship(
        env,
        [("dataapp", "bench_app", dataapp("<p>0</p>"), {"name": "bench_app"})],
    )
    assert run(env, request(env)).status == "succeeded"
    enable_apply(env)
    lock = _Timer(monkeypatch, "_lock_production")
    write = _Timer(monkeypatch, "_write")

    def one(i: int) -> list[dict]:
        name = f"甲·{i}"
        return [
            {
                "kind": "chart",
                "code": "alpha",
                "op": "save",
                "definition": named(env, name),
                "name": name,
                "base": current(env, "alpha")["files"],
            }
        ]

    def twenty(i: int) -> list[dict]:
        return [
            {
                "kind": "chart",
                "code": code,
                "op": "save",
                "definition": named(env, f"{code}·{i}"),
                "name": f"{code}·{i}",
                "base": current(env, code)["files"],
            }
            for code in CHARTS
        ]

    page = "<div>" + "数" * 600_000 + "</div>"

    def big(i: int) -> list[dict]:
        return [
            {
                "kind": "dataapp",
                "code": "bench_app",
                "op": "save",
                "definition": dataapp(f"<!-- {i} -->{page}"),
                "name": "bench_app",
                "base": current(env, "bench_app", "dataapp")["files"],
            }
        ]

    lines = [f"报表应用压测：每项 {N} 次"]
    lines += _bench(env, "1 张图表", one, lock, write)
    lines += _bench(env, "20 张图表", twenty, lock, write)
    lines += _bench(env, "1.8MB 数据应用", big, lock, write)
    print("\n" + "\n".join(lines))
    if os.environ.get("APPLY_PROFILE"):
        import cProfile
        import pstats

        body = {"idempotency_key": str(uuid.uuid4()), "items": twenty(N)}
        profiler = cProfile.Profile()
        profiler.enable()
        env.call("POST", "/apply", json=body)
        profiler.disable()
        pstats.Stats(profiler).sort_stats("cumulative").print_stats(40)


def test_model_apply_bench(env: Env) -> None:  # noqa: F811

    from core.settings import get_settings
    from modules.codebase import deploy
    from tests.test_code_apply_model import changed_model, live_ready, model_item

    live_ready(env)
    rounds = int(os.environ.get("APPLY_BENCH_MODEL_N", "20"))
    checks: list[float] = []
    applies: list[float] = []
    lands: list[float] = []
    for i in range(rounds):
        item = model_item(env, changed_model(env, f"m{i}"))
        started = time.perf_counter()
        checked = env.call("POST", "/apply/check", json={"items": [item]})
        checks.append(time.perf_counter() - started)
        assert checked.status_code == 200, checked.text
        assert checked.json()["blockers"] == [], checked.json()
        body = {
            "idempotency_key": str(uuid.uuid4()),
            "items": [item],
            "check_id": checked.json()["check_id"],
        }
        started = time.perf_counter()
        response = env.call("POST", "/apply", json=body)
        applies.append(time.perf_counter() - started)
        record = response.json()
        assert record["state"] == "queued" and record["deployment_id"], record
        started = time.perf_counter()
        for _ in range(10):
            if deploy.advance(env.factory, get_settings(), record["deployment_id"]):
                break
        lands.append(time.perf_counter() - started)
        assert env.ok("GET", f"/applies/{record['id']}")["state"] == "applied"
    print(
        "\n"
        + "\n".join(
            [
                f"模型应用压测：{rounds} 次（假 Cube）",
                _line("检查", checks),
                _line("应用请求", applies),
                _line("排队→已生效", lands),
            ]
        )
    )
