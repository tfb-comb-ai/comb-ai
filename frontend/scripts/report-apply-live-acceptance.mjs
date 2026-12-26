













import assert from "node:assert/strict";

import { reportIdOf } from "./code-fixtures.mjs";

const apiBase = process.env.API_BASE || "http://127.0.0.1:8000";

const token = process.env.SHUZI_TOKEN;
if (!token) {
  console.error("需要 SHUZI_TOKEN（平台管理员的个人访问令牌）");
  process.exit(2);
}
const tag = Math.random().toString(36).slice(2, 8);
const SALES = `acc_sales_${tag}`;
const FIN = `acc_fin_${tag}`;
const OTHER = `acc_other_${tag}`;
const CONFIRM = new URLSearchParams({ recycle: "false", confirmation: "确认删除" });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function raw(method, path, body) {
  const res = await fetch(`${apiBase}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function call(method, path, body) {
  const res = await raw(method, path, body);
  assert.ok(
    res.status < 300,
    `${method} ${path} → ${res.status}\n${JSON.stringify(res.body).slice(0, 600)}`,
  );
  return res.body;
}

const model = (id, name) => ({
  id,
  name,
  native: {
    cubes: [
      {
        name: "days",
        dimensions: [
          { name: "date_key", sql: '"date_key"', type: "string", primary_key: true },
          { name: "year", sql: '"year"', type: "number" },
        ],
        measures: [{ name: "n", type: "count" }],
      },
    ],
    views: [{ name: "calendar", cubes: [{ join_path: "days", includes: ["n", "year"] }] }],
  },
  bindings: { days: { collection_id: SALES, definition_revision: 1, table_id: "days" } },
});
const chart = (modelId) => ({
  kind: "chart",
  binding: {
    kind: "cube",
    model: {
      id: modelId,
      name: modelId,
      semantic_revision: "r",
      views: ["calendar"],
      release_id: "rel",
      artifact_id: "art",
      members: [],
    },
    view_name: "calendar",
  },
  config: {
    tableName: `${modelId}__calendar`,
    metricQuery: {
      exploreName: `${modelId}__calendar`,
      limit: 500,

      dimensions: ["calendar_year"],
      metrics: ["calendar_n"],
    },
    chartConfig: { type: "table" },
  },
});

const space = await call("POST", "/spaces", { kind: "team", name: `验收-保存即生效-${tag}` });
const sid = space.id;
const code = `/spaces/${sid}/code`;
const results = [];
const note = (line) => {
  results.push(line);
  log("✓", line);
};

async function waitLive(label, sinceId = null) {
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    const [latest] = await call("GET", `${code}/environments/production/deployments`);
    if (latest && latest.id !== sinceId && !["queued", "running"].includes(latest.status)) {
      assert.equal(latest.status, "succeeded", `${label}：${latest.error}`);
      return latest;
    }
    await sleep(1500);
  }
  assert.fail(`${label}：部署超时`);
}
const resource = (kind, c) => call("GET", `${code}/resources/${kind}/${encodeURIComponent(c)}`);
const libraryName = async (kind, c) =>
  (await call("GET", `/spaces/${sid}/files/${reportIdOf(sid, kind, c)}?published=true`)).name;
const saveItem = async (c, name, modelId) => ({
  kind: "chart",
  code: c,
  op: "save",
  definition: chart(modelId),
  name,
  base: (await resource("chart", c)).files,
});
const apply = (items, key = crypto.randomUUID()) =>
  raw("POST", `${code}/apply`, { idempotency_key: key, items });

try {

  await call("PUT", `${code}/settings`, {
    required_approvals: 0,
    require_code_owner_review: false,
    allow_self_approval: true,
  });
  const env = (await call("GET", `${code}/environments`))[0];
  await call("PUT", `${code}/environments/production`, {
    auto_deploy: true,
    row_policies: { [FIN]: { unrestricted: true }, [OTHER]: { unrestricted: true } },
    expected_revision: env.revision,
  });
  const draft = await call("POST", `${code}/draft`);
  const put = (kind, c, definition, name) =>
    call("PUT", `${code}/changes/${draft.id}/resources/${kind}/${encodeURIComponent(c)}`, {
      definition,
      base: {},
      ...(name ? { name, directory: c } : {}),
    });
  await put("dataset", SALES, {
    id: SALES,
    name: "销售",
    space_id: sid,
    tables: [
      {
        id: "days",
        name: "日期",
        source: { kind: "date_table", start: "2026-01-01", end: "2026-01-03" },
        grain: ["date_key"],
        storage_mode: "materialized",
        columns: [
          { column: "date_key", type: "date", nullable: false },
          { column: "year", type: "integer", nullable: false },
        ],
      },
    ],
  });
  await put("model", FIN, { ...model(FIN, "财务"), space_id: sid });
  await put("model", OTHER, { ...model(OTHER, "其他"), space_id: sid });
  await put("chart", "alpha", chart(FIN), "甲");
  await put("chart", "beta", chart(OTHER), "乙");
  await put(
    "dashboard",
    "board",
    { kind: "dashboard", binding: null, config: { tiles: [] } },
    "看板",
  );
  const published = await call("POST", `${code}/changes/${draft.id}/publish`, {
    note: "验收：初始内容",
  });
  assert.equal(published.state, "published", JSON.stringify(published.blockers));
  const first = await waitLive("初始部署");
  const repo = await call("GET", code);
  assert.ok(repo.apply_ready, repo.apply_blocked_reason);
  note(`初始部署上线，空间可以直接应用（部署 ${first.id.slice(0, 8)}）`);


  let started = Date.now();
  let res = await apply([await saveItem("alpha", "甲·改一", FIN)]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.state, "applied", res.body.error);
  const seen = await libraryName("chart", "alpha");
  const elapsed = Date.now() - started;
  assert.equal(seen, "甲·改一");
  assert.ok(elapsed < 3000, `应用到报表库可见用了 ${elapsed} ms`);
  assert.ok(res.body.environment_commit, "环境空闲时 environment_commit 应跟上");
  note(`改甲：${elapsed} ms 后报表库已是新名字（含读回），environment_commit 跟上`);


  const key = crypto.randomUUID();
  const item = await saveItem("alpha", "甲·改二", FIN);
  const three = await Promise.all([apply([item], key), apply([item], key), apply([item], key)]);
  assert.ok(
    three.every((r) => r.status === 200),
    JSON.stringify(three.map((r) => r.body)),
  );
  assert.equal(new Set(three.map((r) => r.body.id)).size, 1, "三次应当是同一条记录");
  const activity = await call("GET", `${code}/activity?kind=chart&code=alpha&limit=50`);
  assert.equal(
    activity.filter((a) => a.type === "apply" && a.apply.id === three[0].body.id).length,
    1,
  );
  note("同一个键连发三次：同一条应用记录，活动记录里一条");


  const draft2 = await call("POST", `${code}/draft`);
  const fin = await resource("model", FIN);
  await call("PUT", `${code}/changes/${draft2.id}/resources/model/${FIN}`, {
    definition: { ...fin.definition, name: "财务·二" },
    base: fin.files,
  });
  const before = (await call("GET", `${code}/environments/production/deployments`))[0];
  const pub2 = await call("POST", `${code}/changes/${draft2.id}/publish`, {
    note: "验收：改财务模型",
  });
  assert.equal(pub2.state, "published", JSON.stringify(pub2.blockers));
  res = await apply([await saveItem("alpha", "甲·上线中", FIN)]);
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.error.code, "MODEL_DEPLOYING");
  started = Date.now();
  res = await apply([await saveItem("beta", "乙·上线中改", OTHER)]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.state, "applied", res.body.error);
  const betaApply = res.body.id;
  note(
    `财务模型上线中：改甲 → MODEL_DEPLOYING；改乙 → ${Date.now() - started} ms 生效` +
      `（environment_commit ${res.body.environment_commit ? "跟上" : "为空：等这次部署带上"}）`,
  );
  await waitLive("模型改动上线", before?.id);
  assert.equal(await libraryName("chart", "beta"), "乙·上线中改", "模型上线后乙被盖回去了");
  assert.equal(await libraryName("chart", "alpha"), "甲·改二");
  note("模型上线后：乙仍是上线中改的那一版，甲没被改");


  const draft3 = await call("POST", `${code}/draft`);
  const fin2 = await resource("model", FIN);
  await call("PUT", `${code}/changes/${draft3.id}/resources/model/${FIN}`, {
    definition: { ...fin2.definition, name: "财务·三" },
    base: fin2.files,
  });
  const alpha = await resource("chart", "alpha");
  await call("PUT", `${code}/changes/${draft3.id}/resources/chart/alpha`, {
    definition: chart(FIN),
    name: "甲·跟模型",
    base: alpha.files,
  });
  const mine = await call("GET", `${code}/draft`);
  assert.ok(mine.items.some((i) => i.kind === "chart" && i.code === "alpha"));

  res = await apply([await saveItem("alpha", "甲·绕过草稿", FIN)]);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "DRAFT_HAS_CHANGES");
  const before3 = (await call("GET", `${code}/environments/production/deployments`))[0];
  const pub3 = await call("POST", `${code}/changes/${draft3.id}/publish`, {
    note: "验收：模型和甲一起",
  });
  assert.equal(pub3.state, "published", JSON.stringify(pub3.blockers));
  await waitLive("模型和甲一起上线", before3?.id);
  assert.equal(await libraryName("chart", "alpha"), "甲·跟模型");
  assert.equal((await resource("model", FIN)).definition.name, "财务·三");
  note("草稿里改模型 + 甲跟模型一起发布：一起上线；草稿里有甲时直接应用被 DRAFT_HAS_CHANGES 拦下");


  const undone = await call("POST", `${code}/applies/${betaApply}/revert`, {
    discard_draft: false,
  });
  assert.equal(undone.record.state, "applied", undone.record.error);
  assert.deepEqual(undone.skipped, []);
  assert.equal(await libraryName("chart", "beta"), "乙");
  const timeline = await call("GET", `${code}/activity?limit=50`);
  const types = new Set(timeline.map((a) => a.type));
  assert.ok(types.has("apply") && types.has("publish"));
  note(`撤销乙的应用：乙恢复成“乙”；活动记录 ${timeline.length} 条，应用和发布都在`);

  const draftData = await call("POST", `${code}/draft`);
  const sales = await resource("dataset", SALES);
  const widened = JSON.parse(JSON.stringify(sales.definition));
  widened.tables[0].source.end = "2026-01-09";
  await call("PUT", `${code}/changes/${draftData.id}/resources/dataset/${SALES}`, {
    definition: widened,
    base: sales.files,
  });
  const beforeData = (await call("GET", `${code}/environments/production/deployments`))[0];
  const pubData = await call("POST", `${code}/changes/${draftData.id}/publish`, {
    note: "验收：改数据集（要构建）",
  });
  assert.equal(pubData.state, "published", JSON.stringify(pubData.blockers));
  let building = null;
  for (let i = 0; i < 40 && !building; i++) {
    const [d] = await call("GET", `${code}/environments/production/deployments`);
    if (d && d.id !== beforeData?.id && ["build", "wait_builds"].includes(d.phase)) building = d;
    else await sleep(250);
  }
  started = Date.now();
  res = await apply([await saveItem("beta", "乙·构建中改", OTHER)]);
  const took = Date.now() - started;
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.state, "applied", res.body.error);
  assert.equal(await libraryName("chart", "beta"), "乙·构建中改");
  const [during] = await call("GET", `${code}/environments/production/deployments`);
  if (building && ["queued", "running"].includes(during.status)) {
    assert.ok(took < 3000, `构建中应用一张图表用了 ${took} ms`);
    note(
      `数据集构建中（部署 ${building.id.slice(0, 8)} 在 ${building.phase}）：改乙 ${took} ms 生效，不用等构建`,
    );
  } else log("⚠ 构建太快，没赶上构建中的窗口（这一步没验到）");
  await waitLive("数据集改动上线", beforeData?.id);
  assert.equal(await libraryName("chart", "beta"), "乙·构建中改", "构建上线后乙被盖回去了");
  note("数据集上线后：乙仍是构建中改的那一版");

  console.log("\n✅ report-apply-live-acceptance 通过\n" + results.map((r) => "- " + r).join("\n"));
} finally {

  try {
    const last = (await call("GET", `${code}/environments/production/deployments`))[0];
    const draft = await call("POST", `${code}/draft`);
    for (const [kind, ident] of [
      ["dashboard", "board"],
      ["chart", "alpha"],
      ["chart", "beta"],
      ["model", FIN],
      ["model", OTHER],
      ["dataset", SALES],
    ]) {
      const doc = await raw("GET", `${code}/changes/${draft.id}/resources/${kind}/${ident}`);
      if (doc.status !== 200) continue;
      await call("DELETE", `${code}/changes/${draft.id}/resources/${kind}/${ident}`, {
        base: doc.body.files,
      });
    }
    await call("POST", `${code}/changes/${draft.id}/publish`, { note: "验收：清理" });
    await waitLive("清理部署", last?.id);

    const trash = await call("GET", `/spaces/${sid}/files?trash=true`);
    for (const f of trash.items ?? trash)
      await call("DELETE", `/spaces/${sid}/files/${f.id}?${CONFIRM}`, {
        expected_revision: f.revision,
      });
    for (const item of await call("GET", "/recycle"))
      if (item.space_id === sid) await call("DELETE", `/recycle/${item.id}?${CONFIRM}`);
    const archived = await call("PATCH", `/spaces/${sid}`, {
      expected_revision: space.revision,
      archived: true,
    });
    await call("DELETE", `/spaces/${sid}`, {
      expected_revision: archived.revision,
      confirmation_name: archived.name,
    });
    log(`已清理空间 ${sid}`);
  } catch (error) {
    console.error(`清理空间 ${sid}（${space.name}）没做完，请手工删除：${error.message}`);
  }
}
