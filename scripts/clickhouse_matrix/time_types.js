






process.env.CUBEJS_TESSERACT_SQL_PLANNER = "true";
const fs = require("node:fs");
const Module = require("node:module");

const src = `${fs.readFileSync("/conf/cube.js", "utf8")}
module.exports.__matrix = { guardDriver, clickhouseQuery, oldClickhouseQuery, checkClickhouseTime, clickhouseTime };`;
const loaded = new Module("/conf/cube.js");
loaded.paths = Module._nodeModulePaths("/cube");
loaded._compile(src, "/conf/cube.js");
const { guardDriver, clickhouseQuery, oldClickhouseQuery, checkClickhouseTime, clickhouseTime } =
  loaded.exports.__matrix;
const { prepareCompiler } = require("@cubejs-backend/schema-compiler/dist/src/compiler/PrepareCompiler");
const { ClickHouseDriver } = require("@cubejs-backend/clickhouse-driver");

const SOURCE = "wh_clickhouse_0123456789abcdef";
const [OLD, REF] = process.argv.slice(2);
guardDriver("clickhouse");

const TIMES = ["dt", "dtz", "d", "nd", "ndt", "t3", "t6z", "nt3", "sx", "h8"];
const MODEL = `
cube('x', { sql: 'SELECT * FROM default.tt', data_source: '${SOURCE}',
  measures: { n: { type: 'count' }, v: { sql: \`\${CUBE}.v\`, type: 'sum' } },
  dimensions: {
    id: { sql: \`\${CUBE}.id\`, type: 'number', primary_key: true },
${TIMES.filter((t) => !["sx", "h8"].includes(t)).map((t) => `    ${t}: { sql: \`\${CUBE}.${t}\`, type: 'time' },`).join("\n")}
    s: { sql: \`\${CUBE}.s\`, type: 'string' },
    sx: { sql: \`toDateTime(\${CUBE}.s)\`, type: 'time' },
    h8: { sql: \`addHours(\${CUBE}.dt, 8)\`, type: 'time' },
  },
  segments: { recent: { sql: \`\${CUBE}.dt >= toDateTime('2026-12-01 00:00:00')\` } } });
cube('g', { sql: 'SELECT dt, sum(v) AS v FROM default.tt GROUP BY dt', data_source: '${SOURCE}',
  measures: { v: { sql: \`\${CUBE}.v\`, type: 'sum' } },
  dimensions: { dt: { sql: \`\${CUBE}.dt\`, type: 'time', primary_key: true } } });
cube('j', { sql: 'SELECT a.id AS id, a.dt AS dt, a.v AS v, b.k AS k FROM default.tt AS a ANY LEFT JOIN (SELECT toUInt32(number) AS id, number % 3 AS k FROM numbers(3000)) AS b ON a.id = b.id', data_source: '${SOURCE}',
  measures: { v: { sql: \`\${CUBE}.v\`, type: 'sum' } },
  dimensions: { id: { sql: \`\${CUBE}.id\`, type: 'number', primary_key: true }, dt: { sql: \`\${CUBE}.dt\`, type: 'time' }, k: { sql: \`\${CUBE}.k\`, type: 'number' } } });
`;

const PLAIN = TIMES.filter((t) => !["sx", "h8"].includes(t));
const LOOSE = `
cube('u', { sql: 'SELECT * FROM default.tt', data_source: '${SOURCE}',
  measures: { n: { type: 'count' } },
  dimensions: {
    id: { sql: \`\${CUBE}.id\`, type: 'number', primary_key: true },
${PLAIN.map((t) => `    ${t}: { sql: 'if(\`u\`.id IN (SELECT \`w\`.id FROM default.tt AS \`w\`), \`u\`.${t}, \`u\`.${t})', type: 'time' },`).join("\n")}
  } });
`;

const FIXTURE = [
  "DROP TABLE IF EXISTS tt",
  `CREATE TABLE tt (id UInt32, dt DateTime, dtz DateTime('Asia/Shanghai'), d Date, nd Nullable(Date), ndt Nullable(DateTime),
    t3 DateTime64(3), t6z DateTime64(6, 'Asia/Shanghai'), nt3 Nullable(DateTime64(3)), s String, v UInt32)
    ENGINE = MergeTree ORDER BY dt`,

  `INSERT INTO tt SELECT toUInt32(number), b, b, toDate(b), if(number % 7 = 0, NULL, toDate(b)), if(number % 7 = 1, NULL, b),
    toDateTime64(ms, 3, 'UTC'), toDateTime64(ms, 6, 'UTC'), if(number % 7 = 2, NULL, toDateTime64(ms, 3, 'UTC')), toString(b), toUInt32(number % 97)
    FROM (SELECT number, toDateTime(1796083200 - 259200 + number * 337, 'UTC') AS b,
      concat(toString(b), '.', substring(toString(1000 + number % 1000), 2)) AS ms FROM numbers(2000))`,

  ...[
    [1796054399, "000"], [1796054400, "000"], [1796083199, "999"], [1796083200, "000"], [1796313599, "999"], [1796313600, "000"],
  ].map(([sec, ms], i) =>
    `INSERT INTO tt SELECT ${5000 + i}, b, b, toDate(b), toDate(b), b, toDateTime64(t, 3, 'UTC'), toDateTime64(t, 6, 'UTC'),
      toDateTime64(t, 3, 'UTC'), toString(b), 1 FROM (SELECT toDateTime(${sec}, 'UTC') AS b, concat(toString(b), '.${ms}') AS t)`,
  ),
];

function queries() {
  const out = [];
  for (const timezone of ["UTC", "Asia/Shanghai"]) {
    for (const t of TIMES) {
      const m = `x.${t}`;
      const base = { measures: ["x.n", "x.v"], timezone };
      out.push([`${t} 范围 按天 ${timezone}`, { ...base, timeDimensions: [{ dimension: m, granularity: "day", dateRange: ["2026-12-01", "2026-12-03"] }] }]);
      out.push([`${t} 范围 按月 ${timezone}`, { ...base, timeDimensions: [{ dimension: m, granularity: "month", dateRange: ["2026-11-29", "2026-12-02"] }] }]);
      for (const [operator, values] of [
        ["inDateRange", ["2026-12-01", "2026-12-03"]],
        ["notInDateRange", ["2026-12-01", "2026-12-03"]],
        ["beforeDate", ["2026-12-01"]],
        ["beforeOrOnDate", ["2026-12-01"]],
        ["afterDate", ["2026-12-03"]],
        ["afterOrOnDate", ["2026-12-03"]],
        ["equals", ["2026-12-01T00:00:00.000"]],
        ["equals", ["2026-11-30T16:00:00.000", "2026-12-03T15:59:59.999"]],
        ["notEquals", ["2026-12-01T00:00:00.000"]],

        ["equals", ["2026-12-01"]],
        ["equals", ["2026-12-01", "2026-12-03"]],
        ["notEquals", ["2026-12-01"]],
        ["notEquals", ["2026-12-01", "2026-12-03"]],
        ["equals", ["2026-12-01 00:00:00"]],
        ["equals", ["2026-12-01 03:00:00"]],
        ["notEquals", ["2026-12-01 03:00:00"]],
        ["equals", ["1900-01-01"]],
        ["notEquals", ["1900-01-01"]],
      ]) {
        out.push([`${t} ${operator} ${values.join(",")} ${timezone}`, { ...base, filters: [{ member: m, operator, values }] }]);
      }
    }

    out.push([`and/or 组合 ${timezone}`, { measures: ["x.n", "x.v"], timezone, filters: [{ or: [
      { member: "x.dt", operator: "beforeDate", values: ["2026-11-29"] },
      { and: [{ member: "x.t3", operator: "afterDate", values: ["2026-12-02"] }, { member: "x.id", operator: "gt", values: ["5"] }] },
    ] }] }]);
    out.push([`segment + 日期 ${timezone}`, { measures: ["x.n"], timezone, segments: ["x.recent"], timeDimensions: [{ dimension: "x.d", dateRange: ["2026-11-29", "2026-12-02"] }] }]);
    out.push([`子查询 group by ${timezone}`, { measures: ["g.v"], timezone, timeDimensions: [{ dimension: "g.dt", granularity: "day", dateRange: ["2026-12-01", "2026-12-03"] }] }]);
    out.push([`子查询 join ${timezone}`, { measures: ["j.v"], dimensions: ["j.k"], timezone, order: [["j.k", "asc"]], timeDimensions: [{ dimension: "j.dt", dateRange: ["2026-12-01", "2026-12-03"] }] }]);
  }
  return out;
}

async function compile(model) {
  const compilers = prepareCompiler(
    { localPath: () => "/", dataSchemaFiles: async () => [{ fileName: "m.js", content: model }] },
    { dbType: "clickhouse" },
  );
  await compilers.compiler.compile();
  return compilers;
}

const driver = (host) =>
  new ClickHouseDriver({ host, port: 8123, username: "default", password: "", database: "default", dataSource: SOURCE });

async function sqlOf(compilers, Query, query) {
  const [sql, params] = new Query(compilers, query).buildSqlAndParams();
  return { sql, params };
}

async function main() {
  const report = (row) => console.log(JSON.stringify(row));

  for (const [name, host, expect] of [["老库", OLD, true], ["对照库", REF, false]]) {
    await checkClickhouseTime(`${SOURCE}`, { host, port: 8123, username: "default", password: "", database: "default" });
    const got = clickhouseTime.get(SOURCE).wrong;
    report({ name: `探测 ${name}`, pass: got === expect, got });
    clickhouseTime.clear();
  }
  const started = Date.now();
  await checkClickhouseTime(SOURCE, { host: "unreachable.invalid", port: 8123, username: "default", password: "" });
  const miss = clickhouseTime.get(SOURCE);
  report({ name: "探测 连不上", pass: miss.wrong === undefined && miss.until - Date.now() <= 30000, ms: Date.now() - started });
  clickhouseTime.clear();

  const old = driver(OLD);
  const ref = driver(REF);

  const write = (d, query) =>
    d.client.command({ query, clickhouse_settings: { date_time_output_format: undefined, output_format_json_quote_decimals: undefined } });
  for (const statement of FIXTURE) {
    await write(old, statement);
    await write(ref, statement);
  }
  const dump = "SELECT id, toString(dt), toString(d), toString(nd), toString(t3), toString(t6z), toString(nt3), s FROM tt ORDER BY id";
  const [a, b] = await Promise.all([old.query(dump, []), ref.query(dump, [])]);
  report({ name: "两台库数据相同", pass: JSON.stringify(a) === JSON.stringify(b), rows: a.length });
  const compilers = await compile(MODEL);
  const Old = oldClickhouseQuery();
  const New = clickhouseQuery();
  for (const [name, query] of queries()) {
    try {
      const a = await sqlOf(compilers, Old, query);
      const b = await sqlOf(compilers, New, query);
      const [got, want] = await Promise.all([old.query(a.sql, a.params), ref.query(b.sql, b.params)]);

      const same = (rows) => JSON.stringify(rows.map((row) => JSON.stringify(row)).sort());
      const pass = same(got) === same(want);
      report({ name, pass, ...(pass ? { rows: got.length } : { got, want, sql: process.env.SHOW_SQL ? a.sql : undefined }) });
    } catch (error) {
      report({ name, pass: false, error: String(error.message).slice(0, 300) });
    }
  }

  const unknownType = async (name, d, compilers, query) => {
    try {
      const a = await sqlOf(compilers, Old, query);
      const b = await sqlOf(compilers, New, query);
      const [got, want] = await Promise.all([d.query(a.sql, a.params), ref.query(b.sql, b.params)]);
      const same = (rows) => JSON.stringify(rows.map((row) => JSON.stringify(row)).sort());
      const pass = same(got) === same(want);
      report({ name, pass, outcome: pass ? "对" : "错数", ...(pass ? {} : { got, want }) });
    } catch (error) {
      const refused = /这条查询(?:不|没)执行/.test(error.message);
      report({ name, pass: refused, outcome: refused ? "报错" : "别的错误", error: String(error.message).slice(0, 200) });
    }
  };

  const blind = driver(OLD);
  const plain = blind.client.plainQuery;
  blind.client.plainQuery = (p) =>
    String(p.query).startsWith("DESCRIBE") ? Promise.reject(new Error("DESCRIBE 故意失败")) : plain(p);
  for (const [name, query] of queries()) await unknownType(`问不到类型 ${name}`, blind, compilers, query);
  await blind.release();

  const loose = await compile(LOOSE);
  for (const timezone of ["UTC", "Asia/Shanghai"]) {
    for (const t of PLAIN) {
      for (const [operator, values] of [["inDateRange", ["2026-12-01", "2026-12-03"]], ["beforeDate", ["2026-12-01"]], ["equals", ["2026-12-01T00:00:00.000"]]]) {
        const query = { measures: ["u.n"], timezone, filters: [{ member: `u.${t}`, operator, values }] };
        await unknownType(`认不出来源 ${t} ${operator} ${timezone}`, old, loose, query);
      }
    }
  }

  await unknownType("筛选值带标记文字", old, compilers, {
    measures: ["x.n"], filters: [{ member: "x.s", operator: "equals", values: ["/*sz<*/2026-12-01 00:00:00/*>sz*/"] }],
  });
  await old.release();
  await ref.release();
}


async function big(host) {
  const model = ["tdt:ts", "td:d", "t64:t"].map((spec) => {
    const [table, column] = spec.split(":");
    return `cube('${table}', { sql: 'SELECT * FROM default.${table}', data_source: '${SOURCE}',
      measures: { n: { type: 'count' }, v: { sql: \`\${CUBE}.v\`, type: 'sum' } },
      dimensions: { c: { sql: \`\${CUBE}.${column}\`, type: 'time' }, s: { sql: \`toDateTime(toString(\${CUBE}.${column}))\`, type: 'time' } } });`;
  }).join("\n");
  const compilers = await compile(model);
  const d = driver(host);
  const Old = oldClickhouseQuery();
  for (const table of ["tdt", "td", "t64"]) {

    for (const dim of table === "tdt" ? ["c", "s"] : ["c"]) {
      const query = { measures: [`${table}.n`, `${table}.v`], timezone: "Asia/Shanghai", timeDimensions: [{ dimension: `${table}.${dim}`, dateRange: ["2026-12-01", "2026-12-03"] }] };
      const { sql, params } = await sqlOf(compilers, Old, query);
      const started = Date.now();
      try {
        const rows = await d.query(sql, params);
        const ms = Date.now() - started;
        await d.client.command({ query: "SYSTEM FLUSH LOGS", clickhouse_settings: { date_time_output_format: undefined, output_format_json_quote_decimals: undefined } });
        const [log] = await d.query(
          "SELECT read_rows, ProfileEvents.Values[indexOf(ProfileEvents.Names, 'SelectedMarks')] AS marks FROM system.query_log WHERE type = 'QueryFinish' AND query LIKE 'SELECT%default." + table + " %' AND query NOT LIKE '%query_log%' ORDER BY event_time DESC LIMIT 1",
          [],
        );
        console.log(JSON.stringify({ name: `大表 ${table}.${dim}`, rows, ms, ...log }));
      } catch (error) {
        console.log(JSON.stringify({ name: `大表 ${table}.${dim}`, error: String(error.message).slice(0, 300) }));
      }
    }
  }
  await d.release();
}

(OLD === "big" ? big(REF) : main()).catch((error) => {
  console.error(error.stack);
  process.exit(1);
});
