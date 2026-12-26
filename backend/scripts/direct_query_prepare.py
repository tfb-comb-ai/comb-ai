from __future__ import annotations

import argparse
import os
import secrets
import shlex
import subprocess
import sys
import time
import traceback
from collections.abc import Callable
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
from sqlalchemy import create_engine, make_url

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from modules.data_platform.materialize import internal_asset_id  # noqa: E402
from modules.data_platform.warehouse import datasource_name  # noqa: E402

KINDS = ("postgresql", "mysql", "oracle", "sqlserver", "clickhouse", "hive", "spark")
HS2 = ("hive", "spark")
FACT, CHECK = "shuzi_direct_fact", "shuzi_direct_check"
DAY = "2026-01-31"
ROWS = [
    (1, "A", DAY, "9007199254740993.123456"),
    (2, "A", "2026-02-28", "0.000001"),
    (3, "B", DAY, "123456789.123456"),
    (4, "B", "2026-02-28", "-42.5"),
]

LIMITED = [
    ("A", "abc", "12345678901234567", "1e-400"),
    ("A", "１０", "5", "1.2345678901234567"),
    ("A", "10", "5", "0.5"),
]

MYSQL_CHECKS = {
    "zero": ("ZERO_MODEL", "dept", "dept_id"),
    "zero_expr": ("ZERO_EXPR_MODEL", "dept", "dept_or_zero"),
    "bigint": ("BIGINT_MODEL", "num", "big_id"),
    "decimal": ("DECIMAL_MODEL", "num", "dec_id"),
    "ratio": ("RATIO_MODEL", "ratio", "ratio"),
}


def statements(kind: str) -> list[str]:
    text = {"clickhouse": "String", "oracle": "VARCHAR2(16)"}.get(kind, "VARCHAR(16)")
    text = "STRING" if kind in HS2 else text
    tail = {"clickhouse": " ENGINE = MergeTree ORDER BY id"}.get(kind, "")
    tail = " STORED AS PARQUET" if kind in HS2 else tail
    number = "NUMBER(10)" if kind == "oracle" else "INT"
    made = [
        f"CREATE TABLE {FACT} "
        f"(id {number}, portfolio {text}, biz_date DATE, amount DECIMAL(38,6)){tail}"
    ]

    def row(values: tuple[int, str, str, str]) -> str:
        number, portfolio, day, amount = values

        date = f"'{day}'" if kind in ("sqlserver", "clickhouse") else f"DATE '{day}'"
        money = f"CAST('{amount}' AS DECIMAL(38,6))" if kind in HS2 else amount
        return f"({number}, '{portfolio}', {date}, {money})"

    if kind == "oracle":
        made += [f"INSERT INTO {FACT} VALUES {row(r)}" for r in ROWS]
    else:
        made.append(f"INSERT INTO {FACT} VALUES {', '.join(map(row, ROWS))}")
    if kind == "sqlserver":
        made += [
            f"CREATE TABLE {CHECK} (id INT PRIMARY KEY, qty INT, big INT, price MONEY)",
            f"INSERT INTO {CHECK} VALUES (1, 1, 2000000000, 0.0001), (2, 2, 2000000000, 0.0002)",
        ]
    if kind == "mysql":
        made += [
            f"CREATE TABLE {CHECK} "
            "(id INT PRIMARY KEY, dept_id INT, big_id BIGINT, dec_id DECIMAL(20, 0), "
            "ratio DECIMAL(20, 16))",
            f"INSERT INTO {CHECK} VALUES (1, 0, 12345678901234567, 12345678901234567, 0), "
            "(2, 10, 12345678901234568, 12345678901234568, 1.2345678901234568), "
            "(3, NULL, 5, 5, 0.5)",
        ]
    return made


def seed(kind: str, dsn: str) -> str:

    began = time.monotonic()
    engine = create_engine(dsn)
    pending = statements(kind)
    ready = 0.0
    while pending:
        try:
            with engine.begin() as conn:
                conn.exec_driver_sql("SELECT 1 FROM dual" if kind == "oracle" else "SELECT 1")
                ready = ready or time.monotonic()
                conn.exec_driver_sql(pending[0])
            pending.pop(0)
        except Exception as error:
            if time.monotonic() - began > 240 or (ready and time.monotonic() - ready > 30):
                raise
            print(f"  等 {kind}：{str(error).splitlines()[0][:160]}", flush=True)
            time.sleep(3)
    engine.dispose()
    return f"{time.monotonic() - began:.0f} 秒"


def schema_of(kind: str, dsn: str) -> str:
    url = make_url(dsn)
    fixed = {"postgresql": "public", "sqlserver": "dbo", "oracle": str(url.username).upper()}
    return fixed.get(kind) or url.database or "default"


class Platform:
    def __init__(self, kind: str) -> None:
        self.root = need("SHUZI_API").rstrip("/") + "/api/v1"
        self.kind, self.tag = kind, uuid4().hex[:6]
        self.admin_code = need("SHUZI_ADMIN")
        self.admin = self.login(self.admin_code, need("SHUZI_ADMIN_PASSWORD"))
        self.choices: dict[str, Any] = {}

    def login(self, code: str, password: str) -> str:
        form = {"username": code, "password": password}
        reply = httpx.post(f"{self.root}/auth/password", data=form, timeout=60)
        if not reply.is_success:
            raise RuntimeError(f"{code} 登录失败：{reply.status_code} {reply.text[:300]}")
        return str(reply.json()["access_token"])

    def call(self, method: str, path: str, token: str = "", **kwargs: Any) -> Any:
        headers = {"Authorization": f"Bearer {token or self.admin}"}
        reply = httpx.request(method, self.root + path, headers=headers, timeout=180, **kwargs)
        if not reply.is_success:
            raise RuntimeError(f"{method} {path}：{reply.status_code} {reply.text[:800]}")
        return reply.json() if reply.content else None

    def people(self) -> None:

        code, password = f"dq.{self.kind}.{self.tag}", secrets.token_urlsafe(16)
        person = self.call("POST", "/users", json={"code": code, "password": password})
        space = {"kind": "team", "name": f"直查 {self.kind} {self.tag}"}
        self.space = self.call("POST", "/spaces", json=space)["id"]
        self.code = f"/spaces/{self.space}/code"
        roles = self.call("GET", f"/spaces/{self.space}/roles")
        viewer = next(role["id"] for role in roles if role["system"] == "report_viewer")
        self.call(
            "PUT", f"/spaces/{self.space}/members/{person['id']}", json={"role_ids": [viewer]}
        )
        self.limited_code, self.limited = code, self.login(code, password)
        self.call(
            "PUT",
            f"{self.code}/settings",
            json={
                "required_approvals": 0,
                "require_code_owner_review": False,
                "allow_self_approval": True,
            },
        )

    def allow_host(self, host: str) -> None:

        now = self.call("GET", "/admin/outbound-policy")
        rules = {key: list(now[key]) for key in ("site_rules", "ip_rules")}
        key = "ip_rules" if host.replace(".", "").isdigit() or ":" in host else "site_rules"
        if host not in rules[key]:
            rules[key].append(host)
            self.call("PUT", "/admin/outbound-policy", json=rules)

    def publish(self, resources: list[tuple[str, str, dict[str, Any]]]) -> str:

        draft = self.call("POST", f"{self.code}/draft")["id"]
        change = f"{self.code}/changes/{draft}"
        for kind, code, definition in resources:
            body = {"definition": definition, "base": {}}
            self.call("PUT", f"{change}/resources/{kind}/{code}", json=body)
        done = self.call("POST", f"{change}/publish", json={"note": resources[0][1]})
        if done["state"] != "published":
            return "；".join(b["message"] for b in done["blockers"]) or str(done["state"])
        until = time.monotonic() + 240
        while time.monotonic() < until:
            state = self.call("GET", f"{change}/publication")
            if state["live"]:
                return ""
            deployment = state["deployment"]
            if deployment and deployment["status"] in ("failed", "cancelled"):
                return str(deployment["error"] or deployment["status"])
            time.sleep(2)
        raise RuntimeError("4 分钟没上线")

    def rules(self) -> dict[str, str]:

        code = f"dq_people_{self.kind}_{self.tag}"
        rows = [(self.admin_code, "*", "*", "*", "*")]
        rows += [(self.limited_code, *values) for values in LIMITED]
        columns = ["person", "portfolio", "dept", "num", "ratio"]
        sql = " UNION ALL ".join(
            "SELECT " + ", ".join(f"'{v}' AS {c}" for v, c in zip(row, columns, strict=True))
            for row in rows
        )
        table = {
            "id": "people",
            "name": "人员权限",
            "source": {"kind": "sql", "sql": sql},
            "storage_mode": "materialized",
            "columns": [{"column": name, "type": "string"} for name in columns],
        }
        dataset = {"id": code, "name": "人员权限", "space_id": self.space, "tables": [table]}
        if problem := self.publish([("dataset", code, dataset)]):
            raise RuntimeError(f"权限表没上线：{problem}")
        made = {}
        for column in columns[1:]:
            rule = {
                "space_id": self.space,
                "name": f"按 {column}",
                "dataset_id": internal_asset_id(code, "people"),
                "user_column": "person",
                "user_match": "code",
                "value_column": column,
            }
            made[column] = self.call("POST", "/row-policies", json=rule)["id"]
        return made

    def choose(self, choices: dict[str, Any]) -> None:

        environments = self.call("GET", f"{self.code}/environments")
        production = next(e for e in environments if e["name"] == "production")
        body = {"row_policies": choices, "expected_revision": production["revision"]}
        self.call("PUT", f"{self.code}/environments/production", json=body)
        self.choices = choices

    def connect(self, dsn: str, schema: str) -> str:
        code = f"dq_{self.kind}_{self.tag}"
        spec = {"id": code, "name": code, "kind": self.kind, "dsn": dsn, "space_id": self.space}
        saved = self.call(
            "PUT",
            f"/connections/{code}",
            params={"create": True},
            json={**spec, "direct_query": True},
        )
        self.schema = schema
        base = f"/spaces/{self.space}/connections"
        scope = {"all_tables": True}
        registration = self.call("PUT", f"{base}/{saved['id']}/registration", json=scope)["id"]
        self.registration = registration
        return datasource_name(saved["id"], self.kind)

    def model(
        self,
        suffix: str,
        table: str,
        cube: str,
        view: str,
        dimensions: dict[str, tuple[str, str]],
        measures: dict[str, tuple[str, str]],
    ) -> tuple[str, str, dict[str, Any]]:

        base = f"/spaces/{self.space}/connections/{self.registration}"
        path = f"{base}/tables/{table}/columns"
        columns = self.call("GET", path, params={"schema": self.schema})["columns"]
        code = f"dq_{self.kind}_{suffix}_{self.tag}"
        members = [{"name": n, "type": k, "sql": sql} for n, (k, sql) in dimensions.items()]
        key = {"name": "id", "type": "number", "sql": '{CUBE}."id"', "primary_key": True}
        counted = [{"name": n, "type": k, "sql": sql} for n, (k, sql) in measures.items()]
        native = {
            "cubes": [{"name": cube, "dimensions": [key, *members], "measures": counted}],
            "views": [
                {
                    "name": view,
                    "cubes": [{"join_path": cube, "includes": [*dimensions, *measures]}],
                }
            ],
        }
        binding = {
            "registration_id": self.registration,
            "schema_name": self.schema,
            "table": table,
            "primary_key": ["id"],
            "columns": columns,
        }
        definition = {
            "id": code,
            "name": code,
            "space_id": self.space,
            "native": native,
            "bindings": {cube: binding},
        }
        return "model", code, definition

    def mysql_model(
        self, suffix: str, expression: str = "number"
    ) -> tuple[str, str, dict[str, Any]]:
        dimensions = {"row_no": ("number", '{CUBE}."id"')}
        dimensions |= {
            n: ("number", f'{{CUBE}}."{n}"') for n in ("dept_id", "big_id", "dec_id", "ratio")
        }
        dimensions["dept_or_zero"] = (expression, 'IFNULL({CUBE}."dept_id", 0)')
        measures = {"total_id": ("sum", '{CUBE}."id"')}
        return self.model(suffix, CHECK, "t", "checks", dimensions, measures)

    def models(self, rules: dict[str, str]) -> dict[str, str]:

        dimensions = {
            "portfolio": ("string", '{CUBE}."portfolio"'),
            "biz_date": ("time", '{CUBE}."biz_date"'),
        }
        measures = {"total": ("sum", '{CUBE}."amount"')}
        fact = self.model("fact", FACT, "fact", "v", dimensions, measures)
        resources = [fact]
        choices: dict[str, Any] = {
            fact[1]: {"policy_id": rules["portfolio"], "member": "fact.portfolio"}
        }
        given = {
            "MODEL": fact[1],
            "VIEW": "v",
            "MEASURE": "v.total",
            "TIME": "v.biz_date",
            "DATE": DAY,
        }
        if self.kind == "sqlserver":
            sums = {
                "qty_avg": ("avg", '{CUBE}."qty"'),
                "qty_expr_avg": ("avg", '{CUBE}."qty" * 1'),
                "big_sum": ("sum", '{CUBE}."big"'),
                "big_expr_sum": ("sum", '{CUBE}."big" * 1'),
                "price_sum": ("sum", '{CUBE}."price"'),
                "price_expr_sum": ("sum", '{CUBE}."price" * 1'),
            }
            number = {"row_no": ("number", '{CUBE}."id"')}
            checked = self.model("check", CHECK, "t", "checks", number, sums)
            resources.append(checked)
            choices[checked[1]] = {"unrestricted": True}
            given["CHECK_MODEL"] = checked[1]
        if self.kind == "mysql":
            for suffix, (variable, column, dimension) in MYSQL_CHECKS.items():
                checked = self.mysql_model(suffix)
                resources.append(checked)
                choices[checked[1]] = {"policy_id": rules[column], "member": f"t.{dimension}"}
                given[variable] = checked[1]
        self.choose(choices)
        if problem := self.publish(resources):
            raise RuntimeError(f"模型没上线：{problem}")
        return given

    def totals(self, model: str) -> str:

        body = {"model_id": model, "view": "v", "query": {"measures": ["v.total"]}}
        notes = []
        for name, token, groups in (
            ("看全部的人", self.admin, "AB"),
            ("受限的人", self.limited, "A"),
        ):
            row = self.call("POST", "/query", token, json=body)["data"][0]
            got, want = (
                Decimal(str(row["v.total"])),
                sum(Decimal(r[3]) for r in ROWS if r[1] in groups),
            )
            if got != want:
                raise RuntimeError(f"{name}查到 {got}，应是 {want}")
            notes.append(f"{name} {got}")
        return "；".join(notes)

    def untyped_is_refused(self, rules: dict[str, str]) -> str:

        refused = self.mysql_model("untyped", expression="string")
        choice = {"policy_id": rules["dept"], "member": "t.dept_or_zero"}
        self.choose({**self.choices, refused[1]: choice})
        problem = self.publish([refused])
        if "判断不了是文本还是数值" not in problem:
            raise RuntimeError(f"应当被拒绝，结果：{problem or '上线了'}")
        return problem[:120]


def need(name: str) -> str:
    value = os.environ.get(name, "")
    if not value:
        sys.exit(f"缺环境变量 {name}，用法见文件头")
    return value


def main() -> int:
    parser = argparse.ArgumentParser(description="实时直查真库实测：配好一种临时库并跑走查")
    parser.add_argument("kind", choices=KINDS)
    parser.add_argument("--out", required=True, type=Path, help="变量写到哪个文件")
    args = parser.parse_args()
    kind, prefix = args.kind, f"DIRECT_{args.kind.upper()}"
    dsn = need(prefix)
    schema = schema_of(kind, dsn)
    platform = Platform(kind)
    steps: list[tuple[str, str]] = []

    def step(name: str, action: Callable[[], Any], *needs: str) -> Any:
        done = {done for done, result in steps if result == "通过"}
        if missing := [item for item in needs if item not in done]:
            steps.append((name, "没测"))
            print(f"没测 {kind} {name}：前面没过（{'、'.join(missing)}）", flush=True)
            return None
        began = time.monotonic()
        try:
            value = action()
        except Exception as error:  # noqa: BLE001
            secret = make_url(dsn).password or "\0"
            print(traceback.format_exc(limit=-2).replace(secret, "***"), file=sys.stderr)
            steps.append((name, "失败"))
            reason = " ".join(str(error).split()).replace(secret, "***")
            print(f"失败 {kind} {name}：{reason[:800]}", flush=True)
            return None
        steps.append((name, "通过"))
        note = value if isinstance(value, str) else ""
        print(f"通过 {kind} {name}：{note}（{time.monotonic() - began:.0f} 秒）", flush=True)
        return value

    found: dict[str, str] = {}
    step("起库灌数", lambda: seed(kind, dsn))
    step("空间和受限的人", platform.people)
    step("放行地址", lambda: platform.allow_host(str(make_url(dsn).host)))
    rules = step("权限表和规则", platform.rules, "空间和受限的人")
    source = step(
        "直连连接", lambda: platform.connect(dsn, schema), "起库灌数", "空间和受限的人", "放行地址"
    )
    given = step("模型上线", lambda: platform.models(rules), "权限表和规则", "直连连接")
    step("合计和库里一致", lambda: platform.totals(given["MODEL"]), "模型上线")
    found |= {f"{prefix}_{key}": value for key, value in (given or {}).items()}
    if source:
        found[f"{prefix}_SOURCE"] = source
    found |= {
        prefix: dsn,
        f"{prefix}_TABLE": f"{schema}.{FACT}",
        "SHUZI_TOKEN": platform.admin,
        "SHUZI_SPACE": getattr(platform, "space", ""),
        "SHUZI_TOKEN_LIMITED": getattr(platform, "limited", ""),
        "DIRECT_STRICT": kind,
    }
    with open(args.out, "w", opener=lambda path, flags: os.open(path, flags, 0o600)) as out:
        out.writelines(f"export {name}={shlex.quote(value)}\n" for name, value in found.items())

    def walk() -> None:

        script = [sys.executable, str(Path(__file__).with_name("direct_query_walkthrough.py"))]
        code = subprocess.run(script, env={**os.environ, **found}, timeout=600).returncode
        if code:
            raise RuntimeError(f"走查脚本退出码 {code}，见上面的清单")

    step("走查", walk, "空间和受限的人")
    if kind == "mysql":
        step("判断不了类型的行权限维度被拒", lambda: platform.untyped_is_refused(rules), "模型上线")
    if platform.choices:
        step("让出行权限名额", lambda: platform.choose({}))
    for result in ("通过", "失败", "没测"):
        names = [name for name, got in steps if got == result]
        print(f"汇总 {kind} {result} {len(names)} 项：{'、'.join(names) or '无'}", flush=True)
    return 0 if all(result == "通过" for _, result in steps) else 1


if __name__ == "__main__":
    sys.exit(main())
