






const assert = require("node:assert/strict");
const http = require("node:http");

const HEX = "e".repeat(16);
const TYPES = { postgresql: "postgres", sqlserver: "mssql", hive: "jdbc", spark: "jdbc", doris: "mysql" };
const DIRECT = ["postgresql", "mysql", "oracle", "sqlserver", "clickhouse", "hive", "spark"];
const address = { host: "127.0.0.1", server: "127.0.0.1", port: 1, database: "d", user: "u", password: "p" };

const PROOF = {
  postgresql: /default_transaction_read_only = on/,
  mysql: /SET SESSION TRANSACTION READ ONLY[^]*max_execution_time = 7000/,
  oracle: /SET TRANSACTION READ ONLY[^]*callTimeout 7000/,
  sqlserver: /begin[^]*rollback/,
  clickhouse: /"readonly":"2","max_execution_time":7/,
  hive: /setQueryTimeout 7\b/,
  spark: /setQueryTimeout 7\b/,
};


function recorder(log) {
  const text = (sql) => (typeof sql === "string" ? sql : sql.text || JSON.stringify(sql));
  const note = (sql) => log.push(text(sql).replace(/\s+/g, " ").trim());
  const conn = {
    query: async (sql) => (note(sql), { rows: [], recordset: [], response_headers: {}, json: async () => ({ data: [], meta: [] }) }),
    command: async (sql) => note(sql),

    execute: async (sql) => (note(sql), Object.assign([[], []], { rows: [] })),
    rollback: async () => note("rollback"),
    begin: async () => note("begin"),
    input: () => {},
    cancel: () => {},
    request: () => conn,
    transaction: () => conn,
    createStatement: (done) =>
      done(null, {
        cancel: (ready) => ready(null),
        close: (ready) => ready(null),
        setQueryTimeout: (seconds, ready) => (note(`setQueryTimeout ${seconds}`), ready(null)),
        execute: (sql, ready) => (note(sql), ready(null, {})),
      }),
  };
  return conn;
}

(async () => {
  const server = http.createServer((request, response) => {
    const kind = /\/wh_([a-z]+)_/.exec(request.url)?.[1];
    const url = kind && TYPES[kind] === "jdbc" ? { url: "jdbc:hive2://127.0.0.1:1/d", dbType: "hive", properties: {} } : {};
    const driver = kind ? { type: TYPES[kind] || kind, ...address, ...url } : { user: "u", password: "p" };
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ driver }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, {
    SHUZI_MODEL_API_URL: `http://127.0.0.1:${server.address().port}`,
    CUBEJS_API_SECRET: "direct-query-driver-check-secret-32-bytes",
    CUBEJS_DB_QUERY_TIMEOUT: "7s",
    CUBEJS_DB_TYPE: "postgres",
  });
  const cube = require(process.argv[2] || "/cube/conf/cube.js");
  const load = (name) =>
    require(require.resolve(`@cubejs-backend/${name}`, { paths: [process.cwd()] }));
  const { CubejsServerCore } = load("server-core");


  async function trace(dataSource, preAggregations = false) {
    const driver = await CubejsServerCore.prototype.resolveDriver.call(
      { options: { driverFactory: cube.driverFactory } },
      { dataSource, preAggregations },
    );
    const log = [];
    const conn = recorder(log);

    driver.initialConnectPromise?.catch(() => {});
    driver.initialConnectPromise = Promise.resolve(conn);
    driver.pool = { acquire: async () => conn, release: async () => {} };
    driver.client = conn;
    await driver.query("SELECT 1", []);
    if (!dataSource || !dataSource.startsWith("wh_")) {
      await driver.query("CREATE TEMPORARY TABLE t (a int)", []);
      await driver.createSchemaIfNotExists("pre");
      await driver.loadPreAggregationIntoTable("pre.t", "CREATE TABLE pre.t AS SELECT 1", [], {});
    }
    if (conn.callTimeout) log.push(`callTimeout ${conn.callTimeout}`);
    return log;
  }

  const untouched = {
    "默认数据源（没写名字）": [undefined],
    默认数据源: ["default"],
    "默认数据源（预聚合）": ["default", true],
    租户的查询副本: [`tenant_${HEX}`],
    Doris: [`wh_doris_${HEX}`],
  };
  const before = {};
  for (const [name, args] of Object.entries(untouched)) before[name] = await trace(...args);
  for (const kind of DIRECT) {
    const log = (await trace(`wh_${kind}_${HEX}`)).join("\n");
    assert.match(log, PROOF[kind], `${kind} 没加固`);
    console.log(`通过 ${kind} 直连加固了`);
  }

  for (const [name, args] of Object.entries(untouched)) {
    assert.ok(before[name].length, `${name} 什么都没记到`);
    assert.deepEqual(await trace(...args), before[name], `${name} 被加固影响了`);
    console.log(`通过 ${name} 和加固前一样（${before[name].length} 条语句）`);
  }
  process.exit(0);
})().catch((error) => {
  console.error(`失败 ${error.stack || error}`);
  process.exit(1);
});
