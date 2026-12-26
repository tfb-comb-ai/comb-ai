from __future__ import annotations

import os
import sys
import uuid
from decimal import Decimal
from typing import Any

import httpx

OPEN = ("postgresql", "mysql", "oracle", "sqlserver", "clickhouse", "hive", "spark")
OTHERS = {
    "impala": "impala://u@127.0.0.1:1/default?auth_mechanism=PLAIN",
    "doris": "mysql+pymysql://u@127.0.0.1:1/test",
}


def need(name: str) -> str:
    value = os.environ.get(name, "")
    if not value:
        sys.exit(f"缺环境变量 {name}，用法见文件头")
    return value


API = need("SHUZI_API").rstrip("/") + "/api/v1"
SPACE = need("SHUZI_SPACE")
STRICT = os.environ.get("DIRECT_STRICT", "")
required = OPEN if STRICT == "1" else tuple(k for k in STRICT.split(",") if k)
if unknown := set(required) - set(OPEN):
    sys.exit(f"DIRECT_STRICT 里有不认识的类型：{'、'.join(sorted(unknown))}")
http = httpx.Client(timeout=180, headers={"Authorization": f"Bearer {need('SHUZI_TOKEN')}"})
failed: list[str] = []
results: list[tuple[str, bool]] = []


def step(name: str, ok: bool, note: str = "") -> bool:
    print(("通过 " if ok else "失败 ") + name + (f"：{note}" if note else ""))
    results.append((name, ok))
    if not ok:
        failed.append(name)
    return ok


def step_http(name: str, response: httpx.Response, ok: bool | None = None) -> bool:
    passed = response.is_success if ok is None else ok
    return step(name, passed, "" if passed else reason(response))


def reason(response: httpx.Response) -> str:
    try:
        return str(response.json()["error"]["message"])[:300]
    except (ValueError, KeyError, TypeError):
        return f"HTTP {response.status_code}"


def spec(code: str, kind: str, dsn: str, **over: Any) -> dict[str, Any]:
    return {"id": code, "name": code, "kind": kind, "dsn": dsn, "space_id": SPACE, **over}


def walk(kind: str, dsn: str, target: str) -> None:
    code = "dqw_" + uuid.uuid4().hex[:8]
    body = spec(code, kind, dsn, direct_query=True)
    checked = http.post(f"{API}/connections/check", json=body)
    found = checked.json() if checked.status_code == 200 else {}
    if not step_http(f"{kind} 测试连接", checked, bool(found.get("ok"))):
        return
    for item in found["steps"]:
        if item["key"] == "direct_driver":
            print(f"     直连驱动：{item['status']} {item.get('message', '')}")
    saved = http.put(f"{API}/connections/{code}", params={"create": "true"}, json=body)
    if not step_http(f"{kind} 打开直连", saved):
        return
    connection = saved.json()["id"]
    base = f"{API}/spaces/{SPACE}/connections"
    one = ""
    try:
        registered = http.put(f"{base}/{connection}/registration", json={"all_tables": True})
        if not step_http(f"{kind} 登记到空间", registered):
            return
        one = f"{base}/{registered.json()['id']}"
        schema, _, table = target.rpartition(".")
        columns = http.get(f"{one}/tables/{table}/columns", params={"schema": schema})
        step_http(f"{kind} 读表结构", columns)
        rows = http.post(f"{one}/sql-run", json={"sql": f"SELECT * FROM {target}", "limit": 5})
        step_http(f"{kind} 只读查询", rows)

        write = http.post(f"{one}/sql-run", json={"sql": f"DROP TABLE {code}_missing", "limit": 5})
        step(f"{kind} 写语句被拒", write.status_code in (400, 403, 422), reason(write))
    finally:
        if one:
            step_http(f"{kind} 撤销登记", http.delete(f"{one}/registration"))
        forever = {"recycle": "false", "confirmation": "确认删除"}
        step_http(
            f"{kind} 清理连接", http.delete(f"{API}/connections/{connection}", params=forever)
        )


def refused(kind: str, dsn: str) -> None:
    code = "dqw_" + uuid.uuid4().hex[:8]
    body = spec(code, kind, dsn, direct_query=True)
    response = http.put(f"{API}/connections/{code}", params={"create": "true"}, json=body)
    if response.is_success:
        http.delete(f"{API}/connections/{response.json()['id']}")
        step(f"社区版 {kind} 打不开直连", False, "竟然打开了")
        return
    code_ = response.json().get("error", {}).get("code")
    step(f"社区版 {kind} 打不开直连", code_ == "LICENSE_REQUIRED", reason(response))


def through_cube(kind: str) -> bool:

    name = f"DIRECT_{kind.upper()}_"
    model = os.environ.get(name + "MODEL")
    if not model:
        return False
    body: dict[str, Any] = {
        "model_id": model,
        "view": need(name + "VIEW"),
        "query": {"measures": [need(name + "MEASURE")], "limit": 10},
    }
    limited = {"Authorization": f"Bearer {need('SHUZI_TOKEN_LIMITED')}"}
    answers = [http.post(f"{API}/query", json=body, headers=h) for h in ({}, limited)]
    if all([step_http(f"{kind} 经 Cube 直查", answer) for answer in answers]):
        full, narrow = (a.json()["data"] for a in answers)
        same = "两个人的结果一样" if full == narrow else ""
        step(f"{kind} 行权限筛数据", full != narrow, same)
    if day := os.environ.get(name + "TIME"):
        wanted = need(name + "DATE")
        body["query"] |= {
            "timeDimensions": [
                {"dimension": day, "granularity": "day", "dateRange": [wanted, wanted]}
            ],
            "timezone": "Asia/Shanghai",
        }
        answer = http.post(f"{API}/query", json=body)
        if step_http(f"{kind} 按天查询", answer):
            days = {str(row.get(f"{day}.day"))[:10] for row in answer.json()["data"]}
            step(f"{kind} 时区一致", days == {wanted}, f"查 {wanted}，分到 {sorted(days)}")
    return True


SQLSERVER_VALUES = {
    "qty_avg": "1.5",
    "qty_expr_avg": "1.5",
    "big_sum": "4000000000",
    "big_expr_sum": "4000000000",
    "price_sum": "0.0003",
    "price_expr_sum": "0.0003",
}


MYSQL_ROWS = {"ZERO": {2}, "ZERO_EXPR": {2}, "BIGINT": {1, 3}, "DECIMAL": {3}, "RATIO": {3}}


def checked_model(kind: str, name: str) -> str | None:
    variable = f"DIRECT_{kind.upper()}_{name}_MODEL"
    model = os.environ.get(variable)
    if not model:
        not_checked.append(variable)
    return model


def sqlserver_values() -> None:
    if not (model := checked_model("sqlserver", "CHECK")):
        return
    query = {"measures": [f"checks.{name}" for name in SQLSERVER_VALUES]}
    body = {"model_id": model, "view": "checks", "query": query}
    answer = http.post(f"{API}/query", json=body)
    if not step_http("sqlserver 固定表取数", answer):
        return
    row = answer.json()["data"][0]
    for name, wanted in SQLSERVER_VALUES.items():
        got = row.get(f"checks.{name}")
        ok = got is not None and Decimal(str(got)) == Decimal(wanted)
        step(f"sqlserver {name}", ok, f"应为 {wanted}，得到 {got}")


def mysql_rows() -> None:
    limited = {"Authorization": f"Bearer {os.environ.get('SHUZI_TOKEN_LIMITED', '')}"}
    for name, wanted in MYSQL_ROWS.items():
        if not (model := checked_model("mysql", name)):
            continue
        need("SHUZI_TOKEN_LIMITED")
        query = {"dimensions": ["checks.row_no"], "limit": 10}
        body = {"model_id": model, "view": "checks", "query": query}
        for who, headers, ids in (("看全部的人", {}, {1, 2, 3}), ("受限的人", limited, wanted)):
            answer = http.post(f"{API}/query", json=body, headers=headers)
            if step_http(f"mysql {name} {who}取数", answer):
                got = {int(row["checks.row_no"]) for row in answer.json()["data"]}
                step(
                    f"mysql {name} {who}看到的行",
                    got == ids,
                    f"应为 {sorted(ids)}，得到 {sorted(got)}",
                )


def missing_for(kind: str) -> list[str]:

    names = ["", "_TABLE", "_MODEL", "_VIEW", "_MEASURE", "_TIME", "_DATE"]
    names += [f"_{name}_MODEL" for name in CHECK_MODELS.get(kind, ())]
    wanted = [f"DIRECT_{kind.upper()}{name}" for name in names] + ["SHUZI_TOKEN_LIMITED"]
    return [name for name in wanted if not os.environ.get(name)]


CHECK_MODELS = {"sqlserver": ("CHECK",), "mysql": tuple(MYSQL_ROWS)}
FIXED = {"sqlserver": sqlserver_values, "mysql": mysql_rows}
not_checked: list[str] = []
not_through_cube: list[str] = []
for kind in OPEN:
    dsn = os.environ.get(f"DIRECT_{kind.upper()}")
    try:
        if dsn:
            walk(kind, dsn, need(f"DIRECT_{kind.upper()}_TABLE"))
        if not through_cube(kind) and dsn:
            not_through_cube.append(kind)
        if kind in FIXED and (not required or kind in required):
            FIXED[kind]()
    except (httpx.HTTPError, LookupError, TypeError, ValueError, ArithmeticError) as error:
        step(f"{kind} 走查中断", False, f"{type(error).__name__}：{error}")
    except SystemExit as missing_variable:
        if not required:
            raise
        print(missing_variable)
    if not dsn:
        print(f"跳过 {kind}：没给 DIRECT_{kind.upper()}")
if os.environ.get("EXPECT_COMMUNITY") == "1":
    for kind, dsn in OTHERS.items():
        refused(kind, dsn)
if not_through_cube:
    print(f"没经过 Cube、不算直查实测：{'、'.join(not_through_cube)}")
if not_checked:
    print(f"没核对数值 / 行权限（缺环境变量）：{'、'.join(not_checked)}")
incomplete = {kind: missing for kind in required if (missing := missing_for(kind))}
for kind in required:
    own = [ok for name, ok in results if name.startswith(f"{kind} ")]
    bad = [name for name in failed if name.startswith(f"{kind} ")]
    missing = incomplete.get(kind, [])
    listed = f"（{'、'.join(bad)}）" if bad else ""
    note = f"，没测（缺 {'、'.join(missing)}）" if missing else ""
    print(f"汇总 {kind}：通过 {sum(own)}，失败 {len(bad)}{listed}{note}")
sys.exit(1 if failed or incomplete else 0)
