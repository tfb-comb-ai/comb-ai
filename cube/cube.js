

const { createHash, createHmac } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");


function refusedLogin(securityContext) {
  if (securityContext && typeof securityContext.loginRefused === "string")
    throw new Error(securityContext.loginRefused);
}

function modelKey({ securityContext }) {
  refusedLogin(securityContext);
  if (
    securityContext.kind !== "cube-query" ||
    !/^[a-f0-9]{64}$/.test(securityContext.model || "")
  ) {
    throw new Error("Missing trusted model context");
  }
  return securityContext.model;
}

function policyGroups({ securityContext }) {
  const groups = securityContext.groups;
  if (
    !Array.isArray(groups) ||
    groups.length === 0 ||
    groups.length > 256 ||
    groups.some((group) =>
      typeof group !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(group),
    )
  ) {
    return [];
  }
  return groups;
}

function snapshotFilters({ securityContext }) {
  const snapshots = securityContext.snapshots;
  if (securityContext.snapshotRequired !== true) {
    return [];
  }
  if (
    !snapshots ||
    typeof snapshots !== "object" ||
    Array.isArray(snapshots) ||
    Object.keys(snapshots).length === 0 ||
    Object.keys(snapshots).length > 128
  ) {
    throw new Error("Missing trusted snapshot context");
  }
  return Object.entries(snapshots).map(([cube, snapshot]) => {
    if (
      !/^[A-Za-z_][A-Za-z0-9_]*$/.test(cube) ||
      !/^[a-f0-9]{64}$/.test(snapshot)
    ) {
      throw new Error("Invalid trusted snapshot context");
    }
    return {
      member: `${cube}.__shuzi_snapshot_id`,
      operator: "equals",
      values: [snapshot],
    };
  });
}






const MODEL_CACHE = new Map();
const REFERENCE = /\{([A-Za-z_][A-Za-z0-9_]*)[.}]/g;





const isPreAggregations = (key) => key.replace(/_/g, "").toLowerCase() === "preaggregations";

function withoutPreAggregations(model) {
  return {
    ...model,
    cubes: (model.cubes || []).map((cube) =>
      Object.fromEntries(Object.entries(cube).filter(([key]) => !isPreAggregations(key))),
    ),
  };
}

async function fetchModel(id) {
  return withoutPreAggregations(await backend.get(`/internal/cube/model/${id}`));
}

async function publishedModel(context) {
  const id = modelKey(context);
  if (!MODEL_CACHE.has(id)) {
    if (MODEL_CACHE.size >= 64)
      MODEL_CACHE.delete(MODEL_CACHE.keys().next().value);
    MODEL_CACHE.set(id, await fetchModel(id));
  }
  return MODEL_CACHE.get(id);
}

function queriedMembers(query) {
  const members = [
    ...(query.measures || []),
    ...(query.dimensions || []),
    ...(query.segments || []),
  ];
  for (const item of query.timeDimensions || [])
    members.push(item && item.dimension);
  const walk = (filters) => {
    for (const filter of filters || []) {
      if (filter && (filter.and || filter.or)) walk(filter.and || filter.or);
      else members.push(filter && (filter.member || filter.dimension));
    }
  };
  walk(query.filters);
  if (Array.isArray(query.order)) {
    for (const item of query.order)
      members.push(Array.isArray(item) ? item[0] : item && item.id);
  } else if (query.order && typeof query.order === "object") {
    members.push(...Object.keys(query.order));
  }
  return members;
}


function joinedCubes(model, members) {
  const cubes = new Map((model.cubes || []).map((cube) => [cube.name, cube]));
  const views = new Map((model.views || []).map((view) => [view.name, view]));
  if ([...cubes.values()].some((cube) => (cube.pre_aggregations || []).length))
    return null;
  const owns = (cube, name) =>
    ["dimensions", "measures", "segments"].some((kind) =>
      (cube[kind] || []).some((member) => member.name === name),
    );
  const needed = new Set();
  const add = (name) => {
    if (!cubes.has(name)) return false;
    if (needed.has(name)) return true;
    needed.add(name);

    const { joins, ...own } = cubes.get(name);
    for (const [, ref] of JSON.stringify(own).matchAll(REFERENCE)) {
      if (cubes.has(ref) && !add(ref)) return false;
    }
    return true;
  };
  for (const member of members) {
    if (typeof member !== "string" || !MEMBER_NAME.test(member)) return null;
    const [owner, name] = member.split(".");
    if (cubes.has(owner)) {
      add(owner);
      continue;
    }
    const view = views.get(owner);
    if (!view || view.dimensions || view.measures || view.segments) return null;
    const hits = (view.cubes || []).filter((entry) => {
      const path = String(entry.join_path || "").split(".");
      const last = path[path.length - 1];
      const cube = cubes.get(last);
      if (!cube) return false;




      let local = name;
      if (entry.prefix) {
        const head = `${entry.alias || last}_`;
        if (!name.startsWith(head)) return false;
        local = name.slice(head.length);
      }
      if ((entry.excludes || []).includes(local)) return false;
      if (entry.includes === "*") return owns(cube, local);
      return (entry.includes || []).some(
        (item) =>
          (typeof item === "string"
            ? item
            : item && (item.alias || item.name)) === local,
      );
    });
    if (hits.length !== 1) return null;
    for (const cube of String(hits[0].join_path).split("."))
      if (!add(cube)) return null;
  }
  return needed.size ? needed : null;
}






const contextBound = (cube) =>
  String(cube.sql || "").includes(
    `{SECURITY_CONTEXT.snapshots.${cube.name}.requiredFilter('__shuzi_snapshot_id')}`,
  );

async function pinnedSnapshots(context, query, rowFilters) {
  const all = snapshotFilters(context);
  if (!all.length) return all;
  const model = await publishedModel(context);
  const bound = new Set((model.cubes || []).filter(contextBound).map((cube) => cube.name));
  const filters = all.filter((filter) => !bound.has(filter.member.split(".")[0]));
  if (!filters.length) return filters;
  const members = [
    ...queriedMembers(query),
    ...rowFilters.map((filter) => filter.member),
  ];
  const needed = joinedCubes(model, members);
  return needed
    ? filters.filter((filter) => needed.has(filter.member.split(".")[0]))
    : filters;
}




const NO_ACCESS = "__shuzi_no_access__";
const MEMBER_NAME = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;




const VIEW_AS = /^[A-Za-z0-9_-]{1,36}$/;





async function guardFields(context, query) {
  query = query || {};


  const groups = new Set(policyGroups(context));
  if (![...groups].some((group) => group.startsWith("dag_"))) return;
  const model = await publishedModel(context);
  const views = new Map(
    (model.views || [])
      .filter((view) => Array.isArray(view.access_policy) && view.access_policy.length)
      .map((view) => [view.name, view]),
  );
  if (!views.size) return;


  const used = [
    ...[...(query.measures || []), ...(query.dimensions || [])].map((m) => [m, true]),
    ...queriedMembers({ ...query, measures: [], dimensions: [] }).map((m) => [m, false]),
  ];
  for (const [member, asColumn] of used) {
    if (typeof member !== "string") continue;
    const [owner, name] = member.split(".");
    const view = views.get(owner);
    if (!view || !name) continue;
    const mine = view.access_policy.filter((policy) => groups.has(policy.group));
    if (!mine.length) continue;
    const full = mine.some((policy) => {
      const level = policy.member_level || {};
      const includes = level.includes === undefined ? "*" : level.includes;
      const excludes = Array.isArray(level.excludes) ? level.excludes : [];
      return (
        (includes === "*" || (Array.isArray(includes) && includes.includes(name))) &&
        !excludes.includes(name)
      );
    });
    if (full) continue;
    const masked = mine.some((policy) => {
      const includes = policy.member_masking && policy.member_masking.includes;
      return includes === "*" || (Array.isArray(includes) && includes.includes(name));
    });
    if (masked && asColumn) continue;
    throw new Error(
      masked
        ? `字段 ${owner}.${name} 已脱敏，不能用来筛选或排序`
        : `没有权限使用字段 ${owner}.${name}`,
    );
  }
}




async function onlyPublic(context, query, publicCubes) {
  if (!publicCubes.length) return false;
  const needed = joinedCubes(await publishedModel(context), queriedMembers(query || {}));
  return !!needed && [...needed].every((cube) => publicCubes.includes(cube));
}

async function rowFilter(context, query) {
  const { tenant, actor, actorType, artifact, viewAs } = context.securityContext;
  if (typeof tenant !== "string" || typeof actor !== "string" || !actor) {
    throw new Error("Missing trusted actor context");
  }

  if (typeof artifact !== "string" || !/^[A-Za-z0-9_]{1,64}$/.test(artifact)) {
    throw new Error("Missing trusted artifact context");
  }
  const params = new URLSearchParams({
    tenant,
    actor,
    actor_type: actorType === "client" ? "client" : "user",
    model: modelKey(context),
    artifact,
  });

  if (typeof viewAs === "string" && VIEW_AS.test(viewAs)) params.set("view_as", viewAs);
  const decision = await backend.get(`/internal/cube/row-filter?${params}`);



  if (decision && Array.isArray(decision.groups) && isSql(context)) {
    const now = new Set(decision.groups);
    if (policyGroups(context).some((group) => group.startsWith("dag_") && !now.has(group))) {
      throw new Error("数据范围访问组有变化，请重新连接");
    }
  }
  if (decision && (decision.none === true || decision.all === true)) return [];



  const multi = !!decision && Array.isArray(decision.filters) && decision.filters.length > 0;
  const filters = multi
    ? decision.filters
    : decision
      ? [{ member: decision.member, values: decision.values }]
      : [];
  if (
    !decision ||
    !filters.length ||
    filters.some(
      (filter) =>
        !filter ||
        typeof filter.member !== "string" ||
        !MEMBER_NAME.test(filter.member) ||
        !Array.isArray(filter.values) ||
        filter.values.some((value) => typeof value !== "string"),
    ) ||
    (decision.public_cubes !== undefined &&
      (!Array.isArray(decision.public_cubes) ||
        decision.public_cubes.some(
          (cube) => typeof cube !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(cube),
        )))
  ) {
    throw new Error("Invalid row policy decision");
  }
  if (await onlyPublic(context, query, decision.public_cubes || [])) return [];
  return filters.flatMap((filter) => {
    const { member } = filter;
    if (filter.values.length)
      return [{ member, operator: "equals", values: filter.values }];

    return [
      { member, operator: "equals", values: [NO_ACCESS] },
      { member, operator: "notSet" },
    ];
  });
}





const SQL_AUTH_REFUSALS = new Set(["UNAUTHENTICATED", "FORBIDDEN", "INVALID_QUERY", "LICENSE_REQUIRED", "INVALID_CONFIG"]);

async function repositoryFailure(response) {
  const detail = await response.json().catch(() => null);
  const message = detail && detail.error && detail.error.message;
  const code = detail && detail.error && detail.error.code;
  const error = new Error(
    typeof message === "string" ? message : `Model repository returned ${response.status}`,
  );



  if (typeof message === "string" && SQL_AUTH_REFUSALS.has(code)) {
    error.refusal = `${code}: ${message}`;
  }
  return error;
}

async function repositoryGet(path) {
  const response = await fetch(`${process.env.SHUZI_MODEL_API_URL}${path}`, {
    headers: { "X-Cube-Model-Secret": process.env.CUBEJS_API_SECRET },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw await repositoryFailure(response);
  return response.json();
}

async function repositoryPost(path, body) {
  const response = await fetch(`${process.env.SHUZI_MODEL_API_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Cube-Model-Secret": process.env.CUBEJS_API_SECRET,
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw await repositoryFailure(response);
  return response.status === 204 ? null : response.json();
}

const backend = { get: repositoryGet, post: repositoryPost };



const WAREHOUSE =
  /^wh_(hive|spark|impala|doris|clickhouse|postgresql|mysql|oracle|sqlserver)_[a-f0-9]{16}$/;
const DRIVER_TTL_MS = 60000;
const drivers = new Map();

function warehouseKind(dataSource) {
  const match = WAREHOUSE.exec(dataSource || "");
  return match ? match[1] : null;
}







const JAR_NAME = /^[a-z0-9-]+__[a-f0-9]{64}\.jar$/;
const JAR_DIR = path.join(process.env.SHUZI_RUNTIME_DIR || "/runtime", "jars");
function jdbcJars() {
  let files;
  try {
    files = fs.readdirSync(JAR_DIR);
  } catch {
    return [];
  }
  let listed = null;
  try {
    listed = new Set(fs.readFileSync(path.join(JAR_DIR, "jars.list"), "utf8").split("\n"));
  } catch {

  }
  return files
    .filter((file) => JAR_NAME.test(file) && (!listed || listed.has(file)))
    .sort()
    .map((file) => path.join(JAR_DIR, file));
}
const JDBC_JARS = jdbcJars();
const LOADED_DRIVERS = encodeURIComponent(JDBC_JARS.map((file) => path.basename(file)).join(","));




const JDBC_KINDS = { hive: "Hive", spark: "Spark", impala: "Impala" };
const HAS_JVM =
  Boolean(process.env.JAVA_HOME) || fs.existsSync(process.env.SHUZI_JVM_DIR || "/usr/lib/jvm");
function noJvm(kind) {
  const version = /^\d+\.\d+\.\d+$/.test(process.env.SHUZI_CUBE_VERSION || "")
    ? process.env.SHUZI_CUBE_VERSION
    : "<版本>";
  return (
    `这台 Cube 的镜像没有 Java，${JDBC_KINDS[kind]} 实时直查用不了：` +
    `请设 CUBE_IMAGE=cubejs/cube:v${version}-jdk 换成带 JDK 的镜像后重新启动（这个镜像只有 x86 / amd64），` +
    "或者把这个连接改成抽数"
  );
}









function cubePackage(name) {

  return require(
    require.resolve(`@cubejs-backend/${name}`, { paths: [process.cwd()] }),
  );
}



function exactSqlServerDecimals() {
  const from = (name, parent) =>
    require.resolve(name, { paths: [parent ? path.dirname(parent) : process.cwd()] });
  const parser = require(
    from(
      "tedious/lib/value-parser",
      from("mssql", from("@cubejs-backend/mssql-driver")),
    ),
  );
  const original = parser.readValue;
  if (typeof original !== "function") {
    throw new Error("SQL Server 驱动读数值的方法变了，保证不了金额精度");
  }
  const text = (digits, scale) => {
    const sign = digits < 0n ? "-" : "";
    const all = String(digits < 0n ? -digits : digits).padStart(scale + 1, "0");
    const point = all.length - scale;
    return sign + all.slice(0, point) + (scale ? `.${all.slice(point)}` : "");
  };
  parser.readValue = (buf, offset, metadata, options) => {
    const result = original(buf, offset, metadata, options);
    if (result.value === null) return result;
    const end = result.offset;
    const name = metadata.type.name;
    if (name === "DecimalN" || name === "NumericN") {

      let digits = 0n;
      for (let at = end - 1; at > offset + 1; at -= 1) {
        digits = digits * 256n + BigInt(buf[at]);
      }
      const signed = buf[offset + 1] === 1 ? digits : -digits;
      result.value = text(signed, metadata.scale);
    } else if (/^(Small)?Money(N)?$/.test(name)) {
      const small = name === "SmallMoney" || (name === "MoneyN" && buf[offset] === 4);
      const digits = small
        ? BigInt(buf.readInt32LE(end - 4))
        : BigInt(buf.readInt32LE(end - 8)) * 4294967296n +
          BigInt(buf.readUInt32LE(end - 4));
      result.value = text(digits, 4);
    }
    return result;
  };
}


function timeHiveStatements(kind, seconds) {
  wrapDriver(
    cubePackage("jdbc-driver").JDBCDriver,
    "executeStatement",
    kind,
    function (original, conn, ...args) {
      const createStatement = (done) =>
        conn.createStatement((error, statement) => {
          if (statement) {
            const set = statement.setQueryTimeout.bind(statement);
            statement.setQueryTimeout = (_fixed, ready) => set(seconds, ready);
          }
          done(error, statement);
        });
      return original.call(this, { createStatement }, ...args);
    },
  );



  wrapDriver(
    cubePackage("jdbc-driver").JDBCDriver,
    "queryPromised",
    kind,
    function (original, ...args) {
      const driver = this;
      let broken = false;
      const pool = {
        acquire: () => driver.pool.acquire(),
        release: (conn) =>
          broken
            ? driver.pool.destroy(conn).catch(() => {})
            : driver.pool.release(conn),
      };
      const executeStatement = async (...statementArgs) => {
        try {
          return await driver.executeStatement(...statementArgs);
        } catch (error) {
          broken = true;
          throw error;
        }
      };
      return original.apply(
        Object.create(this, {
          pool: { value: pool },
          executeStatement: { value: executeStatement },
        }),
        args,
      );
    },
  );
}

function wrapDriver(Driver, method, kind, around) {
  const original = Driver.prototype[method];
  if (typeof original !== "function") {
    throw new Error(
      `Cube 的 ${kind} 驱动没有 ${method}，保证不了直连只读和超时`,
    );
  }
  Driver.prototype[method] = function guarded(...args) {




    const source = this.config && this.config.dataSource;
    return source && warehouseKind(source) !== kind
      ? original.apply(this, args)
      : around.call(this, original, ...args);
  };
}




const CLICKHOUSE_TIME_PROBE =
  "SELECT toDateTime('2026-12-01 02:00:00', 'UTC') >= parseDateTime64BestEffort('2026-11-30T16:00:00Z', 3) AS ok";

const OPTIONAL = ["date_time_output_format", "output_format_json_quote_decimals"];
const without = (names) => Object.fromEntries(names.map((name) => [name, undefined]));






const TIME_TOKEN = createHmac("sha256", process.env.CUBEJS_API_SECRET || "")
  .update("shuzi:clickhouse-old-time-mark:v1")
  .digest("hex")
  .slice(0, 16);
if (!process.env.CUBEJS_API_SECRET) {
  console.warn("没配 CUBEJS_API_SECRET：ClickHouse 老版本时间条件的标记用的是固定值（只适合开发）");
}
const TIME_OPEN = `/*sz${TIME_TOKEN}<*/`;
const TIME_CLOSE = `/*>sz${TIME_TOKEN}*/`;


const OLD_TZ = `${TIME_OPEN}${TIME_CLOSE}, timezone()`;


const CONV_OPEN = `/*szc${TIME_TOKEN}<*/`;
const CONV_CLOSE = `/*>szc${TIME_TOKEN}*/`;
const TIME_MARKS = new RegExp(String.raw`/\*szc?${TIME_TOKEN}<\*/|/\*>szc?${TIME_TOKEN}\*/`, "g");
const SQL_LITERAL = String.raw`'(?:[^'\\]|\\.)*'`;
const COMPARE_OP = String.raw`(?:>=|<=|<>|!=|>|<|=)`;
const AFTER_CONV = new RegExp(
  String.raw`^\s*(?:(?:NOT\s+)?BETWEEN\s*(${SQL_LITERAL})\s+AND\s*(${SQL_LITERAL})|(?:NOT\s+)?IN\s*\(\s*(${SQL_LITERAL}(?:\s*,\s*${SQL_LITERAL})*)\s*\)|${COMPARE_OP}\s*(${SQL_LITERAL}))`,
  "i",
);
const BEFORE_CONV = new RegExp(String.raw`(${SQL_LITERAL})\s*${COMPARE_OP}\s*$`);
const FULL_TIME = /^'\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?'$/;

function convComparedWrong(sql) {
  const wrong = (texts) => texts.some((text) => text !== undefined && !FULL_TIME.test(text));
  for (let at = sql.indexOf(CONV_CLOSE); at >= 0; at = sql.indexOf(CONV_CLOSE, at + 1)) {
    const m = AFTER_CONV.exec(sql.slice(at + CONV_CLOSE.length));
    if (m && wrong([m[1], m[2], m[4], ...(m[3] ? m[3].match(new RegExp(SQL_LITERAL, "g")) : [])])) return true;
  }
  for (let at = sql.indexOf(CONV_OPEN); at >= 0; at = sql.indexOf(CONV_OPEN, at + 1)) {
    const m = BEFORE_CONV.exec(sql.slice(Math.max(0, at - 200), at));
    if (m && wrong([m[1]])) return true;
  }
  return false;
}



const CONV_COMPARED = new RegExp(
  String.raw`(${CONV_CLOSE.replace(/[*/]/g, "\\$&")}\s*${COMPARE_OP}\s*)parseDateTimeBestEffort\('((?:19[7-9]\d|20\d\d|210[0-5])-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2}(?:\.\d+)?)Z'\)`,
  "g",
);
const MARKED_TIME = new RegExp(
  String.raw`/\*sz${TIME_TOKEN}<\*/((?:(?!/\*>sz${TIME_TOKEN}\*/)[\s\S])*)/\*>sz${TIME_TOKEN}\*/ (>=|<=|<>|=|>|<) parseDateTime64BestEffort\('([^'\\]*)', \d+(, '[^'\\]*')?\)`,
  "g",
);







const CUBE_TIME_LITERAL = String.raw`(?:parseDateTime(?:64)?BestEffort\('\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?'(?:,[^)]*)?\)|parseDateTime64BestEffort\('(?:[^'\\]|\\.)*', 6, '[A-Za-z_][\w+\-/]*'\))`;
const UNMARKED_TIME = new RegExp(
  String.raw`(?:(?:>=|<=|<>|!=|>|<|=|\bBETWEEN|\bAND|\bIN\s*\((?:[^()']|'[^']*')*?,?)\s*${CUBE_TIME_LITERAL}|${CUBE_TIME_LITERAL}\s*(?:>=|<=|<>|!=|>|<|=|\bBETWEEN\b))`,
  "i",
);
const OLD_TIME = "这个 ClickHouse 版本比较时间列和时间值时会算错（20.8 一类，不报错、结果不对；21.3 起没有这个问题），";
const CLICKHOUSE_TYPE_TTL_MS = 600000;
const SQL_TIME_HINT =
  "SQL 查询（PG 端口、cube_sql_query）里 BETWEEN、IN 的时间请写全到秒" +
  "（如 时间列 BETWEEN '2026-12-01 00:00:00' AND '2026-12-31 00:00:00'、时间列 IN ('2026-12-01 00:00:00')），" +
  "或改用 >=、<、=、<>（如 时间列 >= '2026-12-01' AND 时间列 < '2027-01-01'）；或在页面筛选里设时间范围；或升级到 21.3 以上";
const OLD_LATE =
  "这个 ClickHouse 版本（20.8 一类）按时间分组时，1970-01-01（常见的默认日期）及更早、2106-02-06 以后的时间会落到错的日子：" +
  "请先筛掉这些行，或在数据集 SQL 里把默认日期换成空值（Date 列写 nullIf(列, toDate(0))，DateTime 列写 nullIf(列, toDateTime(0))），" +
  "或升级到 21.3 以上";




function sourceOf(sql, alias) {
  const name = new RegExp(`\\s+AS\\s+\`${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\``, "gi");
  const hits = [...sql.matchAll(name)].map((m) => m.index);
  const opens = [];
  const pairs = new Map();
  const found = [];
  let next = 0;
  for (let i = 0; i < sql.length; i++) {
    while (next < hits.length && hits[next] < i) next++;
    if (hits[next] === i) found.push([i, opens.length]);
    const c = sql[i];
    if (c === "'" || c === "`" || c === '"') {
      for (i++; i < sql.length && sql[i] !== c; i++) if (sql[i] === "\\") i++;
    } else if (c === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (c === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? sql.length : end + 1;
    } else if (c === "(") opens.push(i);
    else if (c === ")" && opens.length) pairs.set(i, opens.pop());
  }
  const top = Math.min(...found.map(([, depth]) => depth));
  const quoted = `AS \`${alias}\``;
  const sourceAt = (at) => {
    const before = sql.slice(0, at);
    if (before.endsWith(")")) {
      const open = pairs.get(at - 1);
      return open === undefined ? null : `${sql.slice(open, at)} ${quoted}`;
    }
    const table = /(?:`[^`]*`|[\w$]+)(?:\.(?:`[^`]*`|[\w$]+))?$/.exec(before);
    return table ? `${table[0]} ${quoted}` : null;
  };

  const sources = new Set(found.filter(([, depth]) => depth === top).map(([at]) => sourceAt(at)));
  return sources.size === 1 ? [...sources][0] : null;
}










const TIME_TEXT = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z?)$/;

function zoneParts(ms, zone) {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    era: "short",
  });
  const p = Object.fromEntries(format.formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
  const year = p.era === "BC" ? 1 - Number(p.year) : Number(p.year);
  return [year, Number(p.month), Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)];
}

function wallMs(year, month, day, hour, minute, second) {
  const t = new Date(0);
  t.setUTCFullYear(year, month - 1, day);
  t.setUTCHours(hour, minute, second, 0);
  return t.getTime();
}

function localTime(text, zone) {
  const [y, mo, d, h, mi, s] = zoneParts(Date.parse(text), zone).map((v) => String(v).padStart(2, "0"));
  return [`${y.padStart(4, "0")}-${mo}-${d}`, `${h}:${mi}:${s}`];
}


function zonedMs(day, clock, zone) {
  const want = wallMs(...day.split("-").map(Number), ...clock.split(":").map(Number));
  let ms = want;
  for (let i = 0; i < 2; i++) ms += want - wallMs(...zoneParts(ms, zone));
  return ms;
}
function sameTypeTime(column, op, text, tz = "", type) {
  const exact = `(toDateTime64(${column}, 6, 'UTC') ${op} toDateTime64(parseDateTime64BestEffort('${text}', 6${tz}), 6, 'UTC'))`;

  const parts = TIME_TEXT.exec(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00` : text);
  const finer = (digits) => Boolean(parts) && /[1-9]/.test((parts[3] || "").slice(digits));

  const rounded = (constant, step) => {
    if (op === "=") return "0";
    if (op === "<>") return `(${column} IS NOT NULL)`;
    return op === ">=" || op === "<" ? `${column} ${op} ${constant} + ${step}` : `${column} ${op} ${constant}`;
  };
  const scale = /^(?:Nullable\()?DateTime64\((\d+)/.exec(type);



  if (parts && (parts[1] < "1970-01-01" || parts[1] >= "2106-02-07")) {
    const before = parts[1] < "1970-01-01";
    const always = () => ((before ? [">", ">=", "<>"] : ["<", "<=", "<>"]).includes(op) ? `(${column} IS NOT NULL)` : "0");
    const unit = scale && { 3: "Milli", 6: "Micro", 9: "Nano" }[scale[1]];
    if (unit && (parts[4] === "Z" || tz) && !finer(Number(scale[1]))) {
      const digits = Number(scale[1]);
      const ms = zonedMs(parts[1], parts[2], parts[4] ? "UTC" : tz.slice(3, -1));
      const ticks =
        BigInt(ms / 1000) * 10n ** BigInt(digits) +
        BigInt((parts[3] || "").padEnd(digits, "0").slice(0, digits) || "0");

      if (ticks > 2n ** 63n - 1n || ticks < -(2n ** 63n)) return always();
      return `${column} ${op} fromUnixTimestamp64${unit}(toInt64(${ticks}))`;
    }
    const plain = /^(?:Nullable\()?DateTime(?:\('[^']*'\))?\)?$/.test(type);
    const date = /^(?:Nullable\()?Date\)?$/.test(type);

    if ((plain && parts[1] > "2106-02-07") || (date && parts[1] > "2149-06-06") || ((plain || date) && before)) {
      return always();
    }
    throw new Error(`${OLD_TIME}时间列 ${column}（${type}）和时间值 '${text}' 超出这个版本能比较的范围（1970-01-01 到 2106-02-07），这条查询不执行`);
  }
  if (scale) {
    return parts && !finer(Number(scale[1]))
      ? `${column} ${op} parseDateTime64BestEffort('${text}', ${scale[1]}${tz})`
      : exact;
  }
  if (/^(?:Nullable\()?DateTime(?:\('[^']*'\))?\)?$/.test(type)) {
    if (!parts) return exact;
    const constant = `parseDateTimeBestEffort('${text}'${tz})`;
    return finer(0) ? rounded(constant, 1) : `${column} ${op} ${constant}`;
  }
  if (parts && tz && /^(?:Nullable\()?Date\)?$/.test(type)) {

    const [day, clock] = parts[4] ? localTime(text, tz.slice(3, -1)) : [parts[1], parts[2]];
    return clock === "00:00:00" && !finer(0) ? `${column} ${op} toDate('${day}')` : rounded(`toDate('${day}')`, 1);
  }
  throw new Error(`${OLD_TIME}时间列 ${column}（${type}）和时间值 '${text}' 没有保证算对的写法，这条查询不执行`);
}



function innerType(type) {

  const low = /^LowCardinality\((.*)\)$/.exec(type);
  if (low) return innerType(low[1]);
  const found = /^SimpleAggregateFunction\((.*)\)$/.exec(type);
  if (!found) return type;
  const parts = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < found[1].length; i++) {
    const c = found[1][i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === "'" || c === "`" || c === '"') quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      parts.push(found[1].slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(found[1].slice(start).trim());
  return parts.length === 2 ? innerType(parts[1]) : type;
}

const DRIVER_GUARDS = {
  postgresql() {



    wrapDriver(
      cubePackage("postgres-driver").PostgresDriver,
      "prepareConnection",
      "postgresql",
      async function (original, conn, ...args) {
        await conn.query("DISCARD ALL");
        await conn.query("SET default_transaction_read_only = on");
        await original.call(this, conn, ...args);
      },
    );
  },
  clickhouse(seconds) {
    const { ClickHouseDriver } = cubePackage("clickhouse-driver");
    const settings = {

      readonly: "2",

      max_execution_time: seconds,
      timeout_overflow_mode: "throw",

      output_format_json_quote_decimals: 1,
      output_format_json_quote_64bit_integers: 1,

      join_use_nulls: 1,
      date_time_output_format: "simple",
    };


    const locked = new WeakMap();
    const isLocked = (driver) => {
      if (!driver.readOnlyMode) return false;
      if (!locked.has(driver)) {
        const asked = driver.client
          .query({
            query: "SELECT toString(getSetting('readonly')) AS mode",
            format: "JSONEachRow",
          })
          .then((result) => result.json())
          .then((rows) => rows[0].mode === "1");
        asked.catch(() => locked.delete(driver));
        locked.set(driver, asked);
      }
      return locked.get(driver);
    };





    const unknown = new WeakMap();
    const ask = (driver, query) =>
      (driver.client.plainQuery || driver.client.query)
        .call(driver.client, { query, format: "JSONEachRow", clickhouse_settings: without(OPTIONAL) })
        .then((result) => result.json());
    const unknownTo = (driver) => {

      if (!unknown.has(driver) || Date.now() - unknown.get(driver).at >= DRIVER_TTL_MS) {

        const settings = ask(
          driver,
          `SELECT name FROM system.settings WHERE name IN (${OPTIONAL.map((name) => `'${name}'`).join(", ")})`,
        ).then(
          (rows) => {
            const known = new Set(rows.map((row) => row.name));
            if (!known.has("output_format_json_quote_decimals")) driver.unquotedDecimals = true;
            return OPTIONAL.filter((name) => !known.has(name));
          },
          () => null,
        );
        const time = ask(driver, CLICKHOUSE_TIME_PROBE).then(
          ([compare]) => {

            driver.wrongTimeCompare = !Number(compare.ok);
            return true;
          },
          () => false,
        );


        const previous = unknown.get(driver);
        const answer = Promise.all([settings, time]).then(async ([drop, asked]) => {
          if (drop === null || !asked) answer.at = 0;
          return drop || (previous ? previous : []);
        });
        answer.at = Date.now();
        unknown.set(driver, answer);
      }
      return unknown.get(driver);
    };
    const extra = async (driver, own) => {
      const merged = (await isLocked(driver)) ? own : { ...own, ...settings };
      const drop = await unknownTo(driver);
      return drop.length ? { ...merged, ...without(drop) } : merged;
    };




    const types = new WeakMap();
    const typeOf = async (driver, sql, column) => {
      const aliases = new Set([...column.matchAll(/`([^`]+)`\./g)].map((m) => m[1]));
      const source = aliases.size === 1 && sourceOf(sql, [...aliases][0]);
      if (!source) throw new Error(`${OLD_TIME}认不出时间列 ${column} 来自哪张表、问不到它的类型，这条查询不执行`);
      const key = `${source}\u0000${column}`;
      if (!types.has(driver.client)) types.set(driver.client, new Map());
      const known = types.get(driver.client);
      let entry = known.get(key);
      if (!entry || Date.now() - entry.at >= CLICKHOUSE_TYPE_TTL_MS) {

        const describe = () =>
          ask(driver, `DESCRIBE (SELECT ${column} FROM ${source})`).then(([row]) => innerType(row.type));
        if (known.size > 1000) known.clear();
        const current = { at: Date.now(), type: describe().catch(describe) };
        known.set(key, current);

        current.type.catch(() => known.get(key) === current && known.delete(key));
        entry = current;
      }
      return entry.type.catch((error) => {

        console.error(`ClickHouse 问时间列 ${column} 的类型失败：${error && error.message}`);
        throw new Error(`${OLD_TIME}要先问到时间列 ${column} 的类型才能改写，没问到，这条查询没执行，可以重试`);
      });
    };
    const timeSql = async (driver, sql) => {
      if (typeof sql !== "string") return sql;
      if (driver.wrongTimeCompare === false) return sql.split(OLD_TZ).join("").replace(TIME_MARKS, "");
    sql = sql.replace(CONV_COMPARED, (m, head, day, clock) => `${head}toDateTime64('${day} ${clock}', 6, 'UTC')`);
      if (convComparedWrong(sql)) {
        throw new Error(`${OLD_TIME}这条查询里时间列和只有日期的文字比较算不对，没有执行。${SQL_TIME_HINT}`);
      }
      const marked = sql.includes(TIME_OPEN);
      if ((marked || driver.wrongTimeCompare) && UNMARKED_TIME.test(marked ? sql.replace(MARKED_TIME, "") : sql)) {
        throw new Error(`${OLD_TIME}这条查询的时间条件没能按列的类型改写，没有执行。${SQL_TIME_HINT}`);
      }

      if (!marked) return sql.replace(TIME_MARKS, "");
      const found = [...sql.matchAll(MARKED_TIME)];
      const kinds = await Promise.all(found.map((m) => typeOf(driver, sql, m[1])));
      let i = 0;
      return sql
        .replace(MARKED_TIME, (m, column, op, text, tz) => sameTypeTime(column, op, text, tz, kinds[i++]))
        .replace(TIME_MARKS, "");
    };



    const exact = (text) =>
      JSON.parse(text, (key, value, context) =>
        typeof value === "number" &&
        context &&
        /^-?\d+(\.\d+)?$/.test(context.source) &&
        String(value) !== context.source
          ? context.source
          : value,
      );
    wrapDriver(
      ClickHouseDriver,
      "createClient",
      "clickhouse",
      function (original, ...args) {
        const client = original.apply(this, args);
        const plain = client.jsonHandling && client.jsonHandling.parse;
        if (typeof plain !== "function") {
          throw new Error("ClickHouse 客户端没有 jsonHandling.parse，保证不了老版本库上的金额精度");
        }

        client.jsonHandling = {
          ...client.jsonHandling,
          parse: (text) => (this.unquotedDecimals ? exact(text) : plain(text)),
        };

        const query = client.query.bind(client);
        client.plainQuery = query;
        client.query = async (params) => query({ ...params, query: await timeSql(this, params.query) });
        return client;
      },
    );


    wrapDriver(
      ClickHouseDriver,
      "killQuery",
      "clickhouse",
      async function (original, ...args) {
        const clickhouseSettings = {
          ...this.config.clickhouseSettings,
          ...without(await unknownTo(this)),
        };
        const config = { ...this.config, clickhouseSettings };
        return original.apply(
          Object.create(this, { config: { value: config } }),
          args,
        );
      },
    );

    wrapDriver(
      ClickHouseDriver,
      "withCancel",
      "clickhouse",
      function (original, fn, ...rest) {
        const send = (client, method) => async (params) =>
          client[method]({
            ...params,
            clickhouse_settings: await extra(this, params.clickhouse_settings),
          });
        const guarded = (client, ...args) =>
          fn(
            {
              query: send(client, "query"),
              command: send(client, "command"),
              insert: send(client, "insert"),
            },
            ...args,
          );
        return original.call(this, guarded, ...rest);
      },
    );
    wrapDriver(
      ClickHouseDriver,
      "stream",
      "clickhouse",
      async function (original, ...args) {
        const clickhouseSettings = await extra(this, this.config.clickhouseSettings);
        const config = { ...this.config, clickhouseSettings };
        return original.apply(
          Object.create(this, { config: { value: config } }),
          args,
        );
      },
    );
  },
  hive(seconds) {
    timeHiveStatements("hive", seconds);
  },
  spark(seconds) {
    timeHiveStatements("spark", seconds);
  },
  mysql(seconds) {
    const ready = new WeakSet();

    wrapDriver(
      cubePackage("mysql-driver").MySqlDriver,
      "setTimeZone",
      "mysql",
      async function (original, conn) {
        await original.call(this, conn);
        if (ready.has(conn)) return;
        await conn.execute("SET SESSION TRANSACTION READ ONLY");

        await conn.execute(
          "SET SESSION sql_mode = REPLACE(@@SESSION.sql_mode, 'NO_BACKSLASH_ESCAPES', '')",
        );
        try {
          await conn.execute(
            `SET SESSION max_execution_time = ${seconds * 1000}`,
          );
        } catch (error) {

          if (error.errno !== 1193) throw error;
          await conn.execute(`SET SESSION max_statement_time = ${seconds}`);
        }
        ready.add(conn);
      },
    );
  },
  oracle(seconds) {
    const ready = new WeakSet();
    wrapDriver(
      cubePackage("oracle-driver"),
      "withConnection",
      "oracle",
      function (original, fn) {
        return original.call(this, async (conn) => {
          if (!ready.has(conn)) {
            conn.callTimeout = seconds * 1000;
            const { NUMBER, STRING } = this.db;
            const options = {

              maxRows: 0,

              fetchTypeHandler: (column) =>
                column.dbType === NUMBER
                  ? {
                      type: STRING,
                      converter: (value) =>
                        value && value.replace(/^(-?)\./, "$10."),
                    }
                  : undefined,
            };
            const execute = conn.execute.bind(conn);
            conn.execute = (sql, binds = {}) => execute(sql, binds, options);

            await conn.execute("ALTER SESSION SET TIME_ZONE = 'UTC'");
            ready.add(conn);
          }

          await conn.rollback();
          await conn.execute("SET TRANSACTION READ ONLY");
          try {
            return await fn(conn);
          } finally {

            await conn.rollback().catch(() => {});
          }
        });
      },
    );
  },
  sqlserver() {
    exactSqlServerDecimals();

    const begin = async (driver, started = (request) => request) => {
      const transaction = (await driver.initialConnectPromise).transaction();
      await transaction.begin();

      const inside = Object.create(driver, {
        initialConnectPromise: {
          value: Promise.resolve({
            request: () => started(transaction.request()),
          }),
        },
      });
      const rollback = async () => {
        for (;;) {
          try {
            return await transaction.rollback();
          } catch (error) {


            if (error.code !== "EREQINPROG") return undefined;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
      };
      return { inside, rollback };
    };
    const { MSSqlDriver } = cubePackage("mssql-driver");
    wrapDriver(
      MSSqlDriver,
      "query",
      "sqlserver",
      function (original, ...args) {
        let current;
        let cancelled = false;

        const started = (request) => {
          if (cancelled) throw new Error("查询已取消");
          current = request;
          return request;
        };
        const promise = begin(this, started).then(
          async ({ inside, rollback }) => {
            try {
              return await original.apply(inside, args);
            } finally {
              await rollback();
            }
          },
        );

        promise.cancel = async () => {
          cancelled = true;
          if (current) current.cancel();
        };
        return promise;
      },
    );
    wrapDriver(
      MSSqlDriver,
      "stream",
      "sqlserver",
      async function (original, ...args) {
        const { inside, rollback } = await begin(this);
        try {
          const result = await original.apply(inside, args);
          const release = async () => {
            await result.release();
            await rollback();
          };
          return { ...result, release };
        } catch (error) {
          await rollback();
          throw error;
        }
      },
    );
  },
};
const guardedKinds = new Set();

function guardDriver(kind) {
  if (!DRIVER_GUARDS[kind] || guardedKinds.has(kind)) return;
  DRIVER_GUARDS[kind](cubePackage("shared").getEnv("dbQueryTimeout"));
  guardedKinds.add(kind);
}

async function driverFactory({ dataSource } = {}) {
  if (!dataSource || dataSource === "default") {




    const options = process.env.SHUZI_PG_OPTIONS;
    return { type: "postgres", readOnly: true, ...(options ? { options } : {}) };
  }
  if (/^tenant_[a-f0-9]{16}$/.test(dataSource)) {


    const hit = drivers.get(dataSource);
    if (hit && Date.now() - hit.at < DRIVER_TTL_MS) return hit.driver;
    const { driver } = await backend.get(`/internal/cube/datasource/${dataSource}`);
    const options = process.env.SHUZI_PG_OPTIONS;
    const config = {
      type: "postgres",
      readOnly: true,
      host: process.env.CUBEJS_DB_HOST,
      port: process.env.CUBEJS_DB_PORT,
      database: process.env.CUBEJS_DB_NAME,
      ...(options ? { options } : {}),
      user: driver.user,
      password: driver.password,
    };
    drivers.set(dataSource, { at: Date.now(), driver: config });
    return config;
  }
  const kind = warehouseKind(dataSource);
  if (!kind) throw new Error(`Unknown data source: ${dataSource}`);
  if (JDBC_KINDS[kind] && !HAS_JVM) throw new Error(noJvm(kind));
  guardDriver(kind);


  const hit = drivers.get(dataSource);
  if (hit && Date.now() - hit.at < DRIVER_TTL_MS) {
    if (kind === "clickhouse") await checkClickhouseTime(dataSource, hit.driver);
    return hit.driver;
  }
  const { driver } = await backend.get(
    `/internal/cube/datasource/${dataSource}?drivers=${LOADED_DRIVERS}`,
  );
  const config =
    driver.type === "jdbc"
      ? { ...driver, customClassPath: JDBC_JARS }
      : { ...driver };

  if (kind === "sqlserver" && !config.domain) config.domain = undefined;
  drivers.set(dataSource, { at: Date.now(), driver: config });
  if (kind === "clickhouse") await checkClickhouseTime(dataSource, config);
  return config;
}





const clickhouseTime = new Map();
function checkClickhouseTime(dataSource, config) {
  const hit = clickhouseTime.get(dataSource);
  if (hit && (hit.pending || Date.now() < hit.until)) return hit.pending;
  const pending = (async () => {
    let wrong;
    let probe;
    try {
      const { ClickHouseDriver } = cubePackage("clickhouse-driver");
      probe = new ClickHouseDriver({ ...config, dataSource, maxPoolSize: 1, requestTimeout: 5000 });
      const result = await (probe.client.plainQuery || probe.client.query).call(probe.client, {
        query: CLICKHOUSE_TIME_PROBE,
        format: "JSONEachRow",
        clickhouse_settings: without(OPTIONAL),
      });
      const [row] = await result.json();
      wrong = !Number(row.ok);
    } catch {
      wrong = undefined;
    } finally {
      if (probe) Promise.resolve().then(() => probe.client.close()).catch(() => {});
    }

    clickhouseTime.set(dataSource, {
      wrong: wrong ?? (hit && hit.wrong),
      until: Date.now() + (wrong === undefined ? 30000 : DRIVER_TTL_MS),
    });
  })();
  clickhouseTime.set(dataSource, { wrong: hit && hit.wrong, pending });
  return pending;
}

let dialects;
function warehouseDialects() {
  if (dialects) return dialects;

  const { HiveQuery } = require(require.resolve(
    "@cubejs-backend/schema-compiler/dist/src/adapter/HiveQuery",
    { paths: [process.cwd()] },
  ));







  class WarehouseQuery extends HiveQuery {
    sqlTemplates() {
      const templates = super.sqlTemplates();
      templates.quotes = { identifiers: "`", escape: "``" };
      delete templates.expressions.ilike;
      templates.expressions.concat_strings = "CONCAT({{ strings | join(',' ) }})";
      templates.filters.like_pattern =
        "CONCAT({% if start_wild %}'%'{% else %}''{% endif %}, LOWER({{ value }}), " +
        "{% if end_wild %}'%'{% else %}''{% endif %})";
      templates.tesseract.ilike = "LOWER({{ expr }}) {% if negated %}NOT {% endif %}LIKE {{ pattern }}";
      return templates;
    }

    concatStringsSql(strings) {
      return `CONCAT(${strings.join(", ")})`;
    }
  }
  const UNITS = {
    second: "SECOND",
    minute: "MINUTE",
    hour: "HOUR",
    day: "DAY",
    week: "WEEK",
    month: "MONTH",
    quarter: "QUARTER",
    year: "YEAR",
  };

  class ImpalaQuery extends WarehouseQuery {



    sqlTemplates() {
      const templates = super.sqlTemplates();
      templates.filters.like_pattern =
        "CONCAT({% if start_wild %}'%'{% else %}''{% endif %}, {{ value }}, " +
        "{% if end_wild %}'%'{% else %}''{% endif %})";
      templates.tesseract.ilike = "{{ expr }} {% if negated %}NOT {% endif %}ILIKE {{ pattern }}";
      return templates;
    }

    timeGroupedColumn(granularity, dimension) {
      const unit = UNITS[granularity];
      return unit
        ? `from_timestamp(date_trunc('${unit}', ${dimension}), 'yyyy-MM-dd HH:mm:ss.SSS')`
        : super.timeGroupedColumn(granularity, dimension);
    }

    subtractInterval(date, interval) {
      const [number, type] = this.parseInterval(interval);
      return `(${date} - INTERVAL ${number} ${type})`;
    }

    addInterval(date, interval) {
      const [number, type] = this.parseInterval(interval);
      return `(${date} + INTERVAL ${number} ${type})`;
    }
  }
  dialects = { hive: WarehouseQuery, spark: WarehouseQuery, impala: ImpalaQuery };
  return dialects;
}












const HASHABLE_NOT_DISTINCT =
  "(COALESCE(CAST({{ left }} AS TEXT), '') = COALESCE(CAST({{ right }} AS TEXT), '')" +
  " AND {{ left }} IS NOT DISTINCT FROM {{ right }})";

function hashableNotDistinct(templates) {

  delete templates.operators.is_not_distinct_from;
  templates.expressions.is_not_distinct_from = HASHABLE_NOT_DISTINCT;
  return templates;
}

function patchPostgresJoins() {
  let PostgresQuery;
  try {

    ({ PostgresQuery } = require(require.resolve(
      "@cubejs-backend/schema-compiler/dist/src/adapter/PostgresQuery",
      { paths: [process.cwd()] },
    )));
  } catch {
    return false;
  }
  const original = PostgresQuery.prototype.sqlTemplates;
  if (original.hashableNotDistinct) return true;
  const patched = function sqlTemplates(...args) {
    return hashableNotDistinct(original.apply(this, args));
  };
  patched.hashableNotDistinct = true;
  PostgresQuery.prototype.sqlTemplates = patched;
  return true;
}
patchPostgresJoins();



let oracleDialect;
function oracleQuery() {
  if (oracleDialect) return oracleDialect;
  const { OracleQuery } = cubePackage(
    "schema-compiler/dist/src/adapter/OracleQuery",
  );
  oracleDialect = class extends OracleQuery {
    convertTz(field) {
      return (
        `CAST(CAST(${field} AS TIMESTAMP WITH TIME ZONE) ` +
        `AT TIME ZONE '${this.timezone}' AS TIMESTAMP)`
      );
    }
  };
  return oracleDialect;
}




const CLICKHOUSE_DATE_TYPE = "'(^|[(, ])Date(32)?[)]*$'";

const CLICKHOUSE_DATE_BUCKETS = {
  week: "toMonday",
  month: "toStartOfMonth",
  quarter: "toStartOfQuarter",
  year: "toStartOfYear",
};

const UTC_TIME_PARAM = "parseDateTime64BestEffort(?, 6, 'UTC')";
const UTC_TIME_PARAM_TEMPLATE = "parseDateTime64BestEffort({{ expr }}, 6, 'UTC')";
let warnedTimeParam = false;
let clickhouseDialect;
function clickhouseQuery() {
  if (clickhouseDialect) return clickhouseDialect;
  const { ClickHouseQuery } = cubePackage(
    "schema-compiler/dist/src/adapter/ClickHouseQuery",
  );
  clickhouseDialect = class extends ClickHouseQuery {


    sqlTemplates() {
      const templates = super.sqlTemplates();
      templates.statements.group_by_exprs =
        "{{ group_by | map(attribute='expr') | join(', ') }}";
      templates.expressions.order_by =
        "{{ expr }} {% if asc %}ASC{% else %}DESC{% endif %}{% if nulls_first %} NULLS FIRST{% endif %}";


      templates.expressions.is_not_distinct_from =
        "(assumeNotNull({{ left }}) = assumeNotNull({{ right }}) AND isNull({{ left }}) = isNull({{ right }}))";




      const cast = templates.tesseract && templates.tesseract.time_param_cast;
      if (cast !== UTC_TIME_PARAM_TEMPLATE && !warnedTimeParam) {
        warnedTimeParam = true;
        console.warn(
          `ClickHouse 的 time_param_cast 不是 ${UTC_TIME_PARAM_TEMPLATE}（现在是 ${cast}）：非 UTC 查询时区的时间等于筛选没有改成按查询时区读，升级 Cube 后要核对 clickhouseQuery.buildSqlAndParams`,
        );
      }
      return templates;
    }





    buildSqlAndParams(...args) {
      const built = super.buildSqlAndParams(...args);
      if (this.timezone === "UTC" || !Array.isArray(built) || typeof built[0] !== "string") return built;
      const [sql, ...rest] = built;
      return [sql.replaceAll(UTC_TIME_PARAM, `parseDateTime64BestEffort(?, 6, '${this.timezone}')`), ...rest];
    }




    convertTz(field) {
      const zone = `'${this.timezone}'`;
      return `if(match(toTypeName(${field}), ${CLICKHOUSE_DATE_TYPE}), ${this.dateAt(field, zone)}, ${this.timeIn(field, zone)})`;
    }

    dateAt(field, zone) {
      return `toDateTime64(${field}, 6, ${zone})`;
    }

    timeIn(field, zone) {
      return `toTimeZone(toDateTime64(${field}, 6), ${zone})`;
    }



    dateTimeCast(value, timezone) {
      if (timezone) return super.dateTimeCast(value, timezone);
      return `parseDateTime64BestEffort(${value}, ${this.timestampPrecision()}, '${this.timezone}')`;
    }


    addInterval(date, interval) {
      return this.applyInterval("plus", date, interval);
    }

    subtractInterval(date, interval) {
      return this.applyInterval("minus", date, interval);
    }
  };
  return clickhouseDialect;
}



const MARKED_FILTERS = [
  "time_range_filter", "time_not_in_range_filter", "gt", "gte", "lt", "lte", "time_in", "time_not_in", "equals", "not_equals",
];
let oldClickhouseDialect;
function oldClickhouseQuery() {
  if (oldClickhouseDialect) return oldClickhouseDialect;
  oldClickhouseDialect = class extends clickhouseQuery() {









    lateGuard(expr, grouped) {
      const value = `toDateTime64(${expr}, 6${OLD_TZ})`;
      const checks = [
        `toDateOrNull(toString(${expr})) >= toDate('2106-02-06')`,
        `${value} >= toDateTime64('2106-02-06 00:00:00', 6, 'UTC')`,
        `${value} < toDateTime64('1970-01-01 00:00:00', 6, 'UTC')`,
        ...(grouped ? [`toDateTime64(${grouped}, 6${OLD_TZ}) >= toDateTime64('2106-02-06 00:00:00', 6, 'UTC')`] : []),
      ].join(" OR ");
      return (result) => `if(throwIf(ifNull(${checks}, 0), '${OLD_LATE}'), ${result}, ${result})`;
    }


    convertTz(field) {
      return `${CONV_OPEN}${this.lateGuard(field)(super.convertTz(field))}${CONV_CLOSE}`;
    }



    dateAt(field, zone) {
      return `toDateTime64(toDateTime(${field}, ${zone}), 6, ${zone})`;
    }

    timeIn(field, zone) {
      return `toTimeZone(toDateTime64(${field}, 6${OLD_TZ}), ${zone})`;
    }



    timeGroupedColumn(granularity, dimension) {
      const start = CLICKHOUSE_DATE_BUCKETS[granularity];
      const zone = `'${this.timezone}'`;
      const grouped = start
        ? `toDateTime64(toDateTime(${start}(${dimension}, ${zone}), ${zone}), 0, ${zone})`
        : super.timeGroupedColumn(granularity, dimension);
      return this.lateGuard(dimension, grouped)(grouped);
    }

    sqlTemplates() {
      const templates = super.sqlTemplates();
      for (const name of MARKED_FILTERS) {
        templates.filters[name] = templates.filters[name].replaceAll(
          "{{ column }}",
          `${TIME_OPEN}{{ column }}${TIME_CLOSE}`,
        );
      }
      return templates;
    }
  };
  return oldClickhouseDialect;
}





const BUILTIN_DIALECT = new Set([
  "doris",
  "mysql",
  "sqlserver",
  "postgresql",
]);
function dialectFactory({ dataSource } = {}) {
  const kind = warehouseKind(dataSource);
  if (kind === "oracle") return oracleQuery();
  if (kind === "clickhouse") {


    return clickhouseTime.get(dataSource)?.wrong === false ? clickhouseQuery() : oldClickhouseQuery();
  }
  return kind && !BUILTIN_DIALECT.has(kind) ? warehouseDialects()[kind] : undefined;
}




const isSql = ({ securityContext }) => securityContext.channel === "sql";

async function checkSqlAuth(req, user, password) {
  if (typeof user !== "string" || typeof password !== "string" || !password) {
    throw new Error("PG 端口需要用户名（语义模型 ID）和密码（个人访问令牌）");
  }
  let securityContext;
  try {
    securityContext = await backend.post("/internal/cube/sql-auth", { user, password });
  } catch (error) {
    if (!error.refusal) throw error;
    console.warn(JSON.stringify({ message: "PG login refused", user: user.slice(0, 128), code: error.refusal.split(":")[0] }));




    return {
      password,
      superuser: false,
      securityContext: { channel: "sql", loginRefused: error.refusal },
    };
  }
  return { password, superuser: false, securityContext };
}

async function sqlSession({ securityContext }) {
  const { tenant, actor, artifact, credential } = securityContext;
  await backend.post("/internal/cube/sql-session", { tenant, actor, artifact, credential });
}



function sqlOnlyViews(model) {
  return { ...model, cubes: (model.cubes || []).map((cube) => ({ ...cube, public: false })) };
}

function orchestratorId(context) {
  refusedLogin(context.securityContext);
  const tenant = context.securityContext.tenant;
  if (typeof tenant !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(tenant)) {
    throw new Error("Missing trusted tenant context");
  }
  const tenantKey = createHash("sha256").update(tenant).digest("hex").slice(0, 16);


  const model = modelKey(context);
  const pool = context.securityContext.pool;
  const key = /^[a-f0-9]{64}$/.test(pool || "") ? pool : model;
  return `shuzi_${tenantKey}_${key}`;
}








const FORWARD = new Set([
  "Load Request Success",
  "Error while querying",
  "Orchestrator error",
  "Queue storage error",
  "Internal Server Error",
  "User Error",
  "Auth Error",
  "Compiling schema",
  "Recompiling schema",
  "Slow Query Warning",
  "Cancelling query due to timeout",
  "Performing query completed",
]);
const TENANT = /^[A-Za-z0-9_-]{1,64}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const TEXT_LIMIT = 500;
const BATCH = 200;
const BUFFER_LIMIT = 2000;
const REQUEST_TENANT_LIMIT = 2000;
const FLUSH_MS = 2000;
const INSTANCE = (process.env.CUBE_INSTANCE_NAME || os.hostname()).slice(0, 200);


const requestTenants = new Map();



const forwardedWaits = new Map();


function remember(map, key, value) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= REQUEST_TENANT_LIMIT) map.delete(map.keys().next().value);
  map.set(key, value);
}

function waitingFor(message, params) {
  if (message !== "Waiting for query" || !params || typeof params !== "object") return undefined;
  const reqId = cut(params.requestId, 64);
  const owner = cut(params.waitingForRequestId, 64);

  const key = `${reqId}\n${owner}`;
  if (!reqId || !owner || owner === reqId || forwardedWaits.has(key)) return undefined;
  remember(forwardedWaits, key, true);
  return owner;
}

function rememberTenant(params) {
  if (!params || typeof params !== "object") return;
  const reqId = cut(params.requestId, 64);
  const context = params.securityContext;
  const tenant =
    context && typeof context === "object" && TENANT.test(context.tenant || "")
      ? context.tenant
      : undefined;
  if (!reqId || !tenant) return;
  remember(requestTenants, reqId, tenant);
}

const cut = (value, limit) =>
  typeof value === "string" && value ? value.slice(0, limit) : undefined;

const scrub = (s) =>
  s.replace(/(?<![A-Za-z])'[^']*'|"[^"]*"|“[^”]*”|‘[^’]*’/g, "?").replace(/\d{4,}/g, "?");
const text = (value) =>
  value == null
    ? undefined
    : cut(scrub(String(value instanceof Error ? value.message : value)), TEXT_LIMIT);
const names = (list, limit) =>
  Array.isArray(list)
    ? list.map((m) => cut(m, 200)).filter(Boolean).slice(0, limit)
    : [];

function filterShape(filter) {
  if (!filter || typeof filter !== "object") return undefined;
  for (const key of ["and", "or"]) {
    if (Array.isArray(filter[key]))
      return { [key]: filter[key].slice(0, 50).map(filterShape).filter(Boolean) };
  }

  const shape = {
    member: cut(filter.member || filter.dimension, 200),
    operator: cut(filter.operator, 32),
  };
  return shape.member || shape.operator ? shape : undefined;
}

function querySummary(query) {

  if (!query || typeof query !== "object" || Array.isArray(query)) return undefined;
  return {
    measures: names(query.measures, 100),
    dimensions: names(query.dimensions, 100),

    time_dimensions: (Array.isArray(query.timeDimensions) ? query.timeDimensions : [])
      .slice(0, 20)
      .map((t) => ({
        dimension: cut(t && t.dimension, 200),
        granularity: cut(t && t.granularity, 32),
      })),
    filters: (Array.isArray(query.filters) ? query.filters : [])
      .slice(0, 50)
      .map(filterShape)
      .filter(Boolean),
    limit: Number.isInteger(query.limit) && query.limit >= 0 ? query.limit : undefined,
  };
}

function redact(message, params) {
  const p = params && typeof params === "object" ? params : {};
  const context = p.securityContext && typeof p.securityContext === "object" ? p.securityContext : {};
  const reqId = cut(p.requestId, 64);
  const rawTenant = context.tenant;
  const tenant = rawTenant
    ? TENANT.test(rawTenant)
      ? rawTenant
      : undefined
    : (reqId && requestTenants.get(reqId)) || undefined;
  return {
    at: new Date().toISOString(),
    level: p.error ? "error" : p.warning ? "warn" : "info",
    message: String(message).slice(0, 100),
    request_id: reqId,
    duration_ms: Number.isFinite(p.duration) && p.duration >= 0 ? Math.round(p.duration) : undefined,

    queue_ms:
      Number.isFinite(p.timeInQueue) && p.timeInQueue >= 0 ? Math.round(p.timeInQueue) : undefined,
    queue_size:
      Number.isFinite(p.queueSize) && p.queueSize >= 0 ? Math.round(p.queueSize) : undefined,
    api_type: cut(p.apiType, 32),
    tenant,
    model: HEX64.test(context.model || "") ? context.model : undefined,
    error: text(p.error),
    warning: text(p.warning),
    query: querySummary(p.query),
  };
}




function stdoutParams(message, params) {
  const p = params && typeof params === "object" ? params : {};
  const event = redact(message, p);
  const path = typeof p.path === "string" ? cut(p.path.split("?")[0], 200) : undefined;
  return {

    timestamp: event.at,
    requestId: event.request_id,
    duration: event.duration_ms,
    apiType: event.api_type,
    tenant: event.tenant,
    model: event.model,
    method: cut(p.method, 16),
    path,
    status: Number.isInteger(p.status) ? p.status : undefined,
    error: p.error ? event.error || "error" : undefined,
    warning: p.warning ? event.warning || "warning" : undefined,
    query: event.query,
  };
}

const buffer = [];
let dropped = 0;
let timer = null;
let lastFailure = 0;

function schedule() {
  if (timer) return;
  timer = setTimeout(flush, FLUSH_MS);
  if (timer.unref) timer.unref();
}

async function flush() {
  clearTimeout(timer);
  timer = null;
  const url = process.env.SHUZI_MODEL_API_URL;
  if (!url || (!buffer.length && !dropped)) return;
  const events = buffer.splice(0, 500);
  const lost = dropped;
  dropped = 0;
  try {
    const response = await fetch(`${url}/internal/cube/logs`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Cube-Model-Secret": process.env.CUBEJS_API_SECRET,
      },
      body: JSON.stringify({ instance: INSTANCE, dropped: lost, events }),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {

    if (Date.now() - lastFailure > 60000) {
      lastFailure = Date.now();
      console.error(`engine log forwarding failed: ${error.message}`);
    }
  }
  if (buffer.length) schedule();
}

function enqueue(event) {
  if (buffer.length >= BUFFER_LIMIT) {
    buffer.shift();
    dropped += 1;
  }
  buffer.push(event);

  if (buffer.length >= BATCH || event.message === "Queue storage error") flush();
  else schedule();
}

let cubeLogger;
function standardLogger() {
  if (!cubeLogger) {
    try {

      const core = require(require.resolve("@cubejs-backend/server-core", {
        paths: [process.cwd()],
      }));


      const production = process.env.NODE_ENV === "production";
      cubeLogger = core.createLogger(
        production,
        process.env.CUBEJS_LOG_LEVEL || (production ? "warn" : undefined),
      );
    } catch {
      cubeLogger = (message, params) => {
        if (params && (params.error || params.warning))
          console.log(JSON.stringify({ message, error: text(params.error), warning: text(params.warning) }));
      };
    }
  }
  return cubeLogger;
}

function logger(message, params) {
  try {
    rememberTenant(params);
  } catch {

  }
  let line;
  try {
    line = stdoutParams(message, params);
  } catch {

    line = {};
  }
  standardLogger()(message, line);
  try {
    const owner = waitingFor(message, params);
    if (owner) enqueue({ ...redact(message, params), waiting_for: owner });
    else if (FORWARD.has(message)) enqueue(redact(message, params));
  } catch {

  }
}


async function scheduledRefreshContexts() {
  return backend.get("/internal/cube/refresh-contexts");
}

async function dataSchemaFiles(context) {
  const model = await fetchModel(modelKey(context));
  const content = isSql(context) ? sqlOnlyViews(model) : model;
  return [{ fileName: "published.yml", content: JSON.stringify(content) }];
}

module.exports = {
  logger,
  driverFactory,
  dialectFactory,
  scheduledRefreshContexts,
  contextToGroups: policyGroups,


  allowNodeRequire: false,

  contextToAppId: (context) =>
    `${orchestratorId(context)}_${modelKey(context)}${isSql(context) ? "_sql" : ""}`,
  schemaVersion: modelKey,

  compilerCacheSize: Number(process.env.CUBEJS_COMPILER_CACHE_SIZE) || 100,

  contextToOrchestratorId: orchestratorId,



  preAggregationsSchema: (context) =>
    `p_${createHash("sha256").update(orchestratorId(context)).digest("hex").slice(0, 32)}`,
  repositoryFactory: (context) => ({ dataSchemaFiles: () => dataSchemaFiles(context) }),
  checkSqlAuth,
  queryRewrite: async (query, context) => {
    modelKey(context);
    if (isSql(context)) await sqlSession(context);
    await guardFields(context, query);
    const rows = await rowFilter(context, query);
    return {
      ...query,
      filters: [
        ...(query.filters || []),
        ...(await pinnedSnapshots(context, query, rows)),
        ...rows,
      ],
    };
  },
};


Object.defineProperty(module.exports, "_redact", { value: redact, enumerable: false });
