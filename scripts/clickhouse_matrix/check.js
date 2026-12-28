




const http = require("node:http");
const { createHmac } = require("node:crypto");

const SECRET = process.env.CUBEJS_API_SECRET;
const CLICKHOUSE = process.env.CLICKHOUSE_HOST;
const MODEL = "a".repeat(64);
const SOURCE = "wh_clickhouse_" + "c".repeat(16);
const ARTIFACT = "matrix";
const TOKEN_USER = "matrix-user";

const col = (name) => `{CUBE}.\`${name}\``;
const model = {
  cubes: [
    {
      name: "orders",
      data_source: SOURCE,

      sql: "SELECT `id`, `region`, `city`, `customer`, `created_at`, `order_date`, `amount` FROM `default`.`orders`",
      joins: [{ name: "regions", relationship: "many_to_one", sql: `${col("region")} = {regions}.\`code\`` }],
      dimensions: [
        { name: "id", sql: col("id"), type: "number", primary_key: true },
        { name: "region", sql: col("region"), type: "string" },
        { name: "city", sql: col("city"), type: "string" },
        { name: "created_at", sql: col("created_at"), type: "time" },
        { name: "order_date", sql: col("order_date"), type: "time" },
      ],
      measures: [
        { name: "total", sql: col("amount"), type: "sum" },
        { name: "n", type: "count" },
        { name: "customers", sql: col("customer"), type: "count_distinct" },
        { name: "running", sql: col("amount"), type: "sum", rolling_window: { trailing: "unbounded" } },
        { name: "last_year", multi_stage: true, sql: "{total}", type: "number", time_shift: [{ interval: "1 year", type: "prior" }] },
      ],
    },
    {
      name: "regions",
      data_source: SOURCE,
      sql: "SELECT `code`, `manager` FROM `default`.`regions`",
      dimensions: [
        { name: "code", sql: col("code"), type: "string", primary_key: true },
        { name: "manager", sql: col("manager"), type: "string" },
      ],
    },
    {


      name: "sh",
      data_source: SOURCE,
      sql: "SELECT `id`, `region` AS `sh__amt`, `amount` FROM `default`.`orders`",
      dimensions: [
        { name: "id", sql: col("id"), type: "number", primary_key: true },
        { name: "region", sql: col("sh__amt"), type: "string" },
      ],
      measures: [{ name: "amt", sql: col("amount"), type: "sum" }],
    },


    {
      name: "days",
      data_source: SOURCE,
      sql: "SELECT toDate('2026-09-01') + `number` AS `d` FROM `system`.`numbers` LIMIT 200",
      dimensions: [{ name: "d", sql: col("d"), type: "time", primary_key: true }],
    },
    ...[
      ["fa", "`default`.`orders`"],
      ["fb", "`default`.`far_all`"],
    ].map(([name, table]) => ({
      name,
      data_source: SOURCE,
      sql: `SELECT \`id\`, \`created_at\`, \`amount\` FROM ${table}`,
      joins: [{ name: "days", relationship: "many_to_one", sql: `toDate(${col("created_at")}) = {days}.\`d\`` }],
      dimensions: [{ name: "id", sql: col("id"), type: "number", primary_key: true }],
      measures: [{ name: "total", sql: col("amount"), type: "sum" }],
    })),


    ...[
      ["far", "SELECT * FROM `default`.`far_all`", ["created_at", "d"]],
      ["late", "SELECT * FROM `default`.`late`", ["d"]],

      ["z70", "SELECT * FROM `default`.`z70`", ["d", "dt"]],
      ["zn", "SELECT `id`, nullIf(`d`, toDate(0)) AS `d`, nullIf(`dt`, toDateTime(0)) AS `dt` FROM `default`.`z70`", ["d", "dt"]],

      ["x22", "SELECT 1 AS `id`, fromUnixTimestamp64Milli(toInt64(7258118400000), 'UTC') AS `t`, toDecimal64(1, 2) AS `amount`", ["t"]],

      ["txt", "SELECT `id`, toString(`created_at`) AS `ts`, `amount` FROM `default`.`orders`", ["ts"]],

      ["usr", "SELECT * FROM `default`.`orders` WHERE `created_at` >= parseDateTimeBestEffort('2026-01-01 00:00:00')", ["created_at"]],
      ["d64", "SELECT `id`, toDateTime64(`created_at`, 3, 'UTC') AS `t`, `amount` FROM `default`.`orders`", ["t"]],
      [
        "usr64",
        "SELECT * FROM (SELECT `id`, toDateTime64(`created_at`, 3, 'UTC') AS `t`, `amount` FROM `default`.`orders`) " +
          "WHERE `t` >= parseDateTime64BestEffort('2026-01-01 00:00:00', 3, 'UTC')",
        ["t"],
      ],

      ["fp", "SELECT * FROM `default`.`orders` WHERE {FILTER_PARAMS.fp.created_at.filter('created_at')}", ["created_at"]],

      ["fq", "SELECT * FROM `default`.`orders` AS `o` WHERE {FILTER_PARAMS.fq.created_at.filter('`o`.`created_at`')}", ["created_at"]],
      ["fd", "SELECT * FROM `default`.`orders` AS `o` WHERE {FILTER_PARAMS.fd.order_date.filter('`o`.`order_date`')}", ["order_date"]],

      ["d9", "SELECT `id`, toDateTime64(`created_at`, 9, 'UTC') AS `t`, `amount` FROM `default`.`orders`", ["t"]],
      ["d6", "SELECT `id`, toDateTime64(`created_at`, 6, 'UTC') AS `t`, `amount` FROM `default`.`orders`", ["t"]],

      ["z3", "SELECT `id`, `t3` AS `t`, `amount` FROM `default`.`zip`", ["t"]],
      ["z6", "SELECT `id`, `t6` AS `t`, `amount` FROM `default`.`zip`", ["t"]],

      ["nul", "SELECT `id`, if(`id` = 4, NULL, `created_at`) AS `t`, `amount` FROM `default`.`orders`", ["t"]],
      ["nd", "SELECT `id`, if(`id` = 4, NULL, `order_date`) AS `d`, `amount` FROM `default`.`orders`", ["d"]],

      ["d32", "SELECT `id`, toDate32(`order_date`) AS `d`, `amount` FROM `default`.`orders`", ["d"]],

      [
        "dup",
        "SELECT `id`, toDateTime(`created_at`) AS `created_at`, `amount` FROM " +
          "(SELECT `id`, toDateTime64(`created_at`, 3, 'UTC') AS `created_at`, `amount` FROM `default`.`orders`) AS `dup`",
        ["created_at"],
      ],
    ].map(([name, sql, times]) => ({
      name,
      data_source: SOURCE,
      sql,
      dimensions: [{ name: "id", sql: col("id"), type: "number", primary_key: true }, ...times.map((t) => ({ name: t, sql: col(t), type: "time" }))],
      measures: [
        { name: "total", sql: col("amount"), type: "sum" },
        { name: "n", type: "count" },
        { name: "mean", sql: col("amount"), type: "avg" },
      ],
    })),

    {
      name: "p64",
      data_source: SOURCE,
      sql: "SELECT `id`, `region`, toDateTime64(`created_at`, 3, 'UTC') AS `t`, `amount` FROM `default`.`orders`",
      dimensions: [
        { name: "id", sql: col("id"), type: "number", primary_key: true },
        { name: "region", sql: col("region"), type: "string" },
        { name: "t", sql: col("t"), type: "time" },
      ],
      measures: [{ name: "n", type: "count" }],
    },
    {
      name: "lcd",
      data_source: SOURCE,
      sql: "SELECT `id`, `city`, `d` FROM `default`.`lcd`",
      dimensions: [
        { name: "id", sql: col("id"), type: "number", primary_key: true },
        { name: "city", sql: col("city"), type: "string" },
        { name: "order_date", sql: col("d"), type: "time" },
      ],
      measures: [{ name: "n", type: "count" }],
    },
  ],
  views: [
    { name: "s64", cubes: [{ join_path: "p64", includes: ["region", "t", "n"] }] },
    { name: "lsales", cubes: [{ join_path: "lcd", includes: ["city", "order_date", "n"] }] },

    ...["nd", "d32", "d64"].map((name) => ({ name: `v_${name}`, cubes: [{ join_path: name, includes: "*" }] })),
    {
      name: "sales",
      cubes: [
        { join_path: "orders", includes: ["region", "city", "created_at", "order_date", "total", "n", "customers", "running", "last_year"] },
        { join_path: "orders.regions", includes: ["manager"] },
      ],
    },
  ],
};

function context(actor, extra = {}) {
  return { kind: "cube-query", model: MODEL, tenant: "t1", actor, actorType: "user", artifact: ARTIFACT, ...extra };
}

function serve() {
  const json = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };
  http
    .createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const url = new URL(req.url, "http://x");
      if (req.headers["x-cube-model-secret"] !== SECRET) return json(res, 401, {});
      if (url.pathname === `/internal/cube/model/${MODEL}`) return json(res, 200, model);
      if (url.pathname === `/internal/cube/datasource/${SOURCE}`)
        return json(res, 200, {
          driver: { type: "clickhouse", host: CLICKHOUSE, port: 8123, database: "default", username: "default", password: "" },
        });
      if (url.pathname === "/internal/cube/row-filter")

        return json(
          res,
          200,
          url.searchParams.get("actor") === "east" ? { member: "orders.region", values: ["east"] } : { all: true },
        );
      if (url.pathname === "/internal/cube/sql-auth")
        return json(res, 200, context(JSON.parse(body).password, { channel: "sql" }));
      if (url.pathname === "/internal/cube/sql-session" || url.pathname === "/internal/cube/logs")
        return json(res, 204);
      if (url.pathname === "/internal/cube/refresh-contexts") return json(res, 200, []);
      return json(res, 404, {});
    })
    .listen(9000, "0.0.0.0");
}

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
function jwt(payload) {
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}`;
  return `${head}.${createHmac("sha256", SECRET).update(head).digest("base64url")}`;
}


function norm(value) {
  if (value === null || value === undefined) return null;
  const text = String(value);
  if (/^-?\d+(\.\d+)?$/.test(text)) return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
  const time = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/.exec(text);
  return time ? `${time[1]}T${time[2]}` : text;
}
const rowsOf = (rows, keys) => rows.map((row) => keys.map((key) => norm(row[key])));

const D1 = "2026-12-01T00:00:00";
const BIG_EAST = "1234567890133.956789";

const T = "sales.created_at";
const CASES = [
  ["只查度量", { measures: ["sales.total", "sales.n", "sales.customers"] }, [["1234567890244.20679", "6", "4"]], true],
  [
    "字符串维度 + 度量",
    { dimensions: ["sales.region"], measures: ["sales.total"], order: [["sales.region", "asc"]] },
    [["east", BIG_EAST], ["north", "7.25"], ["south", "3"], ["west", "100.000001"]],
    true,
  ],
  [
    "按天、上海时区、日期范围",
    {
      measures: ["sales.total"],
      timeDimensions: [{ dimension: T, granularity: "day", dateRange: ["2026-12-01", "2026-12-03"] }],
      order: [[T, "asc"]],
      timezone: "Asia/Shanghai",
    },
    [[D1, BIG_EAST], ["2026-12-03T00:00:00", "0.000001"]],
    true,
  ],
  [
    "按月、上海时区",
    { measures: ["sales.total"], timeDimensions: [{ dimension: T, granularity: "month" }], order: [[T, "asc"]], timezone: "Asia/Shanghai" },
    [["2025-12-01T00:00:00", "7.25"], ["2026-10-01T00:00:00", "3"], [D1, "1234567890233.95679"]],
    true,
  ],
  ["包含", { measures: ["sales.n", "sales.total"], filters: [{ member: "sales.city", operator: "contains", values: ["zhou"] }] }, [["2", "13.5"]], true],
  ["等于", { measures: ["sales.n"], filters: [{ member: "sales.region", operator: "equals", values: ["east"] }] }, [["2"]], true],
  ["不等于", { measures: ["sales.n"], filters: [{ member: "sales.region", operator: "notEquals", values: ["east"] }] }, [["4"]], true],
  ["为空", { measures: ["sales.n"], filters: [{ member: "sales.city", operator: "notSet" }] }, [["1"]], true],
  ["不为空", { measures: ["sales.n"], filters: [{ member: "sales.city", operator: "set" }] }, [["5"]], true],
  [
    "按度量倒序取前 2",
    { dimensions: ["sales.region"], measures: ["sales.total"], order: [["sales.total", "desc"]], limit: 2 },
    [["east", BIG_EAST], ["west", "100.000001"]],
    true,
  ],
  [
    "两个排序键取前 3",
    { dimensions: ["sales.region"], measures: ["sales.n"], order: [["sales.n", "desc"], ["sales.region", "asc"]], limit: 3 },
    [["east", "2"], ["west", "2"], ["north", "1"]],
    true,
  ],
  [
    "去重计数",
    { dimensions: ["sales.region"], measures: ["sales.customers"], order: [["sales.region", "asc"]] },
    [["east", "2"], ["north", "1"], ["south", "1"], ["west", "2"]],
    true,
  ],
  [
    "滚动累计（按天）",
    {
      measures: ["sales.running"],
      timeDimensions: [{ dimension: T, granularity: "day", dateRange: ["2026-12-01", "2026-12-03"] }],
      order: [[T, "asc"]],
      timezone: "Asia/Shanghai",
    },
    [[D1, "1234567890144.206789"], ["2026-12-02T00:00:00", "1234567890144.206789"], ["2026-12-03T00:00:00", "1234567890144.20679"]],
    true,
    TOKEN_USER,
    "Cube 把滚动窗口写成非等值的 LEFT JOIN，ClickHouse 各版本都不支持（Cannot determine join keys）",
  ],
  [
    "同比（time_shift）",
    {
      measures: ["sales.total", "sales.last_year"],
      timeDimensions: [{ dimension: T, granularity: "month", dateRange: ["2026-12-01", "2026-12-31"] }],
      timezone: "Asia/Shanghai",
    },
    [[D1, "1234567890233.95679", "7.25"]],
    true,
  ],
  [
    "两张表关联",
    { dimensions: ["sales.manager"], measures: ["sales.total"] },
    [["Alice", BIG_EAST], ["Bob", "100.000001"], ["Carol", "7.25"], [null, "3"]],
    false,
  ],
  [
    "行权限（只看 east）",
    { dimensions: ["sales.region"], measures: ["sales.n", "sales.total"] },
    [["east", "2", BIG_EAST]],
    true,
    "east",
  ],
  [
    "Date 列按天",
    {
      measures: ["sales.n"],
      timeDimensions: [{ dimension: "sales.order_date", granularity: "day", dateRange: ["2026-12-01", "2026-12-31"] }],
      order: [["sales.order_date", "asc"]],
    },
    [[D1, "1"], ["2026-12-02T00:00:00", "1"], ["2026-12-10T00:00:00", "1"]],
    true,
  ],

  [
    "分布式表按天（上海）",
    { measures: ["far.total"], timeDimensions: [{ dimension: "far.created_at", granularity: "day", dateRange: ["2026-12-01", "2026-12-01"] }], timezone: "Asia/Shanghai" },
    [[D1, "15"]],
    true,
  ],
  [
    "分布式表按月（上海）",
    { measures: ["far.total"], timeDimensions: [{ dimension: "far.created_at", granularity: "month" }], order: [["far.created_at", "asc"]], timezone: "Asia/Shanghai" },
    [["2026-01-01T00:00:00", "7"], ["2026-10-01T00:00:00", "1"], [D1, "15"]],
    true,
  ],
  [
    "分布式表 Date 按月，筛掉 2149 那行",
    { measures: ["far.total"], timeDimensions: [{ dimension: "far.d", granularity: "month", dateRange: ["2026-11-01", "2026-12-31"] }], order: [["far.d", "asc"]] },
    [["2026-11-01T00:00:00", "10"], [D1, "5"]],
    true,
  ],
  [
    "本地表 Date 按月，筛掉 2149 那行",
    { measures: ["late.total"], timeDimensions: [{ dimension: "late.d", granularity: "month", dateRange: ["2026-12-01", "2026-12-31"] }] },
    [[D1, "1"]],
    true,
  ],
  [
    "文字列按月",
    { measures: ["txt.total"], timeDimensions: [{ dimension: "txt.ts", granularity: "month" }], order: [["txt.ts", "asc"]] },
    [["2025-12-01T00:00:00", "7.25"], ["2026-10-01T00:00:00", "3"], ["2026-11-01T00:00:00", "1234567890123.456789"], [D1, "110.500001"]],
    true,
  ],
  [
    "可空时间列按月（有空值）",
    { measures: ["nul.total"], timeDimensions: [{ dimension: "nul.t", granularity: "month" }] },
    [["2025-12-01T00:00:00", "7.25"], ["2026-10-01T00:00:00", "3"], ["2026-11-01T00:00:00", "1234567890123.456789"], [D1, "10.500001"], [null, "100"]],
    false,
  ],
  [
    "可空时间列按月 + 日期范围",
    { measures: ["nul.total"], timeDimensions: [{ dimension: "nul.t", granularity: "month", dateRange: ["2026-12-01", "2026-12-31"] }] },
    [[D1, "10.500001"]],
    true,
  ],
  [
    "内层同名别名、按日期范围筛",
    { measures: ["dup.n"], timeDimensions: [{ dimension: "dup.created_at", dateRange: ["2026-12-01", "2026-12-01"] }], timezone: "Asia/Shanghai" },
    [["2"]],
    true,
  ],
  [
    "两张事实表共用日期维度、按日期范围筛",
    { measures: ["fa.total", "fb.total"], timeDimensions: [{ dimension: "days.d", dateRange: ["2026-12-01", "2026-12-02"] }] },
    [["10.500001", "5"]],
    true,
  ],


  ...["d", "dt"].flatMap((column) => {
    const both = [["1970-01-01T00:00:00", "1"], [D1, "1"]];
    const by = (cube, granularity, timezone) => {
      const dimension = `${cube}.${column}`;
      return { measures: [`${cube}.n`], timeDimensions: [{ dimension, granularity }], order: [[dimension, "asc"]], timezone };
    };
    const wraps = (version) => (version >= 21.3 ? "新版本上 Cube 原写法：东边时区里 1970-01-01 按天绕到 2106-02-07、按月成了 1970-01-02，不报错" : undefined);
    return [
      [`1970-01-01 的 ${column} 按天（UTC）`, by("z70", "day", "UTC"), both, true],
      ...["day", "month"].map((granularity) => [
        `1970-01-01 的 ${column} 按${granularity === "day" ? "天" : "月"}（上海）`,
        by("z70", granularity, "Asia/Shanghai"),
        (version) => (version < 21.3 ? { error: "1970-01-01" } : both),
        true,
        TOKEN_USER,
        wraps,
      ]),
      [`默认日期换成空值后 ${column} 按天（上海）`, by("zn", "day", "Asia/Shanghai"), [[null, "1"], [D1, "1"]], false],
    ];
  }),

  ["Date 等于某一天", { measures: ["sales.n"], filters: [{ member: "sales.order_date", operator: "equals", values: ["2026-12-01"] }] }, [["1"]], true],
  ["Date 多选几天", { measures: ["sales.n"], filters: [{ member: "sales.order_date", operator: "equals", values: ["2026-12-01", "2026-12-10"] }] }, [["2"]], true],
  ["Date 不等于某一天", { measures: ["sales.n"], filters: [{ member: "sales.order_date", operator: "notEquals", values: ["2026-12-01"] }] }, [["5"]], true],
  ["Date 不等于几天", { measures: ["sales.n"], filters: [{ member: "sales.order_date", operator: "notEquals", values: ["2026-12-01", "2026-12-10"] }] }, [["4"]], true],
  ["Date 等于某一天（上海）", { measures: ["sales.n"], timezone: "Asia/Shanghai", filters: [{ member: "sales.order_date", operator: "equals", values: ["2026-12-01"] }] }, [["1"]], true],
  ["Date 等于带钟点的时刻", { measures: ["sales.n"], filters: [{ member: "sales.order_date", operator: "equals", values: ["2026-12-01 03:00:00"] }] }, [["0"]], true],
  ["可空 Date 不等于某一天", { measures: ["nd.n"], filters: [{ member: "nd.d", operator: "notEquals", values: ["2026-12-01"] }] }, [["5"]], true],

  ...[
    ["DateTime", "sales.created_at"],
    ["Date", "sales.order_date"],
    ["DateTime64(3)", "d64.t"],
    ["DateTime64(9)", "d9.t"],
  ].flatMap(([type, dimension]) => {
    const measures = [`${dimension.split(".")[0]}.n`];
    return [
      [`${type} 列筛 1900-01-01 到 2200-12-31`, { measures, timeDimensions: [{ dimension, dateRange: ["1900-01-01", "2200-12-31"] }] }, [["6"]], true],
      [
        `${type} 列筛 1900-01-01 到 9999-12-31`,
        { measures, timeDimensions: [{ dimension, dateRange: ["1900-01-01", "9999-12-31"] }] },
        [["6"]],
        true,
        TOKEN_USER,
        (version) => (version >= 21.3 && type === "DateTime64(9)" ? "新版本上 Cube 原写法：DateTime64(9) 和 9999-12-31 比，库报溢出（不出错数）" : undefined),
      ],
      [`${type} 列筛 2200-01-01 以后`, { measures, filters: [{ member: dimension, operator: "afterDate", values: ["2200-01-01"] }] }, [["0"]], true],
      [`${type} 列筛 1900-01-01 以前`, { measures, filters: [{ member: dimension, operator: "beforeDate", values: ["1900-01-01"] }] }, [["0"]], true],
    ];
  }),



  ...[
    ["DateTime64(3)", "d64.t"],
    ["DateTime64(6)", "d6.t"],
    ["DateTime64(9)", "d9.t"],
  ].flatMap(([type, dimension]) => {
    const measures = [`${dimension.split(".")[0]}.n`];
    const timezone = "Asia/Shanghai";
    const unreadable = (rows) => (version) => (version >= 21.3 ? { error: "Cannot read DateTime" } : rows);
    const overflow = (rows) => (version) => (version >= 21.3 && type === "DateTime64(9)" ? { error: "overflow" } : rows);
    const filter = (operator, value) => ({ measures, timezone, filters: [{ member: dimension, operator, values: [value] }] });
    return [
      [`${type} 上海筛 0001-01-01 到 9999-12-31`, { measures, timezone, timeDimensions: [{ dimension, dateRange: ["0001-01-01", "9999-12-31"] }] }, unreadable([["6"]]), true],
      [`${type} 上海等于 9999-12-31 23:59:59`, filter("equals", "9999-12-31 23:59:59"), overflow([["0"]]), true],
      [`${type} 上海等于 0001-01-01`, filter("equals", "0001-01-01"), [["0"]], true],
      [`${type} 上海不晚于 9999-12-31 23:59:59`, filter("beforeOrOnDate", "9999-12-31 23:59:59"), overflow([["6"]]), true],
      [`${type} 上海不早于 0001-01-01`, filter("afterOrOnDate", "0001-01-01"), unreadable([["6"]]), true],
    ];
  }),

  ...[
    ["DateTime64(3)", "z3", "t3", "Milli", 1000n],
    ["DateTime64(6)", "z6", "t6", "Micro", 1000000n],
  ].flatMap(([type, cube, column, unit, scale]) => {
    const dimension = `${cube}.t`;
    const measures = [`${cube}.n`];
    const timezone = "Asia/Shanghai";
    const at = (seconds, extra = 0n) => `fromUnixTimestamp64${unit}(toInt64(${BigInt(seconds) * scale + extra}), 'UTC')`;
    const end = at(253402271999);
    const count = (where) => ({ native: `SELECT toString(count()) FROM default.zip WHERE ${where}` });
    const filter = (operator) => ({ measures, timezone, filters: [{ member: dimension, operator, values: ["9999-12-31 23:59:59"] }] });
    return [
      [`${type} 有上海 9999-12-31 23:59:59 的行：等于`, filter("equals"), count(`${column} = ${end}`), true],
      [`${type} 有上海 9999-12-31 23:59:59 的行：不等于`, filter("notEquals"), count(`${column} != ${end}`), true],
      [`${type} 有上海 9999-12-31 23:59:59 的行：早于`, filter("beforeDate"), count(`${column} < ${end}`), true],
      [`${type} 有上海 9999-12-31 23:59:59 的行：不早于`, filter("afterOrOnDate"), count(`${column} >= ${end}`), true],
      [`${type} 有上海 9999-12-31 23:59:59 的行：晚于`, filter("afterDate"), count(`${column} > ${end}`), true],
      [`${type} 有上海 9999-12-31 23:59:59 的行：不晚于`, filter("beforeOrOnDate"), count(`${column} <= ${end}`), true],
      [
        `${type} 有上海 9999-12-31 23:59:59 的行：同一天的日期范围`,
        { measures, timezone, timeDimensions: [{ dimension, dateRange: ["9999-12-31", "9999-12-31"] }] },
        count(`${column} >= ${at(253402185600)} AND ${column} < ${at(253402272000)}`),
        true,
      ],
    ];
  }),

  [
    "Date 列筛 2120-01-01 以后",
    { measures: ["sales.n"], filters: [{ member: "sales.order_date", operator: "afterDate", values: ["2120-01-01"] }] },
    (version) => (version < 21.3 ? { error: "超出这个版本能比较的范围" } : [["0"]]),
    true,
  ],
  [
    "2200-01-01 的 DateTime64 按月（UTC）",
    { measures: ["x22.n"], timeDimensions: [{ dimension: "x22.t", granularity: "month" }] },
    (version) => (version < 21.3 ? { error: "2106-02-06" } : [["2200-01-01T00:00:00", "1"]]),
    true,
    TOKEN_USER,
    (version) => (version >= 21.3 ? "新版本上 Cube 原写法：2149-06-06 以后的 DateTime64 按月分组被截住（26.5）或绕回（22.3），和 Date 那条同类" : undefined),
  ],
  [
    "平均值（Decimal）",
    { measures: ["far.mean"], filters: [{ member: "far.created_at", operator: "afterDate", values: ["2026-10-01"] }] },
    [["5.333333333333333"]],
    true,
    TOKEN_USER,
    (version) => (version < 21.3 ? "20.8 的 avg(Decimal) 还是 Decimal、小数位截断（空集出 0）；Tesseract 直接写 avg(…)、不走方言模板，没修" : undefined),
  ],
  [
    "平均值（Decimal，空集）",
    { measures: ["far.mean"], filters: [{ member: "far.created_at", operator: "afterDate", values: ["2030-01-01"] }] },
    [[null]],
    true,
    TOKEN_USER,
    (version) => (version < 21.3 ? "20.8 的 avg(Decimal) 还是 Decimal、小数位截断（空集出 0）；Tesseract 直接写 avg(…)、不走方言模板，没修" : undefined),
  ],

  ...[
    ["usr", "created_at"],
    ["usr64", "t"],
  ].flatMap(([cube, time]) => [
    [`数据集 SQL 里写了时间条件（${cube}）`, { measures: [`${cube}.n`] }, [["5"]], true],
    [`数据集 SQL 里写了时间条件（${cube}），按 id 筛`, { measures: [`${cube}.n`], filters: [{ member: `${cube}.id`, operator: "equals", values: ["2"] }] }, [["1"]], true],
    [
      `数据集 SQL 里写了时间条件（${cube}），按日期范围筛`,
      { measures: [`${cube}.n`], timeDimensions: [{ dimension: `${cube}.${time}`, dateRange: ["2026-12-01", "2026-12-02"] }] },
      [["2"]],
      true,
    ],
    [
      `数据集 SQL 里写了时间条件（${cube}），按月`,
      { measures: [`${cube}.total`], timeDimensions: [{ dimension: `${cube}.${time}`, granularity: "month" }], order: [[`${cube}.${time}`, "asc"]] },
      [["2026-10-01T00:00:00", "3"], ["2026-11-01T00:00:00", "1234567890123.456789"], [D1, "110.500001"]],
      true,
    ],
  ]),

  ["FILTER_PARAMS 等于", { measures: ["fp.n"], filters: [{ member: "fp.created_at", operator: "equals", values: ["2026-12-01 03:00:00"] }] }, [["1"]], true],
  ["FILTER_PARAMS 等于（只写日期）", { measures: ["fp.n"], filters: [{ member: "fp.created_at", operator: "equals", values: ["2026-12-01"] }] }, [["0"]], true],
  ["FILTER_PARAMS 等于（Date 列，只写日期）", { measures: ["fd.n"], filters: [{ member: "fd.order_date", operator: "equals", values: ["2026-12-01"] }] }, [["1"]], true],
  ["FILTER_PARAMS 日期范围", { measures: ["fp.n"], timeDimensions: [{ dimension: "fp.created_at", dateRange: ["2026-12-01", "2026-12-02"] }] }, [["2"]], true],
  ["FILTER_PARAMS 等于（表别名.列）", { measures: ["fq.n"], filters: [{ member: "fq.created_at", operator: "equals", values: ["2026-12-01 03:00:00"] }] }, [["1"]], true],
  ["FILTER_PARAMS 日期范围（表别名.列）", { measures: ["fq.n"], timeDimensions: [{ dimension: "fq.created_at", dateRange: ["2026-12-01", "2026-12-02"] }] }, [["2"]], true],


  ...[
    ["week", "2149-06-02", "2026-12-07"],
    ["month", "2149-06-01", "2026-12-01"],
    ["quarter", "2149-04-01", "2026-10-01"],
    ["year", "2149-01-01", "2026-01-01"],
    ["month", "2149-06-01", "2026-12-01", "Asia/Shanghai"],
  ].map(([granularity, late, early, timezone]) => [
    `2149-06-06 按${granularity}${timezone ? "（上海）" : ""}`,
    { measures: ["late.total"], timeDimensions: [{ dimension: "late.d", granularity }], order: [["late.d", "asc"]], timezone },
    (version) => (version < 21.3 ? { error: "2106-02-06" } : [[`${early}T00:00:00`, "1"], [`${late}T00:00:00`, "5"]]),
    true,
    TOKEN_USER,
    (version) => (version >= 21.3 && version < 25 ? "ClickHouse 25 以前把 2106 年以后的 Date 转 DateTime64 时绕回，Cube 原写法也错" : undefined),
  ]),
  [
    "别名撞列名",
    { dimensions: ["sh.region"], measures: ["sh.amt"], order: [["sh.region", "asc"]] },
    [["east", BIG_EAST], ["north", "7.25"], ["south", "3"], ["west", "100.000001"]],
    true,
  ],
];

const SQL_CASES = [

  ["SQL：下推的比较", "SELECT MEASURE(n) AS n FROM sales WHERE created_at >= TIMESTAMP '2026-12-01 00:00:00' AND LOWER(region) = 'east'", ["n"], [["1"]]],
  ["SQL：下推的 BETWEEN", "SELECT COUNT(*) AS n FROM sales WHERE created_at BETWEEN '2026-12-01T00:00:00' AND '2026-12-02T23:59:59' AND LENGTH(city) > 0", ["n"], [["2"]]],


  [
    "SQL：NOW() - INTERVAL（DateTime64）",
    "SELECT MEASURE(n) AS n FROM s64 WHERE t >= NOW() - INTERVAL '30 days'",
    ["n"],
    [[String(["2026-11-30T17:00:00Z", "2026-12-01T03:00:00Z", "2026-12-02T20:00:00Z", "2026-12-10T00:00:00Z", "2026-10-15T12:00:00Z"].filter((t) => Date.parse(t) >= Date.now() - 30 * 86400000).length)]],
  ],
  [
    "SQL：下推的时间文字 + INTERVAL（DateTime64）",
    "SELECT MEASURE(n) AS n FROM s64 WHERE t >= TIMESTAMP '2026-12-01 00:00:00' + INTERVAL '1 day' AND LOWER(region) = 'west'",
    ["n"],
    [["2"]],
  ],

  ["SQL：Date 列 IN 几天", "SELECT MEASURE(n) AS n FROM sales WHERE order_date IN ('2026-12-01', '2026-12-02')", ["n"], [["2"]]],
  ["SQL：Date 列等于某一天", "SELECT MEASURE(n) AS n FROM sales WHERE order_date = '2026-12-01'", ["n"], [["1"]]],
  ["SQL：Date 列不等于某一天", "SELECT MEASURE(n) AS n FROM sales WHERE order_date <> '2026-12-01'", ["n"], [["5"]]],
  ["SQL：下推的 IN", "SELECT MEASURE(n) AS n FROM sales WHERE created_at IN (TIMESTAMP '2026-12-01 03:00:00', TIMESTAMP '2026-12-10 00:00:00') AND UPPER(region) <> 'X'", ["n"], [["2"]]],
  [
    "SQL：子查询外再筛时间",
    "SELECT COUNT(*) AS n FROM (SELECT created_at, region FROM sales WHERE created_at < '2026-12-03T00:00:00' GROUP BY 1, 2) t WHERE t.created_at >= '2026-12-01T00:00:00'",
    ["n"],
    [["2"]],
  ],
  [
    "SQL：BETWEEN",
    "SELECT MEASURE(n) AS n FROM sales WHERE created_at BETWEEN '2026-12-01T00:00:00' AND '2026-12-02T23:59:59'",
    ["n"],
    [["2"]],
  ],
  ["SQL：IN", "SELECT MEASURE(n) AS n FROM sales WHERE created_at IN ('2026-12-01T03:00:00', '2026-12-10T00:00:00')", ["n"], [["2"]]],
  ["SQL：只查度量", "SELECT MEASURE(total) AS total, MEASURE(n) AS n FROM sales", ["total", "n"], [["1234567890244.20679", "6"]]],
  [
    "SQL：维度 + 排序 + 限制",
    "SELECT region, MEASURE(total) AS total FROM sales GROUP BY 1 ORDER BY 2 DESC LIMIT 2",
    ["region", "total"],
    [["east", BIG_EAST], ["west", "100.000001"]],
  ],
  [
    "SQL：按月",
    "SELECT DATE_TRUNC('month', created_at) AS m, MEASURE(total) AS total FROM sales GROUP BY 1 ORDER BY 1",
    ["m", "total"],
    [["2025-12-01T00:00:00", "7.25"], ["2026-10-01T00:00:00", "3"], ["2026-11-01T00:00:00", "1234567890123.456789"], [D1, "110.500001"]],
  ],
  [
    "SQL：筛选",
    "SELECT MEASURE(n) AS n FROM sales WHERE region <> 'east' AND city IS NOT NULL",
    ["n"],
    [["3"]],
  ],
  [
    "SQL：时间筛选",
    "SELECT MEASURE(n) AS n FROM sales WHERE created_at >= '2026-12-01T00:00:00' AND created_at < '2026-12-03T00:00:00'",
    ["n"],
    [["2"]],
  ],
];




const DATE_SQL = [
  ["等于", "order_date = '2026-12-01'"],
  ["不等于", "order_date <> '2026-12-01'"],
  ["BETWEEN", "order_date BETWEEN '2026-12-01' AND '2026-12-02'"],
  [">=", "order_date >= '2026-12-01'"],
  [">", "order_date > '2026-12-01'"],
  ["<=", "order_date <= '2026-12-01'"],
  ["<", "order_date < '2026-12-01'"],
  ["IN", "order_date IN ('2026-12-01', '2026-12-02')"],

  ["BETWEEN 写到秒", "order_date BETWEEN '2026-12-01 00:00:00' AND '2026-12-02 00:00:00'", "order_date BETWEEN toDate('2026-12-01') AND toDate('2026-12-02')"],
  ["IN 写到秒", "order_date IN ('2026-12-01 00:00:00', '2026-12-02 00:00:00')", "order_date IN (toDate('2026-12-01'), toDate('2026-12-02'))"],
  ["= 写到秒", "order_date = '2026-12-01 00:00:00'", "order_date = toDate('2026-12-01')"],
  [">= < 写到秒", "order_date >= '2026-12-01 00:00:00' AND order_date < '2026-12-03 00:00:00'", "order_date >= toDate('2026-12-01') AND order_date < toDate('2026-12-03')"],
  ["<> 写到秒", "order_date <> '2026-12-01 00:00:00'", "order_date <> toDate('2026-12-01')"],
  ["NOT IN 写到秒", "order_date NOT IN ('2026-12-01 00:00:00')", "order_date NOT IN (toDate('2026-12-01'))"],
  [">= TIMESTAMP", "order_date >= TIMESTAMP '2026-12-01 00:00:00'", "order_date >= toDate('2026-12-01')"],
  ["< TIMESTAMP", "order_date < TIMESTAMP '2026-12-02 00:00:00'", "order_date < toDate('2026-12-02')"],
];
const DATE_GROUPS = [
  ["日", "day", "toString(order_date)"],
  ["月", "month", "toString(toStartOfMonth(order_date))"],
  ["年", "year", "toString(toStartOfYear(order_date))"],
];

const DATE_COLUMNS = [
  ["Date 列", "sales", "default.orders", "order_date"],
  ["LowCardinality(Date) 列", "lsales", "default.lcd", "d"],
];
function dateCases() {
  const cases = [];
  for (const [label, view, table, column] of DATE_COLUMNS) {
    const raw = (text) => text.replaceAll("order_date", column);
    for (const [name, where, native = where] of DATE_SQL) {
      cases.push([`${label} ${name}`, `SELECT MEASURE(n) AS n FROM ${view} WHERE ${where}`, ["n"], `SELECT toString(count()) FROM ${table} WHERE ${raw(native)}`]);
      cases.push([
        `${label} ${name}（下推）`,
        `SELECT COUNT(*) AS n FROM ${view} WHERE ${where} AND LENGTH(city) > 0`,
        ["n"],
        `SELECT toString(count()) FROM ${table} WHERE ${raw(native)} AND length(city) > 0`,
      ]);
    }
    for (const [name, unit, native] of DATE_GROUPS) {
      cases.push([
        `${label}按${name}分组`,
        `SELECT DATE_TRUNC('${unit}', order_date) AS m, MEASURE(n) AS n FROM ${view} GROUP BY 1 ORDER BY 1`,
        ["m", "n"],
        `SELECT concat(${raw(native)}, 'T00:00:00') AS k, toString(count()) FROM ${table} GROUP BY k ORDER BY k`,
      ]);
      cases.push([
        `${label}按${name}分组（下推）`,
        `SELECT DATE_TRUNC('${unit}', order_date) AS m, COUNT(*) AS n FROM ${view} WHERE LENGTH(city) > 0 GROUP BY 1 ORDER BY 1`,
        ["m", "n"],
        `SELECT concat(${raw(native)}, 'T00:00:00') AS k, toString(count()) FROM ${table} WHERE length(city) > 0 GROUP BY k ORDER BY k`,
      ]);
    }
  }
  return cases;
}





const PLAIN = [
  ["Date", "sales.order_date", "concat(toString(order_date), 'T00:00:00')", "default.orders"],
  ["LowCardinality(Date)", "lsales.order_date", "concat(toString(d), 'T00:00:00')", "default.lcd"],
  ["Nullable(Date)", "v_nd.d", "concat(toString(if(id = 4, NULL, order_date)), 'T00:00:00')", "default.orders"],
  ["Date32", "v_d32.d", "concat(toString(order_date), 'T00:00:00')", "default.orders", 21.9],
  ["DateTime", "sales.created_at", "replaceOne(toString(toTimeZone(created_at, tz)), ' ', 'T')", "default.orders"],
  ["DateTime64(3)", "v_d64.t", "replaceOne(substring(toString(toTimeZone(toDateTime64(created_at, 3, 'UTC'), tz)), 1, 19), ' ', 'T')", "default.orders"],
];
const PLAIN_ZONES = ["UTC", "Asia/Shanghai", "America/New_York"];


const DATE_LOAD = [
  ["日期范围", { timeDimensions: [{ dimension: "sales.order_date", dateRange: ["2026-12-01", "2026-12-02"] }] }, null,
    "SELECT toString(count()) FROM default.orders WHERE order_date BETWEEN toDate('2026-12-01') AND toDate('2026-12-02')"],
  ["按日", { timeDimensions: [{ dimension: "sales.order_date", granularity: "day" }] }, "day", "toString(order_date)"],
  ["按月", { timeDimensions: [{ dimension: "sales.order_date", granularity: "month" }] }, "month", "toString(toStartOfMonth(order_date))"],
];
function dateLoadCases() {
  const cases = [];
  for (const [label, view, table, column] of DATE_COLUMNS) {
    const raw = (text) => text.replaceAll("order_date", column).replaceAll("default.orders", table);
    for (const timezone of PLAIN_ZONES) {
      for (const [name, query, granularity, native] of DATE_LOAD) {
        const keys = granularity ? [`${view}.order_date.${granularity}`, `${view}.n`] : [`${view}.n`];
        const sql = granularity
          ? `SELECT concat(${raw(native)}, 'T00:00:00') AS k, toString(count()) FROM ${table} GROUP BY k ORDER BY k`
          : raw(native);
        const order = granularity ? { [`${view}.order_date`]: "asc" } : undefined;
        const q = JSON.parse(JSON.stringify(query).replaceAll("sales.", `${view}.`));
        cases.push([`${label}${name}（查询时区 ${timezone}）`, { measures: [`${view}.n`], ...q, timezone, order }, keys, sql]);
      }
    }
  }
  return cases;
}

async function native(sql) {
  const text = await fetch(`http://${CLICKHOUSE}:8123/?query=${encodeURIComponent(sql)}`).then((r) => r.text());
  return text.split("\n").filter(Boolean).map((line) => line.split("\t"));
}

async function load(cube, query, actor, whole) {
  for (let tries = 0; tries < 30; tries += 1) {
    const response = await fetch(`http://${cube}:4000/cubejs-api/v1/load`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: jwt(context(actor)) },
      body: JSON.stringify({ query }),
    });
    const body = await response.json();
    if (body.error === "Continue wait") continue;
    if (body.error) throw new Error(String(body.error).split("\n")[0]);
    return whole ? body : body.data;
  }
  throw new Error("一直 Continue wait");
}

async function run(cube) {
  for (let i = 0; i < 120; i += 1) {
    const ok = await fetch(`http://${cube}:4000/readyz`).then((r) => r.ok, () => false);
    if (ok) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const report = (name, path, expected, got, error, known) => {
    const pass = !error && JSON.stringify(got) === JSON.stringify(expected);
    const extra = pass ? {} : { expected, got, known };
    console.log(JSON.stringify({ name, path, pass, error, ...extra }));
  };
  const version = await fetch(`http://${CLICKHOUSE}:8123/?query=SELECT%20version()`).then((r) => r.text());
  const number = Number(version.split(".").slice(0, 2).join("."));
  const zone = (await native("SELECT timezone()"))[0][0];
  const only = process.env.ONLY === "date";
  for (let [name, query, wanted, ordered, actor = TOKEN_USER, known] of only ? [] : CASES) {
    let expected = typeof wanted === "function" ? wanted(number) : wanted;

    if (expected.native) expected = await native(expected.native);
    known = typeof known === "function" ? known(number) : known;
    if (expected.error) {

      const error = await load(cube, query, actor).then(() => "没有报错", (e) => e.message);
      report(name, "load", expected.error, error.includes(expected.error) ? expected.error : error, undefined, known);
      continue;
    }
    const keys = [...(query.timeDimensions || []).filter((t) => t.granularity).map((t) => `${t.dimension}.${t.granularity}`), ...(query.dimensions || []), ...(query.measures || [])];
    try {
      let got = rowsOf(await load(cube, query, actor), keys);
      let want = expected;
      if (!ordered) [got, want] = [got, want].map((rows) => [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
      report(name, "load", want, got, undefined, known);
    } catch (error) {
      report(name, "load", expected, null, error.message, known);
    }
  }
  const { Client } = require("pg");
  const client = new Client({
    host: cube,
    port: 15432,
    user: MODEL,
    password: TOKEN_USER,
    database: "db",
    types: { getTypeParser: () => (value) => value },
  });
  try {
    await client.connect();
  } catch (error) {
    for (const [name, , , expected] of SQL_CASES) report(name, "sql", expected, null, `连不上 SQL API：${error.message}`);
    return;
  }
  for (const [name, sql, keys, expected] of only ? [] : SQL_CASES) {
    try {

      const float = (rows) => rows.map((row) => row.map((v) => (v !== null && /^-?\d+\.\d+$/.test(v) ? norm(Number(v).toPrecision(15)) : v)));
      report(name, "sql", float(expected), float(rowsOf((await client.query(sql)).rows, keys)));
    } catch (error) {
      report(name, "sql", expected, null, error.message.split("\n")[0]);
    }
  }
  for (const [name, sql, keys, query] of dateCases()) {
    const path = `sql（服务器 ${zone}）`;
    const expected = await native(query);
    try {
      report(name, path, expected, rowsOf((await client.query(sql)).rows, keys));
    } catch (error) {
      report(name, path, expected, null, error.message.split("\n")[0]);
    }
  }
  for (const [name, query, keys, sql] of dateLoadCases()) {
    const path = `load（服务器 ${zone}）`;
    const expected = await native(sql);
    try {
      report(name, path, expected, rowsOf(await load(cube, query, TOKEN_USER), keys));
    } catch (error) {
      report(name, path, expected, null, error.message);
    }
  }
  for (const [name, member, expr, table, since] of PLAIN) {
    if (since && number < since) continue;
    for (const timezone of PLAIN_ZONES) {
      const label = `普通 ${name}（查询时区 ${timezone}）`;
      const path = `load 经网关（服务器 ${zone}）`;
      const view = member.split(".")[0];
      const sql = `SELECT ${expr.replaceAll("tz", `'${timezone}'`)} AS k, toString(count()) FROM ${table} GROUP BY k`;
      const sort = (rows) => rows.map((row) => row.map((v) => (v === "\\N" ? null : v))).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      const expected = sort(await native(sql));
      try {
        const body = await load(cube, { dimensions: [member], measures: [`${view}.n`], timezone }, TOKEN_USER, true);

        if (body.dbType !== "clickhouse" || body.external) throw new Error(`dbType=${body.dbType} external=${body.external}：网关会撤一次时区`);
        const rows = rowsOf(body.data, [member, `${view}.n`]);
        report(label, path, expected, sort(rows));

        const values = body.data.map((row) => row[member]).filter((v) => v !== null);
        const counts = [];
        for (const value of values) {
          const [hit] = await load(cube, { measures: [`${view}.n`], filters: [{ member, operator: "equals", values: [value] }], timezone }, TOKEN_USER);
          counts.push([value, norm(hit?.[`${view}.n`] ?? "0")]);
        }
        const [all] = await load(cube, { measures: [`${view}.n`], filters: [{ member, operator: "equals", values }], timezone }, TOKEN_USER);
        counts.push(["多选全部", norm(all?.[`${view}.n`] ?? "0")]);
        const want = [...rows.filter(([v]) => v !== null).map(([, n], i) => [values[i], n]), ["多选全部", String(rows.filter(([v]) => v !== null).reduce((a, [, n]) => a + Number(n), 0))]];
        report(`${label} 取到的值放进等于`, path, want, counts);
      } catch (error) {
        report(label, path, expected, null, error.message);
      }
    }
  }
  await client.end();
}

if (process.argv[2] === "serve") serve();
else run(process.argv[3]).then(() => process.exit(0), (e) => (console.error(e), process.exit(1)));
