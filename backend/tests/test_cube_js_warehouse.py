from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

CUBE_JS = Path(__file__).resolve().parents[2] / "cube" / "cube.js"
SECRET = "cube-js-warehouse-secret-at-least-32-bytes"
NAME = "wh_hive_" + "a" * 16
HIVE_JAR = "hive-jdbc__" + "a" * 64 + ".jar"
IMPALA_JAR = "impala-jdbc__" + "b" * 64 + ".jar"
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")

STUB = """
class HiveQuery {
  // 1.8.31 BaseQuery 的默认写法：|| 拼接 + ILIKE（Impala 里 || 是 OR，Hive 没有 ILIKE）
  sqlTemplates() {
    return {
      quotes: { identifiers: '"', escape: '""' }, other: 1,
      expressions: { ilike: "{{ expr }} ILIKE {{ pattern }}", concat_strings: "{{ strings | join(' || ' ) }}" },
      filters: { like_pattern: "{% if start_wild %}'%' || {% endif %}{{ value }}{% if end_wild %}|| '%'{% endif %}" },
      tesseract: { ilike: "{{ expr }} {% if negated %}NOT {% endif %}ILIKE {{ pattern }}" },
    };
  }
  concatStringsSql(strings) { return strings.join(' || '); }
  timeGroupedColumn(granularity, dimension) { return `DATE_FORMAT(${dimension})`; }
  parseInterval(interval) { return interval.split(" "); }
}
module.exports = { HiveQuery };
"""


def run(
    script: str,
    tmp_path: Path,
    answer: tuple[int, object] | None = None,
    listed: list[str] | None = None,
    secret: str = SECRET,
    jvm: str | None = None,
    java_home: str | None = None,
) -> tuple[dict, list[str]]:
    seen: list[str] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            seen.append(self.path)
            ok = self.headers.get("X-Cube-Model-Secret") == secret
            body = {"driver": {"type": "jdbc", "url": "jdbc:hive2://h:1/d"}} if ok else {}
            status = 200 if ok else 401
            if answer is not None:
                status, body = answer
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    stub = tmp_path / "node_modules/@cubejs-backend/schema-compiler/dist/src/adapter"
    stub.mkdir(parents=True, exist_ok=True)
    (stub / "HiveQuery.js").write_text(STUB)

    for name in ("shared/index.js", "jdbc-driver/index.js"):
        package = tmp_path / "node_modules/@cubejs-backend" / name
        if not package.exists():
            package.parent.mkdir(parents=True, exist_ok=True)
            package.write_text(DRIVER_STUBS[name])
    jars = tmp_path / "jars"
    jars.mkdir(exist_ok=True)
    (jars / IMPALA_JAR).write_text("")
    (jars / HIVE_JAR).write_text("")

    (jars / "a.jar").write_text("")
    (jars / f"{HIVE_JAR}.tmp").write_text("")
    (jars / "notes.txt").write_text("")
    if listed is not None:
        (jars / "jars.list").write_text("".join(f"{name}\n" for name in listed))
    legacy = tmp_path / "legacy-jars"
    legacy.mkdir(exist_ok=True)
    (legacy / ("hive-jdbc__" + "f" * 64 + ".jar")).write_text("")
    env = {
        "PATH": os.environ.get("PATH", ""),
        "CUBEJS_API_SECRET": secret,
        "SHUZI_MODEL_API_URL": f"http://127.0.0.1:{server.server_address[1]}",
        "SHUZI_RUNTIME_DIR": str(tmp_path),
        "SHUZI_JVM_DIR": jvm or str(tmp_path),
        "SHUZI_JDBC_JAR_DIR": str(legacy),
    }
    if java_home:
        env["JAVA_HOME"] = java_home
    code = f"const c = require({json.dumps(str(CUBE_JS))});\n(async () => {{ {script} }})()" + (
        ".catch(e => process.stdout.write(JSON.stringify({error: String(e.message)})));"
    )
    try:
        out = subprocess.run(
            ["node", "-e", code], env=env, cwd=tmp_path, capture_output=True, text=True, timeout=30
        )
    finally:
        server.shutdown()
        server.server_close()
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout), seen


def test_default_stays_postgres(tmp_path: Path) -> None:
    result, seen = run(
        "process.stdout.write(JSON.stringify(await c.driverFactory({dataSource: 'default'})));",
        tmp_path,
    )
    assert result == {"type": "postgres", "readOnly": True} and seen == []


def test_tenant_snapshot_source_uses_the_tenant_account(tmp_path: Path) -> None:

    tenant = "tenant_" + "c" * 16
    result, seen = run(
        "process.env.CUBEJS_DB_HOST = 'snap'; process.env.CUBEJS_DB_NAME = 'cube_snapshots';"
        f"const a = await c.driverFactory({{dataSource: '{tenant}'}});"
        f"const b = await c.driverFactory({{dataSource: '{tenant}'}});"
        "process.stdout.write(JSON.stringify({a, same: a === b}));",
        tmp_path,
        answer=(200, {"driver": {"type": "postgres", "user": "cube_reader_x", "password": "p"}}),
    )
    assert result["a"] == {
        "type": "postgres",
        "readOnly": True,
        "host": "snap",
        "database": "cube_snapshots",
        "user": "cube_reader_x",
        "password": "p",
    }
    assert result["same"] is True and seen == [f"/internal/cube/datasource/{tenant}"]


def test_warehouse_driver_is_fetched_once_and_gets_all_jars(tmp_path: Path) -> None:
    result, seen = run(
        f"const a = await c.driverFactory({{dataSource: '{NAME}'}});"
        f"const b = await c.driverFactory({{dataSource: '{NAME}'}});"
        "process.stdout.write(JSON.stringify({a, same: a === b}));",
        tmp_path,
    )
    jars = str(tmp_path / "jars")
    assert result["a"]["customClassPath"] == [f"{jars}/{HIVE_JAR}", f"{jars}/{IMPALA_JAR}"]
    assert result["same"] is True

    assert seen == [f"/internal/cube/datasource/{NAME}?drivers={HIVE_JAR}%2C{IMPALA_JAR}"]


def test_only_jars_in_the_agent_list_are_loaded(tmp_path: Path) -> None:

    result, seen = run(
        f"const a = await c.driverFactory({{dataSource: '{NAME}'}});"
        "process.stdout.write(JSON.stringify({a}));",
        tmp_path,
        listed=[IMPALA_JAR, "hive-jdbc__" + "9" * 64 + ".jar"],
    )
    assert result["a"]["customClassPath"] == [f"{tmp_path / 'jars'}/{IMPALA_JAR}"]
    assert seen == [f"/internal/cube/datasource/{NAME}?drivers={IMPALA_JAR}"]


def test_jars_are_fixed_when_cube_js_loads(tmp_path: Path) -> None:

    later = "impala-jdbc__" + "c" * 64 + ".jar"
    result, seen = run(
        f"require('fs').writeFileSync(require('path').join(process.env.SHUZI_RUNTIME_DIR, 'jars', "
        f"{json.dumps(later)}), '');"
        f"const a = await c.driverFactory({{dataSource: '{NAME}'}});"
        "process.stdout.write(JSON.stringify({a}));",
        tmp_path,
    )
    assert all(later not in jar for jar in result["a"]["customClassPath"])
    assert later not in seen[0]


def test_unknown_datasource_is_rejected(tmp_path: Path) -> None:
    result, seen = run(
        "await c.driverFactory({dataSource: 'other'}); process.stdout.write('{}');", tmp_path
    )
    assert "Unknown data source" in result["error"] and seen == []


@pytest.mark.parametrize("kind", ["hive", "spark"])
def test_jdbc_without_java_says_how_to_switch_the_image(kind: str, tmp_path: Path) -> None:

    result, seen = run(
        f"await c.driverFactory({{dataSource: 'wh_{kind}_' + 'a'.repeat(16)}});"
        "process.stdout.write('{}');",
        tmp_path,
        jvm=str(tmp_path / "no-jvm"),
    )
    assert "没有 Java" in result["error"] and "CUBE_IMAGE=cubejs/cube:v" in result["error"]
    assert "-jdk" in result["error"] and seen == []

    result, seen = run(
        f"await c.driverFactory({{dataSource: 'wh_{kind}_' + 'a'.repeat(16)}});"
        "process.stdout.write('{}');",
        tmp_path,
    )
    assert result == {} and len(seen) == 1

    result, seen = run(
        f"await c.driverFactory({{dataSource: 'wh_{kind}_' + 'a'.repeat(16)}});"
        "process.stdout.write('{}');",
        tmp_path,
        jvm=str(tmp_path / "no-jvm"),
        java_home="/opt/java",
    )
    assert result == {} and len(seen) == 1


def test_backend_refusal_sentence_reaches_the_caller(tmp_path: Path) -> None:

    sentence = "连接类型改过了，用它的语义模型要重新发布"
    result, _ = run(
        f"await c.driverFactory({{dataSource: '{NAME}'}}); process.stdout.write('{{}}');",
        tmp_path,
        answer=(409, {"error": {"code": "CONFLICT", "message": sentence}}),
    )
    assert result["error"] == sentence

    result, _ = run(
        f"await c.driverFactory({{dataSource: '{NAME}'}}); process.stdout.write('{{}}');",
        tmp_path,
        answer=(500, {"detail": "boom"}),
    )
    assert result["error"] == "Model repository returned 500"


def test_dialects(tmp_path: Path) -> None:
    impala = "wh_impala_" + "b" * 16
    doris = "wh_doris_" + "c" * 16
    result, _ = run(
        "const H = c.dialectFactory({dataSource: '" + NAME + "'});"
        "const I = c.dialectFactory({dataSource: '" + impala + "'});"
        "const i = new I();"
        "process.stdout.write(JSON.stringify({"
        " pg: c.dialectFactory({dataSource: 'default'}) === undefined,"
        " doris: c.dialectFactory({dataSource: '" + doris + "'}) === undefined,"
        " quotes: new H().sqlTemplates().quotes, other: new H().sqlTemplates().other,"
        " day: i.timeGroupedColumn('day', 'x'),"
        " custom: i.timeGroupedColumn('fiscal', 'x'),"
        " minus: i.subtractInterval('d', '1 day'), plus: i.addInterval('d', '2 month') }));",
        tmp_path,
    )
    assert result["pg"] and result["doris"]
    assert result["quotes"] == {"identifiers": "`", "escape": "``"} and result["other"] == 1
    assert result["day"] == "from_timestamp(date_trunc('DAY', x), 'yyyy-MM-dd HH:mm:ss.SSS')"
    assert result["custom"] == "DATE_FORMAT(x)"
    assert result["minus"] == "(d - INTERVAL 1 day)" and result["plus"] == "(d + INTERVAL 2 month)"


@pytest.mark.parametrize("kind", ["impala", "hive", "spark"])
def test_like_filters_use_concat_and_lower(tmp_path: Path, kind: str) -> None:

    from jinja2 import Environment

    source = f"wh_{kind}_" + "d" * 16
    result, _ = run(
        "const Q = c.dialectFactory({dataSource: '" + source + "'}); const q = new Q();"
        "const t = q.sqlTemplates();"
        "process.stdout.write(JSON.stringify({ t, concat: q.concatStringsSql(['a', 'b']) }));",
        tmp_path,
    )
    t = result["t"]
    env = Environment()
    render = lambda template, **kw: env.from_string(template).render(**kw)  # noqa: E731
    contains = render(
        t["tesseract"]["ilike"],
        expr="x",
        negated=False,
        pattern=render(t["filters"]["like_pattern"], value="?", start_wild=True, end_wild=True),
    )
    if kind == "impala":
        assert contains == "x ILIKE CONCAT('%', ?, '%')"
        starts = render(t["filters"]["like_pattern"], value="?", start_wild=False, end_wild=True)
        assert starts == "CONCAT('', ?, '%')"
        negated = "x NOT ILIKE p"
    else:
        assert contains == "LOWER(x) LIKE CONCAT('%', LOWER(?), '%')"
        starts = render(t["filters"]["like_pattern"], value="?", start_wild=False, end_wild=True)
        assert starts == "CONCAT('', LOWER(?), '%')"
        negated = "LOWER(x) NOT LIKE p"
    assert render(t["tesseract"]["ilike"], expr="x", negated=True, pattern="p") == negated
    assert "||" not in contains
    assert render(t["expressions"]["concat_strings"], strings=["a", "b"]) == "CONCAT(a,b)"
    assert "ilike" not in t["expressions"]
    assert result["concat"] == "CONCAT(a, b)"


def test_cube_js_knows_every_direct_kind() -> None:

    import re

    from contracts.connection import WAREHOUSE_KINDS

    listed = re.search(r"\^wh_\(([a-z|]+)\)_", CUBE_JS.read_text())
    assert listed is not None and set(listed.group(1).split("|")) == WAREHOUSE_KINDS


DRIVER_STUBS = {
    "shared/index.js": "module.exports = { getEnv: (name) => ({ dbQueryTimeout: 600 })[name] };",
    "mysql-driver/index.js": """
class MySqlDriver {
  constructor(config, conn) { this.config = config; this.conn = conn; }
  setTimeZone(conn) { return conn.execute("SET time_zone = '+00:00'", []); }
  async query(sql, values) { await this.setTimeZone(this.conn); return this.conn.execute(sql, values); }
}
module.exports = { MySqlDriver };
""",
    "oracle-driver/index.js": """
class OracleDriver {
  constructor(config, conn) {
    this.config = config; this.conn = conn; this.db = { NUMBER: "N", STRING: "S", maxRows: 100000 };
  }
  async withConnection(fn) { return fn(this.conn); }
  async query(sql, binds) { return this.withConnection((conn) => conn.execute(sql, binds)); }
}
module.exports = OracleDriver;
module.exports.OracleDriver = OracleDriver;
""",
    "mssql-driver/index.js": """
class MSSqlDriver {
  constructor(config, pool) { this.config = config; this.initialConnectPromise = Promise.resolve(pool); }
  // 真驱动的 query 是 async：挂在里层 promise 上的 cancel 传不到外面
  async query(sql) {
    let cancelFn = null;
    const promise = this.initialConnectPromise.then((pool) => {
      const request = pool.request();
      cancelFn = () => request.cancel();
      return request.query(sql);
    });
    promise.cancel = () => cancelFn && cancelFn();
    return promise;
  }
  async stream(sql) {
    const request = (await this.initialConnectPromise).request();
    request.query(sql);
    return { rowStream: "rows", types: [], release: async () => request.cancel() };
  }
}
module.exports = { MSSqlDriver };
""",
    "../mssql/index.js": "",
    "../tedious/lib/value-parser.js": """
exports.readValue = (buf, offset, metadata) => {
  const fixed = { Money: 8, SmallMoney: 4 }[metadata.type.name];
  const length = fixed || buf[offset];
  const end = offset + length + (fixed ? 0 : 1);
  return { value: length ? 1.5 : null, offset: end };
};
""",
    "postgres-driver/index.js": """
class PostgresDriver {
  constructor(config, conn) { this.config = config; this.conn = conn; }
  async prepareConnection(conn) { await conn.query("SET statement_timeout"); }
  async query(sql) { await this.prepareConnection(this.conn); return this.conn.query(sql); }
}
module.exports = { PostgresDriver };
""",
    "clickhouse-driver/index.js": """
// 和 1.8.31 的驱动一样：设置放进客户端级（建客户端时给），每条查询再带一份
class ClickHouseDriver {
  constructor(config, makeClient) {
    // 真驱动自己拼一份配置，里面没有 dataSource
    this.readOnlyMode = Boolean(config.locked);
    this.config = { clickhouseSettings: { send_progress_in_http_headers: 0,
      ...(this.readOnlyMode ? {} : { join_use_nulls: 1, date_time_output_format: "simple" }) } };
    // cube.js 在 driverFactory 里自己建一个驱动问库（不传 makeClient），用例用 globalThis.probeClient 接住
    this.makeClient = makeClient || globalThis.probeClient;
    this.client = this.createClient();
  }
  createClient() { return this.makeClient(this.config.clickhouseSettings); }
  withCancel(fn) {
    const promise = (async () => fn(this.client, "id", "signal"))();
    promise.cancel = () => "killed";
    return promise;
  }
  query(sql) {
    return this.withCancel((client, id, signal) =>
      client.query({ query: sql, query_id: id, signal, clickhouse_settings: this.config.clickhouseSettings }));
  }
  command(sql) { return this.withCancel((client) => client.command({ query: sql })); }
  async stream(sql) {
    // 真驱动另建一个客户端
    return this.createClient().query({ query: sql, clickhouse_settings: this.config.clickhouseSettings });
  }
  // 真驱动也另建客户端，KILL 只带客户端级设置
  async killQuery(id) { await this.createClient().command({ query: `KILL QUERY WHERE query_id = '${id}' SYNC` }); }
}
module.exports = { ClickHouseDriver };
""",
    "jdbc-driver/index.js": """
const { promisify } = require("util");
class JDBCDriver {
  constructor(config, conn) { this.config = config; this.conn = conn; }
  async executeStatement(conn, sql) {
    const statement = await promisify(conn.createStatement.bind(conn))();
    await promisify(statement.setQueryTimeout.bind(statement))(600);
    return statement.run(sql);
  }
  // 照真驱动 1.8.31 的写法：不管成败，finally 里都还回池
  async queryPromised(sql) {
    const conn = await this.pool.acquire();
    try {
      return await this.executeStatement(conn, sql);
    } finally {
      await this.pool.release(conn);
    }
  }
}
module.exports = { JDBCDriver };
""",
    "schema-compiler/dist/src/adapter/ClickHouseQuery.js": """
class ClickHouseQuery {
  sqlTemplates() {
    return {
      statements: { group_by_exprs: "{{ group_by | map(attribute='index') | join(', ') }}", select: "S" },
      expressions: { order_by: "{% if index %} {{ index }} {% else %} {{ expr }} {% endif %}", cast: "C" },
      tesseract: { time_param_cast: "parseDateTime64BestEffort({{ expr }}, 6, 'UTC')" },
      filters: Object.fromEntries(["time_range_filter", "time_not_in_range_filter", "gt", "gte", "lt", "lte",
        "time_in", "time_not_in", "equals", "not_equals"].map((name) => [name, `{{ column }} ${name} {{ param }}`])),
    };
  }
  applyInterval(fn, date, interval) { return `${fn}(${date}, INTERVAL ${interval})`; }
  addInterval(date, interval) { return this.applyInterval("addDate", date, interval); }
  subtractInterval(date, interval) { return this.applyInterval("subDate", date, interval); }
  timestampPrecision() { return 3; }
  // Tesseract 写出来的样子：等于筛选的值经 time_param_cast，日期范围经 dateTimeCast
  buildSqlAndParams() {
    return ["t = parseDateTime64BestEffort(?, 6, 'UTC') AND t >= parseDateTime64BestEffort(?, 6)", ["v", "w"]];
  }
  dateTimeCast(value, timezone) {
    return timezone ? `toDateTime64(${value}, 3, '${timezone}')` : `parseDateTime64BestEffort(${value}, ${this.timestampPrecision()})`;
  }
}
module.exports = { ClickHouseQuery };
""",
    "schema-compiler/dist/src/adapter/OracleQuery.js": """
class OracleQuery { constructor() { this.timezone = "Asia/Shanghai"; } convertTz(field) { return field; } }
module.exports = { OracleQuery };
""",
}
SAY = "const say = (value) => process.stdout.write(JSON.stringify(value));"


def source(kind: str) -> str:
    return f"wh_{kind}_" + "e" * 16


def run_driver(
    kind: str,
    package: str,
    script: str,
    tmp_path: Path,
    prelude: str = "",
    secret: str = SECRET,
    **stubs: str,
) -> dict:

    for name, content in {**DRIVER_STUBS, **stubs}.items():
        path = tmp_path / "node_modules/@cubejs-backend" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    result, _ = run(
        f"{SAY} const dataSource = '{source(kind)}'; const log = [];{prelude}"
        f"const config = await c.driverFactory({{dataSource}});"
        f"const D = require(process.cwd() + '/node_modules/@cubejs-backend/{package}');" + script,
        tmp_path,
        answer=(200, {"driver": {"type": package.removesuffix("-driver"), "domain": None}}),
        secret=secret,
    )
    return result


MYSQL = """
const connect = (fail) => ({ async execute(sql) {
  log.push(sql);
  if (fail && sql.includes("max_execution_time")) throw Object.assign(new Error("x"), { errno: fail });
  return "rows";
} });
"""


def test_mysql_sessions_are_readonly_and_timed_once_per_connection(tmp_path: Path) -> None:
    log = run_driver(
        "mysql",
        "mysql-driver",
        MYSQL + "const d = new D.MySqlDriver({ dataSource }, connect());"
        "await d.query('SELECT 1'); await d.query('SELECT 2'); say(log);",
        tmp_path,
    )
    assert log == [
        "SET time_zone = '+00:00'",
        "SET SESSION TRANSACTION READ ONLY",
        "SET SESSION sql_mode = REPLACE(@@SESSION.sql_mode, 'NO_BACKSLASH_ESCAPES', '')",
        "SET SESSION max_execution_time = 600000",
        "SELECT 1",
        "SET time_zone = '+00:00'",
        "SELECT 2",
    ]


def test_mariadb_uses_its_own_timeout_and_other_errors_stop_the_query(tmp_path: Path) -> None:
    script = (
        MYSQL + "const d = new D.MySqlDriver({ dataSource }, connect(FAIL));"
        "await d.query('SELECT 1').catch((e) => log.push('failed')); say(log.slice(-2));"
    )
    maria = run_driver("mysql", "mysql-driver", script.replace("FAIL", "1193"), tmp_path)
    assert maria == ["SET SESSION max_statement_time = 600", "SELECT 1"]
    broken = run_driver("mysql", "mysql-driver", script.replace("FAIL", "1227"), tmp_path)
    assert broken == ["SET SESSION max_execution_time = 600000", "failed"]


def test_doris_on_the_same_driver_is_untouched(tmp_path: Path) -> None:

    log = run_driver(
        "mysql",
        "mysql-driver",
        MYSQL + f"const d = new D.MySqlDriver({{ dataSource: '{source('doris')}' }}, connect());"
        "await d.query('SELECT 1'); say(log);",
        tmp_path,
    )
    assert log == ["SET time_zone = '+00:00'", "SELECT 1"]


ORACLE = """
const conn = {
  async execute(sql, binds, options) { log.push(sql); this.options = options; if (sql === "BAD") throw new Error("bad"); },
  async rollback() { log.push("rollback"); },
};
const d = new D({ dataSource }, conn);
"""


def test_oracle_queries_run_in_a_fresh_readonly_transaction(tmp_path: Path) -> None:
    result = run_driver(
        "oracle",
        "oracle-driver",
        ORACLE + "await d.query('SELECT 1', {}); await d.query('BAD', {}).catch(() => {});"
        "const { maxRows, fetchTypeHandler: pick } = conn.options;"
        "const number = pick({ dbType: 'N' });"
        "say({ log, timeout: conn.callTimeout, maxRows, type: number.type, text: pick({ dbType: 'S' }) === undefined,"
        " values: ['.5', '-.25', '10.5', null].map(number.converter) });",
        tmp_path,
    )
    assert result["log"] == [
        "ALTER SESSION SET TIME_ZONE = 'UTC'",
        *("rollback", "SET TRANSACTION READ ONLY", "SELECT 1", "rollback"),
        *("rollback", "SET TRANSACTION READ ONLY", "BAD", "rollback"),
    ]
    assert result["timeout"] == 600000

    assert result["maxRows"] == 0

    assert result["type"] == "S" and result["text"] is True
    assert result["values"] == ["0.5", "-0.25", "10.5", None]


def test_oracle_dialect_converts_the_query_timezone(tmp_path: Path) -> None:
    result = run_driver(
        "oracle",
        "oracle-driver",
        "const Q = c.dialectFactory({dataSource}); say({sql: new Q().convertTz('f')});",
        tmp_path,
    )
    assert result["sql"] == (
        "CAST(CAST(f AS TIMESTAMP WITH TIME ZONE) AT TIME ZONE 'Asia/Shanghai' AS TIMESTAMP)"
    )


MSSQL = """
let busy = 0;
const pool = {
  request() { throw new Error("没有进事务"); },
  transaction() {
    return {
      async begin() { log.push("begin"); },
      async rollback() {
        if (busy-- > 0) throw Object.assign(new Error("busy"), { code: "EREQINPROG" });
        log.push("rollback");
      },
      request() {
        let stop;
        return {
          async query(sql) {
            log.push(sql);
            if (sql === "BAD") throw new Error("bad");
            if (sql === "SLOW") await new Promise((_, reject) => { stop = reject; });
            return "rows";
          },
          cancel() { log.push("cancel"); if (stop) stop(new Error("canceled")); },
        };
      },
    };
  },
};
const d = new D.MSSqlDriver({ dataSource }, pool);
"""


def test_sqlserver_queries_are_always_rolled_back(tmp_path: Path) -> None:

    result = run_driver(
        "sqlserver",
        "mssql-driver",
        MSSQL + "const rows = await d.query('SELECT 1'); await d.query('BAD').catch(() => {});"
        "const early = d.query('NEVER'); early.cancel(); await early.catch(() => log.push('cancelled'));"
        "const s = await d.stream('STREAM', [], {}); busy = 2; await s.release();"
        "say({ log, rows, stream: s.rowStream, domain: 'domain' in config && config.domain === undefined });",
        tmp_path,
    )
    assert result["log"] == [
        *("begin", "SELECT 1", "rollback"),
        *("begin", "BAD", "rollback"),
        *("begin", "rollback", "cancelled"),
        *("begin", "STREAM", "cancel", "rollback"),
    ]
    assert result["rows"] == "rows" and result["stream"] == "rows"

    assert result["domain"] is True


def test_sqlserver_cancel_stops_the_running_request(tmp_path: Path) -> None:

    result = run_driver(
        "sqlserver",
        "mssql-driver",
        MSSQL + "const slow = d.query('SLOW');"
        "while (!log.includes('SLOW')) await new Promise((resolve) => setTimeout(resolve, 1));"
        "await slow.cancel(); await slow.catch((e) => log.push(e.message)); say(log);",
        tmp_path,
    )
    assert result == ["begin", "SLOW", "cancel", "rollback", "canceled"]


def test_sqlserver_money_keeps_every_digit(tmp_path: Path) -> None:

    result = run_driver(
        "sqlserver",
        "mssql-driver",
        "const { readValue } = require(process.cwd() + '/node_modules/tedious/lib/value-parser');"
        "const numeric = (positive, digits, size) => {"
        "  const bytes = Buffer.alloc(size + 2); bytes[0] = size + 1; bytes[1] = positive;"
        "  for (let i = 0, n = digits; i < size; i += 1, n /= 256n) bytes[i + 2] = Number(n % 256n);"
        "  return bytes; };"
        "const money = (value) => { const b = Buffer.alloc(9); b[0] = 8;"
        "  b.writeInt32LE(Number(value >> 32n), 1); b.writeUInt32LE(Number(value & 0xffffffffn), 5); return b; };"
        "const small = Buffer.alloc(4); small.writeInt32LE(-5);"
        "const read = (name, buf, scale) =>"
        "  readValue(Buffer.concat([Buffer.from([9]), buf]), 1, { type: { name }, scale }, {}).value;"
        "say([read('DecimalN', numeric(1, 9007199378197739746913n, 16), 6),"
        " read('NumericN', numeric(0, 5n, 4), 2), read('DecimalN', numeric(1, 42n, 4), 0),"
        " read('DecimalN', Buffer.from([0]), 2),"
        " read('MoneyN', money(9223372036854775807n)), read('MoneyN', money(-15000n)),"
        " read('SmallMoney', small), read('FloatN', numeric(1, 1n, 8))]);",
        tmp_path,
    )
    assert result == [
        "9007199378197739.746913",
        "-0.05",
        "42",
        None,
        "922337203685477.5807",
        "-1.5000",
        "-0.0005",
        1.5,
    ]


def test_postgres_sessions_are_readonly(tmp_path: Path) -> None:
    script = (
        "const conn = { async query(sql) { log.push(sql); } };"
        "const d = new D.PostgresDriver({ dataSource: SOURCE }, conn);"
        "await d.query('SELECT 1'); await d.query('SELECT 2'); say(log);"
    )
    direct = script.replace("SOURCE", "dataSource")
    assert run_driver("postgresql", "postgres-driver", direct, tmp_path) == [
        "DISCARD ALL",
        "SET default_transaction_read_only = on",
        "SET statement_timeout",
        "SELECT 1",
        "DISCARD ALL",
        "SET default_transaction_read_only = on",
        "SET statement_timeout",
        "SELECT 2",
    ]

    own = script.replace("SOURCE", "'default'")
    log = run_driver("postgresql", "postgres-driver", own, tmp_path)
    assert log == ["SET statement_timeout", "SELECT 1", "SET statement_timeout", "SELECT 2"]


CLICKHOUSE_CLIENT = """
const makeClient = (base) => {
  const sent = (p) => Object.fromEntries(Object.entries({ ...base, ...p.clickhouse_settings })
    .filter(([, v]) => v !== undefined));
  return {
    jsonHandling: { parse: JSON.parse },
    async query(p) {
      if (p.query.includes('getSetting')) return { json: async () => [{ mode: 'MODE' }] };
      // 问库比较时间对不对：20.8 答 0
      if (p.query.includes(' AS ok')) return { json: async () => [{ ok: globalThis.wrongTime ? 0 : 1 }] };
      // 问列的类型：globalThis.columnType 没给就当问不到；describeFails 是前几次问不到
      if (p.query.startsWith('DESCRIBE')) {
        log.push(p.query);
        if (!globalThis.columnType || globalThis.describeFails-- > 0) throw new Error('DB::Exception at 10.9.8.7');
        return { json: async () => [{ name: 'c', type: globalThis.columnType }] };
      }
      // 和真 20.8 一样：DateTime64 常量比 DateTime / Date 列（不在主键里时）不报错，给错数
      if (globalThis.wrongTime && /`a`\.\w+ [<>=]+ parseDateTime64BestEffort/.test(p.query) && globalThis.columnType && !/DateTime64/.test(globalThis.columnType)) {
        log.push(p.query); return 'WRONG ROWS';
      }
      if (p.query.includes('system.settings')) {
        const s = sent(p);
        // 老库上问的那条自己带着不认的设置也会报错
        if (OLD && ('date_time_output_format' in s || 'output_format_json_quote_decimals' in s)) throw new Error('Unknown setting');
        return { json: async () => KNOWN };
      }
      log.push({ ...p, clickhouse_settings: sent(p) }); return p.query;
    },
    async command(p) { log.push({ ...p, clickhouse_settings: sent(p) }); },
  };
};
"""


def test_clickhouse_queries_are_readonly_timed_and_exact(tmp_path: Path) -> None:
    script = (
        CLICKHOUSE_CLIENT
        + "const d = new D.ClickHouseDriver({ dataSource, locked: LOCKED }, makeClient);"
        "const running = d.query('SELECT 1'); const killed = running.cancel(); const rows = await running;"
        "await d.command('INSERT'); await d.stream('STREAM');"
        "say({ log, killed, rows });"
    )
    modern = "[{ name: 'date_time_output_format' }, { name: 'output_format_json_quote_decimals' }]"
    old_server = script.replace("LOCKED", "false").replace("KNOWN", "[]").replace("OLD", "true")
    script = script.replace("KNOWN", modern).replace("OLD", "false")
    result = run_driver(
        "clickhouse", "clickhouse-driver", script.replace("LOCKED", "false"), tmp_path
    )
    added = {
        "readonly": "2",
        "max_execution_time": 600,
        "timeout_overflow_mode": "throw",
        "join_use_nulls": 1,
        "date_time_output_format": "simple",
        "output_format_json_quote_decimals": 1,
        "output_format_json_quote_64bit_integers": 1,
    }
    sent = [entry["clickhouse_settings"] for entry in result["log"]]
    own = {"send_progress_in_http_headers": 0}
    assert sent == [{**own, **added}] * 3
    assert result["log"][0]["query_id"] == "id" and result["log"][0]["signal"] == "signal"

    assert result["killed"] == "killed" and result["rows"] == "SELECT 1"

    account = script.replace("LOCKED", "true")
    locked = run_driver("clickhouse", "clickhouse-driver", account.replace("MODE", "1"), tmp_path)
    assert [e["clickhouse_settings"] for e in locked["log"]] == [own] * 3

    plain = run_driver("clickhouse", "clickhouse-driver", account.replace("MODE", "0"), tmp_path)
    assert [e["clickhouse_settings"] for e in plain["log"]] == sent

    legacy = run_driver("clickhouse", "clickhouse-driver", old_server, tmp_path)
    kept = {
        k: v
        for k, v in added.items()
        if k not in ("date_time_output_format", "output_format_json_quote_decimals")
    }
    assert [e["clickhouse_settings"] for e in legacy["log"]] == [{**own, **kept}] * 3


def test_clickhouse_decimals_stay_exact_on_servers_that_do_not_quote_them(tmp_path: Path) -> None:

    script = (
        CLICKHOUSE_CLIENT
        + "const d = new D.ClickHouseDriver({ dataSource }, makeClient); await d.query('SELECT 1');"
        "say(d.client.jsonHandling.parse('[12345678901234567.25, 7.25, 1e21, \"a\"]'));"
    )
    old = run_driver(
        "clickhouse",
        "clickhouse-driver",
        script.replace("KNOWN", "[]").replace("OLD", "true"),
        tmp_path,
    )
    assert old == ["12345678901234567.25", 7.25, 1e21, "a"]
    modern = "[{ name: 'date_time_output_format' }, { name: 'output_format_json_quote_decimals' }]"
    new = run_driver(
        "clickhouse",
        "clickhouse-driver",
        script.replace("KNOWN", modern).replace("OLD", "false"),
        tmp_path,
    )

    assert new[0] == 12345678901234567.25


def test_clickhouse_settings_probe_failure_is_not_remembered(tmp_path: Path) -> None:

    script = (
        "let fails = 1; const client = { jsonHandling: { parse: JSON.parse }, async query(p) {"
        "  if (p.query.includes(' AS ok')) return { json: async () => [{ ok: 1 }] };"
        "  if (p.query.includes('system.settings')) {"
        "    if (fails-- > 0) throw new Error('network'); return { json: async () => [] }; }"
        "  log.push(p.clickhouse_settings); return p.query; } };"
        "const d = new D.ClickHouseDriver({ dataSource }, () => client);"
        "await d.query('SELECT 1'); await d.query('SELECT 2'); say(log);"
    )
    log = run_driver("clickhouse", "clickhouse-driver", script, tmp_path)
    assert log[0]["date_time_output_format"] == "simple"

    assert "date_time_output_format" not in log[1] and log[1]["readonly"] == "2"


def test_clickhouse_kill_query_drops_settings_old_servers_reject(tmp_path: Path) -> None:

    script = (
        CLICKHOUSE_CLIENT + "const d = new D.ClickHouseDriver({ dataSource }, makeClient);"
        "await d.query('SELECT 1'); await d.killQuery('q1'); say(log.map((e) => e.clickhouse_settings));"
    )
    old = run_driver(
        "clickhouse",
        "clickhouse-driver",
        script.replace("KNOWN", "[]").replace("OLD", "true"),
        tmp_path,
    )
    assert "date_time_output_format" not in old[1] and old[1]["join_use_nulls"] == 1

    assert "readonly" not in old[1]
    modern = "[{ name: 'date_time_output_format' }, { name: 'output_format_json_quote_decimals' }]"
    new = run_driver(
        "clickhouse",
        "clickhouse-driver",
        script.replace("KNOWN", modern).replace("OLD", "false"),
        tmp_path,
    )
    assert new[1]["date_time_output_format"] == "simple"


MARKED_QUERY = (
    "SELECT count(*) FROM (SELECT ts, toDateTime(s) AS x FROM t WHERE (v > 1)) AS `a`"
    " WHERE /*sz<*/`a`.ts/*>sz*/ >= parseDateTime64BestEffort('2026-11-30T16:00:00.000Z', 3)"
    " AND /*sz<*/`a`.ts/*>sz*/ <= parseDateTime64BestEffort('2026-12-03T15:59:59.999Z', 3)"
    " AND /*sz<*/`a`.id/*>sz*/ > 5"
)


def clickhouse_time(
    tmp_path: Path,
    wrong: bool,
    column_type: str | None,
    sql: str,
    describe_fails: int = 0,
    secret: str = SECRET,
) -> dict:

    prelude = (
        CLICKHOUSE_CLIENT.replace("KNOWN", "[]").replace("OLD", "true")
        + f"globalThis.wrongTime = {str(wrong).lower()}; globalThis.columnType = {json.dumps(column_type)};"
        f"globalThis.describeFails = {describe_fails}; globalThis.probeClient = makeClient;"
    )
    script = (
        "const Q = c.dialectFactory({dataSource}); const filters = new Q().sqlTemplates().filters;"
        "const [open, rest] = filters.gte.split('{{ column }}'); const close = rest.split(' gte')[0];"
        "const d = new D.ClickHouseDriver({ dataSource }, makeClient);"
        f"const sql = {json.dumps(sql)}.replaceAll('/*sz<*/', open).replaceAll('/*>sz*/', close);"
        "const out = await d.query(sql).catch((e) => 'ERR ' + e.message);"
        "say({ gte: filters.gte, open, out, log: log.map((e) => (typeof e === 'string' ? e : e.query)) });"
    )
    return run_driver(
        "clickhouse", "clickhouse-driver", script, tmp_path, prelude=prelude, secret=secret
    )


def test_clickhouse_time_marks_are_the_same_in_every_cube_process(tmp_path: Path) -> None:

    first = clickhouse_time(tmp_path, True, "DateTime", MARKED_QUERY)
    second = clickhouse_time(tmp_path, True, "DateTime", MARKED_QUERY)
    assert first["gte"] == second["gte"] and first["out"] == second["out"]
    other = clickhouse_time(
        tmp_path, True, "DateTime", MARKED_QUERY, secret="another-secret-" + "x" * 32
    )
    assert other["gte"] != first["gte"]

    assert SECRET not in first["gte"] and SECRET not in first["out"]

    close = first["gte"].split("{{ column }}")[1].split(" gte")[0]
    compiled = MARKED_QUERY.replace("/*sz<*/", first["open"]).replace("/*>sz*/", close)
    elsewhere = clickhouse_time(tmp_path, True, "DateTime", compiled)
    assert elsewhere["out"] == first["out"]

    stranger = clickhouse_time(
        tmp_path, True, "DateTime", compiled, secret="another-secret-" + "x" * 32
    )
    assert stranger["out"].startswith("ERR")


def test_clickhouse_time_filters_follow_the_column_type_where_the_server_compares_them_wrong(
    tmp_path: Path,
) -> None:

    fine = clickhouse_time(tmp_path, False, "DateTime", "SELECT 1")
    assert fine["gte"] == "{{ column }} gte {{ param }}"

    dt = clickhouse_time(tmp_path, True, "DateTime", MARKED_QUERY)
    assert re.fullmatch(
        r"/\*sz[0-9a-f]{16}<\*/\{\{ column \}\}/\*>sz[0-9a-f]{16}\*/ gte \{\{ param \}\}", dt["gte"]
    )
    assert dt["log"][0] == (
        "DESCRIBE (SELECT `a`.ts FROM (SELECT ts, toDateTime(s) AS x FROM t WHERE (v > 1)) AS `a`)"
    )
    assert dt["out"] == (
        "SELECT count(*) FROM (SELECT ts, toDateTime(s) AS x FROM t WHERE (v > 1)) AS `a`"
        " WHERE `a`.ts >= parseDateTimeBestEffort('2026-11-30T16:00:00.000Z')"
        " AND `a`.ts <= parseDateTimeBestEffort('2026-12-03T15:59:59.999Z')"
        " AND `a`.id > 5"
    )

    assert sum(entry.startswith("DESCRIBE") for entry in dt["log"]) == 1

    dt64 = clickhouse_time(tmp_path, True, "Nullable(DateTime64(6, 'Asia/Shanghai'))", MARKED_QUERY)
    assert "`a`.ts >= parseDateTime64BestEffort('2026-11-30T16:00:00.000Z', 6) AND" in dt64["out"]

    agg = clickhouse_time(tmp_path, True, "SimpleAggregateFunction(max, DateTime)", MARKED_QUERY)
    assert agg["out"] == dt["out"]
    many = clickhouse_time(
        tmp_path,
        True,
        "SimpleAggregateFunction(sumMap, Array(DateTime), Array(Int64))",
        MARKED_QUERY,
    )
    assert many["out"].startswith("ERR")

    again = clickhouse_time(tmp_path, True, "DateTime", MARKED_QUERY, describe_fails=1)
    assert again["out"] == dt["out"]

    for column_type, fails in (("DateTime", 2), (None, 0)):
        failed = clickhouse_time(tmp_path, True, column_type, MARKED_QUERY, describe_fails=fails)
        assert failed["out"].startswith("ERR") and "可以重试" in failed["out"]
        assert all(entry.startswith("DESCRIBE") for entry in failed["log"]), failed["log"]
        assert sum(entry.startswith("DESCRIBE") for entry in failed["log"]) == 2

    loose = clickhouse_time(
        tmp_path,
        True,
        "DateTime",
        "SELECT 1 FROM t WHERE /*sz<*/now()/*>sz*/ >= parseDateTime64BestEffort('2026-12-01T00:00:00.000', 3)",
    )
    assert loose["out"].startswith("ERR") and "认不出" in loose["out"] and loose["log"] == []

    refused = clickhouse_time(
        tmp_path,
        True,
        "DateTime",
        "SELECT 2 WHERE t >= parseDateTime64BestEffort('2026-12-01T00:00:00.000Z', 3)",
    )
    assert refused["out"].startswith("ERR") and "21.3" in refused["out"] and refused["log"] == []


def test_clickhouse_time_marks_cannot_be_forged_by_filter_values(tmp_path: Path) -> None:

    literal = "SELECT 1 FROM t AS `a` WHERE `a`.s = '/*sz<*/x/*>sz*/ >= parseDateTime64BestEffort(''y'', 3)'"
    for wrong in (False, True):
        result = run_driver(
            "clickhouse",
            "clickhouse-driver",
            "const d = new D.ClickHouseDriver({ dataSource }, makeClient);"
            f"say(await d.query({json.dumps(literal)}).catch((e) => 'ERR ' + e.message));",
            tmp_path,
            prelude=CLICKHOUSE_CLIENT.replace("KNOWN", "[]").replace("OLD", "true")
            + f"globalThis.wrongTime = {str(wrong).lower()}; globalThis.probeClient = makeClient;",
        )

        assert result == literal, result
    plain = "SELECT 1 FROM t AS `a` WHERE `a`.s = '/*sz<*/x/*>sz*/'"
    for wrong in (False, True):
        result = run_driver(
            "clickhouse",
            "clickhouse-driver",
            "const d = new D.ClickHouseDriver({ dataSource }, makeClient);"
            f"say(await d.query({json.dumps(plain)}));",
            tmp_path,
            prelude=CLICKHOUSE_CLIENT.replace("KNOWN", "[]").replace("OLD", "true")
            + f"globalThis.wrongTime = {str(wrong).lower()}; globalThis.probeClient = makeClient;",
        )
        assert result == plain


def test_clickhouse_time_probe_is_shared_while_in_flight(tmp_path: Path) -> None:

    prelude = (
        "globalThis.made = 0; globalThis.probeClient = () => { globalThis.made++; return {"
        "  jsonHandling: { parse: JSON.parse }, close: async () => {},"
        "  async query() { await new Promise((r) => setTimeout(r, 50)); throw new Error('unreachable'); } }; };"
        "const first = c.driverFactory({ dataSource });"
    )
    made = run_driver(
        "clickhouse",
        "clickhouse-driver",
        "await first; say(globalThis.made);",
        tmp_path,
        prelude=prelude,
    )
    assert made == 1


def test_clickhouse_time_rounds_constants_finer_than_the_column(tmp_path: Path) -> None:

    sql = (
        "SELECT 1 FROM t AS `a` WHERE /*sz<*/`a`.c/*>sz*/ >= parseDateTime64BestEffort('2026-12-03T15:59:59.999', 6, 'UTC')"
        " AND /*sz<*/`a`.c/*>sz*/ < parseDateTime64BestEffort('2026-12-03T15:59:59.999', 3)"
        " AND /*sz<*/`a`.c/*>sz*/ <= parseDateTime64BestEffort('2026-12-03T15:59:59.999', 3)"
        " AND /*sz<*/`a`.c/*>sz*/ = parseDateTime64BestEffort('2026-12-03T15:59:59.999', 6, 'UTC')"
    )
    dt = clickhouse_time(tmp_path, True, "DateTime", sql)["out"]
    assert dt == (
        "SELECT 1 FROM t AS `a` WHERE `a`.c >= parseDateTimeBestEffort('2026-12-03T15:59:59.999', 'UTC') + 1"
        " AND `a`.c < parseDateTimeBestEffort('2026-12-03T15:59:59.999') + 1"
        " AND `a`.c <= parseDateTimeBestEffort('2026-12-03T15:59:59.999')"
        " AND 0"
    )
    day = (
        "SELECT 1 FROM t AS `a` WHERE /*sz<*/`a`.c/*>sz*/ >= parseDateTime64BestEffort('2026-12-01T00:00:00.000', 6, 'UTC')"
        " AND /*sz<*/`a`.c/*>sz*/ <= parseDateTime64BestEffort('2026-12-01T00:00:00.000', 6, 'UTC')"
        " AND /*sz<*/`a`.c/*>sz*/ < parseDateTime64BestEffort('2026-12-03T08:00:00.000', 6, 'UTC')"
    )
    assert clickhouse_time(tmp_path, True, "Date", day)["out"] == (
        "SELECT 1 FROM t AS `a` WHERE `a`.c >= toDate('2026-12-01')"
        " AND `a`.c <= toDate('2026-12-01') AND `a`.c < toDate('2026-12-03') + 1"
    )

    zoned = (
        "SELECT 1 FROM t AS `a` WHERE /*sz<*/`a`.c/*>sz*/ >= parseDateTime64BestEffort('2026-11-30T16:00:00.000Z', 3, 'Asia/Shanghai')"
        " AND /*sz<*/`a`.c/*>sz*/ < parseDateTime64BestEffort('2026-12-01T00:00:00.000Z', 3, 'Asia/Shanghai')"
        " AND /*sz<*/`a`.c/*>sz*/ <= parseDateTime64BestEffort('2026-12-01T00:00:00.000Z', 3, 'UTC')"
        " AND /*sz<*/`a`.c/*>sz*/ >= parseDateTime64BestEffort('2026-12-01T00:00:00.000', 6, 'Asia/Shanghai')"
    )
    assert clickhouse_time(tmp_path, True, "Date", zoned)["out"] == (
        "SELECT 1 FROM t AS `a` WHERE `a`.c >= toDate('2026-12-01')"
        " AND `a`.c < toDate('2026-12-01') + 1 AND `a`.c <= toDate('2026-12-01')"
        " AND `a`.c >= toDate('2026-12-01')"
    )

    bare = "SELECT 1 FROM t AS `a` WHERE /*sz<*/`a`.c/*>sz*/ >= parseDateTime64BestEffort('2026-12-01T00:00:00.000Z', 3)"
    assert clickhouse_time(tmp_path, True, "Date", bare)["out"].startswith("ERR")

    fine = "SELECT 1 FROM t AS `a` WHERE /*sz<*/`a`.c/*>sz*/ >= parseDateTime64BestEffort('2026-12-01T00:00:00.123456', 6, 'UTC')"
    assert (
        "toDateTime64(`a`.c, 6, 'UTC') >="
        in clickhouse_time(tmp_path, True, "DateTime64(3)", fine)["out"]
    )


def test_clickhouse_dialect_adds_intervals_with_plus_and_minus(tmp_path: Path) -> None:

    result = run_driver(
        "clickhouse",
        "clickhouse-driver",
        "const Q = c.dialectFactory({dataSource}); const q = new Q();"
        "say([q.addInterval('t', '1 year'), q.subtractInterval('t', '1 month')]);",
        tmp_path,
    )
    assert result == ["plus(t, INTERVAL 1 year)", "minus(t, INTERVAL 1 month)"]


@pytest.mark.parametrize("kind", ["hive", "spark"])
def test_hive_statements_follow_the_cube_timeout(kind: str, tmp_path: Path) -> None:
    getenv = "module.exports = { getEnv: () => 90 };"
    log = run_driver(
        kind,
        "jdbc-driver",
        "const conn = { createStatement(done) { done(null, {"
        "  setQueryTimeout(seconds, ready) { log.push(seconds); ready(null); },"
        "  run(sql) { log.push(sql); } }); } };"
        "const d = new D.JDBCDriver({ dataSource }, conn);"
        "await d.executeStatement(conn, 'SELECT 1'); say(log);",
        tmp_path,
        **{"shared/index.js": getenv},
    )
    assert log == [90, "SELECT 1"]


@pytest.mark.parametrize("kind", ["hive", "spark"])
def test_hive_connection_is_destroyed_after_a_failed_statement(kind: str, tmp_path: Path) -> None:

    log = run_driver(
        kind,
        "jdbc-driver",
        "let n = 0;"
        "const open = () => { const id = ++n; return { id, createStatement(done) { done(null, {"
        "  setQueryTimeout(seconds, ready) { ready(null); },"
        "  run(sql) { if (sql === 'SLOW') throw new Error('timed out'); return [id]; } }); } }; };"
        "const idle = [];"
        "const pool = {"
        "  async acquire() { return idle.pop() || open(); },"
        "  async release(conn) { log.push('release ' + conn.id); idle.push(conn); },"
        "  async destroy(conn) { log.push('destroy ' + conn.id); } };"
        "const d = new D.JDBCDriver({ dataSource }, null); d.pool = pool;"
        "log.push(await d.queryPromised('SELECT 1'));"
        "await d.queryPromised('SLOW').catch((e) => log.push(e.message));"
        "log.push(await d.queryPromised('SELECT 1')); say(log);",
        tmp_path,
        **{"shared/index.js": "module.exports = { getEnv: () => 5 };"},
    )

    assert log == ["release 1", [1], "destroy 1", "timed out", "release 2", [2]]


def test_a_driver_without_the_hook_is_refused(tmp_path: Path) -> None:

    stub = {"mysql-driver/index.js": "module.exports = { MySqlDriver: class {} };"}
    result = run_driver("mysql", "mysql-driver", "say({});", tmp_path, **stub)
    assert "setTimeZone" in result["error"]


def test_clickhouse_dialect_groups_and_orders_by_expression(tmp_path: Path) -> None:

    result = run_driver(
        "clickhouse",
        "clickhouse-driver",
        "const Q = c.dialectFactory({dataSource}); say(new Q().sqlTemplates());",
        tmp_path,
    )
    assert result["statements"] == {
        "group_by_exprs": "{{ group_by | map(attribute='expr') | join(', ') }}",
        "select": "S",
    }
    assert result["expressions"]["order_by"].startswith("{{ expr }} ")
    assert "index" not in result["expressions"]["order_by"]
    assert result["expressions"]["cast"] == "C"

    assert "isNotDistinctFrom" not in result["expressions"]["is_not_distinct_from"]


@pytest.mark.parametrize("zone", ["UTC", "Asia/Shanghai", "America/New_York"])
def test_clickhouse_time_filter_values_read_in_query_timezone(tmp_path: Path, zone: str) -> None:

    result = run_driver(
        "clickhouse",
        "clickhouse-driver",
        f"const Q = c.dialectFactory({{dataSource}}); const q = new Q(); q.timezone = '{zone}';"
        "say(q.buildSqlAndParams());",
        tmp_path,
    )
    assert result == [
        f"t = parseDateTime64BestEffort(?, 6, '{zone}') AND t >= parseDateTime64BestEffort(?, 6)",
        ["v", "w"],
    ]


@pytest.mark.parametrize(
    ("cast", "warned"),
    [
        ("parseDateTime64BestEffort({{ expr }}, 6, 'UTC')", 0),
        ("parseDateTime64BestEffort({{ expr }}, 3, 'UTC')", 1),
    ],
)
def test_clickhouse_time_param_cast_drift_is_reported(
    tmp_path: Path, cast: str, warned: int
) -> None:

    path = "schema-compiler/dist/src/adapter/ClickHouseQuery.js"
    stub = DRIVER_STUBS[path].replace("parseDateTime64BestEffort({{ expr }}, 6, 'UTC')", cast)
    result = run_driver(
        "clickhouse",
        "clickhouse-driver",
        "const warns = []; console.warn = (m) => warns.push(String(m));"
        "const Q = c.dialectFactory({dataSource}); new Q().sqlTemplates(); new Q().sqlTemplates();"
        "say(warns.filter((m) => m.includes('time_param_cast')));",
        tmp_path,
        **{path: stub},
    )
    assert len(result) == warned


OLD_LATE = (
    "这个 ClickHouse 版本（20.8 一类）按时间分组时，1970-01-01（常见的默认日期）及更早、2106-02-06 以后的时间会落到错的日子："
    "请先筛掉这些行，或在数据集 SQL 里把默认日期换成空值（Date 列写 nullIf(列, toDate(0))，"
    "DateTime 列写 nullIf(列, toDateTime(0))），或升级到 21.3 以上"
)


def test_clickhouse_new_servers_keep_cube_time_grouping(tmp_path: Path) -> None:

    def dialect(wrong: bool) -> dict:
        prelude = (
            CLICKHOUSE_CLIENT.replace("KNOWN", "[]").replace("OLD", "true")
            + f"globalThis.wrongTime = {str(wrong).lower()}; globalThis.columnType = null;"
            "globalThis.describeFails = 0; globalThis.probeClient = makeClient;"
        )
        script = (
            "const Q = c.dialectFactory({dataSource}); const q = new Q(); q.timezone = 'UTC';"
            "const [open, rest] = q.sqlTemplates().filters.gte.split('{{ column }}');"
            "say({ own: Object.getOwnPropertyNames(Q.prototype), mark: open + rest.split(' gte')[0],"
            " tz: q.convertTz ? q.convertTz('f') : null,"
            " month: q.timeGroupedColumn ? q.timeGroupedColumn('month', 'f') : null });"
        )
        return run_driver("clickhouse", "clickhouse-driver", script, tmp_path, prelude=prelude)

    new = dialect(False)
    assert "timeGroupedColumn" not in new["own"]

    assert new["tz"] == (
        "if(match(toTypeName(f), '(^|[(, ])Date(32)?[)]*$'),"
        " toDateTime64(f, 6, 'UTC'), toTimeZone(toDateTime64(f, 6), 'UTC'))"
    )

    pattern = re.search(r"match\(toTypeName\(f\), '([^']+)'\)", new["tz"]).group(1)
    dates = [
        "Date",
        "Date32",
        "Nullable(Date)",
        "Nullable(Date32)",
        "LowCardinality(Date)",
        "LowCardinality(Nullable(Date))",
        "LowCardinality(Date32)",
        "SimpleAggregateFunction(max, Date)",
    ]
    others = [
        "DateTime",
        "DateTime('Asia/Shanghai')",
        "DateTime64(3, 'UTC')",
        "Nullable(DateTime)",
        "LowCardinality(Nullable(DateTime))",
        "String",
        "Nullable(DateTime64(6))",
    ]
    assert all(re.search(pattern, t) for t in dates)
    assert not any(re.search(pattern, t) for t in others)
    old = dialect(True)

    old = {
        k: re.sub(r"/\*>?szc[0-9a-f]+<?\*/", "", v) if isinstance(v, str) else v
        for k, v in old.items()
    }

    assert f"toDateTime64(f, 6{old['mark']}, timezone())" in old["tz"]
    old = {key: value.replace(old["mark"], "") for key, value in old.items() if key != "own"}
    assert "toDateTime64(f, 6, timezone())" in old["tz"] and "throwIf(" in old["tz"]

    checks = (
        "toDateOrNull(toString(f)) >= toDate('2106-02-06')"
        " OR toDateTime64(f, 6, timezone()) >= toDateTime64('2106-02-06 00:00:00', 6, 'UTC')"
        " OR toDateTime64(f, 6, timezone()) < toDateTime64('1970-01-01 00:00:00', 6, 'UTC')"
    )
    month = "toDateTime64(toDateTime(toStartOfMonth(f, 'UTC'), 'UTC'), 0, 'UTC')"

    wrapped = (
        f" OR toDateTime64({month}, 6, timezone()) >= toDateTime64('2106-02-06 00:00:00', 6, 'UTC')"
    )
    assert (
        old["month"] == f"if(throwIf(ifNull({checks}{wrapped}, 0), '{OLD_LATE}'), {month}, {month})"
    )
    assert old["tz"].startswith(f"if(throwIf(ifNull({checks}, 0), ")

    assert "toDateTime64(toDateTime(f, 'UTC'), 6, 'UTC')" in old["tz"]


def test_clickhouse_date_columns_follow_the_query_timezone(tmp_path: Path) -> None:

    prelude = (
        CLICKHOUSE_CLIENT.replace("KNOWN", "[]").replace("OLD", "true")
        + "globalThis.wrongTime = true; globalThis.columnType = 'Date';"
        "globalThis.describeFails = 0; globalThis.probeClient = makeClient;"
    )
    script = (
        "const Q = c.dialectFactory({dataSource}); const q = new Q(); q.timezone = 'UTC';"
        "const conv = q.convertTz('`a`.`d`');"
        "const d = new D.ClickHouseDriver({ dataSource }, makeClient);"
        "const run = (sql) => d.query(sql).then(() => log[log.length - 1].query || log[log.length - 1], (e) => 'ERR ' + e.message);"
        "say({ cast: q.dateTimeCast(\"'2026-12-01T00:00:00.000Z'\"),"
        " between: await run(`SELECT 1 FROM t AS \\`a\\` WHERE ${conv} BETWEEN '2026-12-01' AND '2026-12-02'`),"
        " inside: await run(`SELECT 1 FROM t AS \\`a\\` WHERE '2026-12-01' <= ${conv}`),"
        " full: await run(`SELECT 1 FROM t AS \\`a\\` WHERE ${conv} BETWEEN '2026-12-01 00:00:00' AND '2026-12-02 00:00:00'`),"
        " grouped: await run(`SELECT ${conv} AS m FROM t AS \\`a\\` GROUP BY ${conv}`),"
        " eq: await run(`SELECT 1 FROM t AS \\`a\\` WHERE ${conv} = parseDateTimeBestEffort('2026-12-01T00:00:00.000Z')`),"
        " ne: await run(`SELECT 1 FROM t AS \\`a\\` WHERE ${conv} != parseDateTimeBestEffort('2026-12-01T08:30:00.000Z')`),"
        " early: await run(`SELECT 1 FROM t AS \\`a\\` WHERE ${conv} >= parseDateTimeBestEffort('1900-01-01T00:00:00.000Z')`) });"
    )
    out = run_driver("clickhouse", "clickhouse-driver", script, tmp_path, prelude=prelude)
    assert out.get("cast") == "parseDateTime64BestEffort('2026-12-01T00:00:00.000Z', 3, 'UTC')", out
    for key in ("between", "inside"):
        assert out[key].startswith("ERR") and "只有日期的文字比较算不对" in out[key], out[key]
        assert "BETWEEN '2026-12-01 00:00:00' AND '2026-12-31 00:00:00'" in out[key]

    assert not out["full"].startswith("ERR") and "szc" not in out["full"], out["full"]
    assert not out["grouped"].startswith("ERR") and "szc" not in out["grouped"], out["grouped"]

    assert out["eq"].endswith("= toDateTime64('2026-12-01 00:00:00.000', 6, 'UTC')"), out["eq"]
    assert out["ne"].endswith("!= toDateTime64('2026-12-01 08:30:00.000', 6, 'UTC')"), out["ne"]
    assert out["early"].startswith("ERR"), out["early"]

    sql = (
        "SELECT 1 FROM t AS `a` WHERE /*sz<*/`a`.c/*>sz*/ >= "
        "parseDateTime64BestEffort('2026-11-30T16:00:00.000Z', 3, 'Asia/Shanghai')"
    )
    for low, plain in (
        ("LowCardinality(Date)", "Date"),
        ("LowCardinality(Nullable(Date))", "Nullable(Date)"),
        ("LowCardinality(Nullable(DateTime))", "Nullable(DateTime)"),
    ):
        want = clickhouse_time(tmp_path, True, plain, sql)["out"]
        assert (
            not want.startswith("ERR") and clickhouse_time(tmp_path, True, low, sql)["out"] == want
        )


def test_clickhouse_time_constants_outside_what_old_servers_parse(tmp_path: Path) -> None:

    def out(column_type: str, op: str, text: str, tz: str = "") -> str:
        sql = f"SELECT 1 FROM t AS `a` WHERE /*sz<*/`a`.c/*>sz*/ {op} parseDateTime64BestEffort('{text}', 3{tz})"
        return clickhouse_time(tmp_path, True, column_type, sql)["out"].removeprefix(
            "SELECT 1 FROM t AS `a` WHERE "
        )

    every = "(`a`.c IS NOT NULL)"
    assert out("DateTime", ">=", "1900-01-01T00:00:00.000Z") == every
    assert out("Nullable(DateTime)", "<", "1900-01-01T00:00:00.000Z") == "0"
    assert out("Date", ">", "1969-12-31T16:00:00.000Z") == every
    assert out("DateTime('Asia/Shanghai')", "<=", "2200-01-01T00:00:00.000Z") == every
    assert out("DateTime", "=", "2200-01-01T00:00:00.000Z") == "0"
    assert out("DateTime64(3)", ">=", "1900-01-01T00:00:00.000Z") == (
        "`a`.c >= fromUnixTimestamp64Milli(toInt64(-2208988800000))"
    )
    assert out("Nullable(DateTime64(6, 'UTC'))", "<", "2200-01-01T00:00:00.5", ", 'UTC'") == (
        "`a`.c < fromUnixTimestamp64Micro(toInt64(7258118400500000))"
    )

    assert out("DateTime64(3)", ">=", "1899-12-31 19:00:00", ", 'America/New_York'") == (
        "`a`.c >= fromUnixTimestamp64Milli(toInt64(-2208988800000))"
    )

    sh, ny = ", 'Asia/Shanghai'", ", 'America/New_York'"
    assert out("DateTime64(3)", ">=", "0001-01-01", ", 'UTC'") == (
        "`a`.c >= fromUnixTimestamp64Milli(toInt64(-62135596800000))"
    )
    assert out("DateTime64(6)", ">=", "0001-01-01", sh).startswith(
        "`a`.c >= fromUnixTimestamp64Micro(toInt64(-62135"
    )
    for op in ("=", "<>", ">=", "<", "<=", ">"):
        assert out("DateTime64(3)", op, "9999-12-31 23:59:59", sh) == (
            f"`a`.c {op} fromUnixTimestamp64Milli(toInt64(253402271999000))"
        )
    assert out("DateTime64(6)", "=", "9999-12-31 23:59:59", sh) == (
        "`a`.c = fromUnixTimestamp64Micro(toInt64(253402271999000000))"
    )
    assert out("DateTime64(3)", "<", "0001-01-01", ny) == (
        "`a`.c < fromUnixTimestamp64Milli(toInt64(-62135579038000))"
    )

    assert out("DateTime64(3)", ">=", "0000-12-31T16:00:00.000Z") == (
        "`a`.c >= fromUnixTimestamp64Milli(toInt64(-62135625600000))"
    )

    assert out("DateTime64(9)", "=", "9999-12-31 23:59:59", sh) == "0"

    assert out("Date", "<=", "9999-12-31T23:59:59.999Z") == every
    assert out("Nullable(Date)", ">", "2200-01-01T00:00:00.000Z") == "0"
    assert out("DateTime64(9)", "<", "9999-12-31T23:59:59.999Z", ", 'UTC'") == every
    assert out("DateTime64(9, 'UTC')", ">=", "9999-12-31T00:00:00.000Z") == "0"

    for args in (
        ("DateTime64(2)", ">=", "1900-01-01T00:00:00.000Z"),
        ("DateTime64(3)", ">=", "1900-01-01T00:00:00.000"),
        ("Date", "<", "2120-01-01T00:00:00.000Z"),
        ("DateTime", "<", "2106-02-07T01:00:00.000Z"),
    ):
        assert out(*args).startswith("ERR") and "超出" in out(*args), args


def test_clickhouse_time_equals_with_the_users_own_text(tmp_path: Path) -> None:

    def out(column_type: str, op: str, text: str) -> str:
        sql = f"SELECT 1 FROM t AS `a` WHERE /*sz<*/`a`.c/*>sz*/ {op} parseDateTime64BestEffort('{text}', 6, 'UTC')"
        return clickhouse_time(tmp_path, True, column_type, sql)["out"].removeprefix(
            "SELECT 1 FROM t AS `a` WHERE "
        )

    for column_type in ("Date", "Nullable(Date)"):
        assert out(column_type, ">=", "2026-01-15") == "`a`.c >= toDate('2026-01-15')"
        assert out(column_type, "<=", "2026-01-15") == "`a`.c <= toDate('2026-01-15')"
        assert out(column_type, "<", "2026-01-15") == "`a`.c < toDate('2026-01-15')"
        assert out(column_type, ">", "2026-01-15") == "`a`.c > toDate('2026-01-15')"

    assert out("Date", ">=", "2026-01-15 03:00:00") == "`a`.c >= toDate('2026-01-15') + 1"
    assert out("Date", "<=", "2026-01-15 03:00:00") == "`a`.c <= toDate('2026-01-15')"
    assert out("Date", "<", "2026-01-15 03:00:00") == "`a`.c < toDate('2026-01-15') + 1"
    assert (
        out("DateTime", ">=", "2026-01-15")
        == "`a`.c >= parseDateTimeBestEffort('2026-01-15', 'UTC')"
    )
    assert out("DateTime64(3)", "<=", "2026-01-15") == (
        "`a`.c <= parseDateTime64BestEffort('2026-01-15', 3, 'UTC')"
    )
    assert out("Date", "<", "1900-01-01") == "0"
    assert out("Date", ">", "1900-01-01") == "(`a`.c IS NOT NULL)"

    refused = out("Date", ">=", "2026-01-15 03:00")
    assert refused.startswith("ERR") and "没有保证算对" in refused and "'UTC'" not in refused


def test_clickhouse_time_column_type_comes_from_the_outermost_alias(tmp_path: Path) -> None:

    inner = (
        "SELECT count(*) FROM (SELECT toDateTime(ts) AS ts FROM (SELECT ts FROM t2) AS `a`) AS `a`"
        " WHERE /*sz<*/`a`.ts/*>sz*/ >= parseDateTime64BestEffort('2026-11-30T16:00:00.000Z', 3)"
    )
    result = clickhouse_time(tmp_path, True, "DateTime", inner)
    assert result["log"][0] == (
        "DESCRIBE (SELECT `a`.ts FROM (SELECT toDateTime(ts) AS ts FROM (SELECT ts FROM t2) AS `a`) AS `a`)"
    )
    twice = (
        "SELECT 1 FROM (SELECT ts FROM t) AS `a` JOIN (SELECT ts FROM u) AS `a` ON 1"
        " WHERE /*sz<*/`a`.ts/*>sz*/ >= parseDateTime64BestEffort('2026-11-30T16:00:00.000Z', 3)"
    )
    refused = clickhouse_time(tmp_path, True, "DateTime", twice)
    assert refused["out"].startswith("ERR") and "认不出" in refused["out"] and refused["log"] == []
    shared = (
        "SELECT 1 FROM (SELECT 1 FROM f1 JOIN `dim`.`days` AS `a` ON 1) AS x"
        " JOIN (SELECT 1 FROM f2 JOIN `dim`.`days` AS `a` ON 1) AS y ON 1"
        " WHERE /*sz<*/`a`.ts/*>sz*/ >= parseDateTime64BestEffort('2026-11-30T16:00:00.000Z', 3)"
    )
    result = clickhouse_time(tmp_path, True, "DateTime", shared)
    assert result["log"][0] == "DESCRIBE (SELECT `a`.ts FROM `dim`.`days` AS `a`)"
    assert not result["out"].startswith("ERR")


def test_clickhouse_column_type_errors_keep_the_server_text_out(tmp_path: Path) -> None:

    sql = "SELECT 1 FROM t AS `a` WHERE /*sz<*/`a`.c/*>sz*/ >= parseDateTime64BestEffort('2026-11-30T16:00:00.000Z', 3)"
    out = clickhouse_time(tmp_path, True, None, sql)["out"]
    assert out.startswith("ERR") and out.endswith("没问到，这条查询没执行，可以重试")
    assert "10.9.8.7" not in out and "DB::Exception" not in out


@pytest.mark.parametrize(
    "condition",
    [
        "t BETWEEN parseDateTime64BestEffort('2026-12-01T00:00:00.000Z', 3) AND parseDateTime64BestEffort('2026-12-02T00:00:00.000Z', 3)",
        "t IN ('2026-12-01', parseDateTime64BestEffort('2026-12-02T00:00:00.000Z', 3))",
        "parseDateTime64BestEffort('2026-12-01T00:00:00.000Z', 3) <= t",
        "t >= parseDateTimeBestEffort('2026-12-01T00:00:00.000Z')",
        "(t >= parseDateTime64BestEffort('2026-12-01', 6, 'UTC') AND t <= parseDateTime64BestEffort('2026-12-01', 6, 'UTC'))",
        "(t < parseDateTime64BestEffort('2026-12-01 03:00:00', 6, 'UTC') OR t > parseDateTime64BestEffort('2026-12-01 03:00:00', 6, 'UTC'))",
        "t = parseDateTime64BestEffort('2026-12-01 01:00:00', 6, 'Asia/Shanghai')",
    ],
)
def test_clickhouse_unmarked_time_constants_in_any_comparison_are_refused(
    tmp_path: Path, condition: str
) -> None:
    sql = f"SELECT 2 WHERE {condition}"
    assert clickhouse_time(tmp_path, True, "DateTime", sql)["out"].startswith("ERR")
    assert clickhouse_time(tmp_path, False, "DateTime", sql)["out"] == sql


@pytest.mark.parametrize(
    "condition",
    [
        "t >= parseDateTimeBestEffort('1970-01-01 00:00:00')",
        "t BETWEEN parseDateTimeBestEffort('2026-12-01') AND parseDateTime64BestEffort('2026-12-02 00:00:00', 3)",
        "t IN (parseDateTimeBestEffort('2026-12-01 03:00:00'))",
        "parseDateTimeBestEffort(s) >= t",
    ],
)
def test_clickhouse_users_own_time_conditions_are_left_alone(
    tmp_path: Path, condition: str
) -> None:

    sql = f"SELECT 2 FROM (SELECT * FROM t WHERE {condition}) AS `a`"
    assert clickhouse_time(tmp_path, True, "DateTime", sql)["out"] == sql
    marked = (
        sql
        + " WHERE /*sz<*/`a`.t/*>sz*/ >= parseDateTime64BestEffort('2026-11-30T16:00:00.000Z', 3)"
    )
    out = clickhouse_time(tmp_path, True, "DateTime", marked)["out"]
    assert out == sql + " WHERE `a`.t >= parseDateTimeBestEffort('2026-11-30T16:00:00.000Z')"


CLOCK = "let now = Date.now(); Date.now = () => now;"


def test_clickhouse_time_probe_failure_keeps_what_it_knew(tmp_path: Path) -> None:

    script = (
        "const marked = () => new (c.dialectFactory({dataSource}))().sqlTemplates().filters.gte.startsWith('/*sz');"
        "const before = marked();"
        "globalThis.probeClient = () => ({ jsonHandling: { parse: JSON.parse }, close: async () => {},"
        "  async query() { throw new Error('unreachable'); } });"
        "now += 61000; await c.driverFactory({ dataSource }); await new Promise((r) => setTimeout(r, 10));"
        "say({ before, after: marked() });"
    )
    prelude = (
        CLOCK
        + CLICKHOUSE_CLIENT.replace("KNOWN", "[]").replace("OLD", "true")
        + "globalThis.wrongTime = true; globalThis.probeClient = makeClient;"
    )
    assert run_driver("clickhouse", "clickhouse-driver", script, tmp_path, prelude=prelude) == {
        "before": True,
        "after": True,
    }
    never = (
        "globalThis.probeClient = () => ({ jsonHandling: { parse: JSON.parse }, close: async () => {},"
        "  async query() { throw new Error('unreachable'); } });"
    )
    assert run_driver(
        "clickhouse",
        "clickhouse-driver",
        "say(new (c.dialectFactory({dataSource}))().sqlTemplates().filters.gte.startsWith('/*sz'));",
        tmp_path,
        prelude=never,
    )


def test_clickhouse_same_driver_follows_a_server_upgrade(tmp_path: Path) -> None:

    sql = "SELECT 2 WHERE t >= parseDateTime64BestEffort('2026-12-01T00:00:00.000Z', 3)"
    script = (
        "const d = new D.ClickHouseDriver({ dataSource }, makeClient);"
        f"const before = await d.query({json.dumps(sql)}).catch((e) => 'ERR');"
        f"globalThis.wrongTime = false; now += 61000;"
        f"const after = await d.query({json.dumps(sql)}).catch((e) => 'ERR');"
        "say({ before, after });"
    )
    prelude = (
        CLOCK
        + CLICKHOUSE_CLIENT.replace("KNOWN", "[]").replace("OLD", "true")
        + "globalThis.wrongTime = true; globalThis.probeClient = makeClient;"
    )
    result = run_driver("clickhouse", "clickhouse-driver", script, tmp_path, prelude=prelude)
    assert result == {"before": "ERR", "after": sql}


@pytest.mark.parametrize("kind", ["mysql", "sqlserver"])
def test_rdbms_builtin_dialects(tmp_path: Path, kind: str) -> None:
    result, _ = run(
        f"process.stdout.write(JSON.stringify(c.dialectFactory({{dataSource: '{source(kind)}'}}) === undefined));",
        tmp_path,
    )
    assert result is True


SERVER_DIR = Path(os.environ.get("CUBE_SERVER_DIR", "/nonexistent"))


@pytest.mark.skipif(
    not (SERVER_DIR / "node_modules/@cubejs-backend/jdbc-driver").is_dir(),
    reason="需要装了 server-core 和七种驱动的目录（CUBE_SERVER_DIR）；Cube 镜像里可以直接跑那个脚本",
)
def test_real_drivers_guard_direct_sources_only() -> None:

    script = CUBE_JS.parents[1] / "backend/scripts/direct_query_driver_check.js"
    command = ["node", str(script), str(CUBE_JS)]
    out = subprocess.run(command, cwd=SERVER_DIR, capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stdout + out.stderr


def test_clickhouse_old_sql_cached_before_an_upgrade_runs_on_the_new_server(tmp_path: Path) -> None:

    script = (
        "const q = new (c.dialectFactory({dataSource}))(); q.timezone = 'UTC';"
        "const sql = 'SELECT ' + q.convertTz('`a`.ts') + ' FROM t AS `a`';"
        "const d = new D.ClickHouseDriver({ dataSource }, makeClient);"
        "globalThis.wrongTime = false; say(await d.query(sql));"
    )
    prelude = (
        CLICKHOUSE_CLIENT.replace("KNOWN", "[]").replace("OLD", "true")
        + "globalThis.wrongTime = true; globalThis.probeClient = makeClient;"
    )
    out = run_driver("clickhouse", "clickhouse-driver", script, tmp_path, prelude=prelude)
    assert "timezone()" not in out and "/*" not in out
    assert "toTimeZone(toDateTime64(`a`.ts, 6), 'UTC')" in out


def test_clickhouse_settings_reask_failure_keeps_the_last_answer(tmp_path: Path) -> None:

    script = (
        "let fails = 0; const client = { jsonHandling: { parse: JSON.parse }, async query(p) {"
        "  if (p.query.includes(' AS ok')) return { json: async () => [{ ok: 1 }] };"
        "  if (p.query.includes('system.settings')) {"
        "    if (fails-- > 0) throw new Error('network'); return { json: async () => [] }; }"
        "  log.push(p.clickhouse_settings); return p.query; } };"
        "const d = new D.ClickHouseDriver({ dataSource }, () => client);"
        "await d.query('SELECT 1'); now += 61000; fails = 1; await d.query('SELECT 2'); say(log);"
    )
    log = run_driver("clickhouse", "clickhouse-driver", script, tmp_path, prelude=CLOCK)
    assert "date_time_output_format" not in log[0]
    assert "date_time_output_format" not in log[1] and log[1]["readonly"] == "2"
