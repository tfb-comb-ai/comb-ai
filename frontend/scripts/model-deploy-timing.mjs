







import assert from "node:assert/strict";

const apiBase = process.env.API_BASE || "http://127.0.0.1:8000";
const token = process.env.SHUZI_TOKEN;
if (!token) {
  console.error("需要 SHUZI_TOKEN（平台管理员的个人访问令牌）");
  process.exit(2);
}
const ONE = Number(process.env.ONE ?? 5);
const TWO = Number(process.env.TWO ?? 3);
const tag = Math.random().toString(36).slice(2, 8);
const SALES = `tm_sales_${tag}`;
const FIN = `tm_fin_${tag}`;
const OTHER = `tm_other_${tag}`;
const CONFIRM = new URLSearchParams({ recycle: "false", confirmation: "确认删除" });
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
  assert.ok(res.status < 300, `${method} ${path} → ${res.status}\n${JSON.stringify(res.body)}`);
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

const space = await call("POST", "/spaces", { kind: "team", name: `测量-模型部署-${tag}` });
const sid = space.id;
const code = `/spaces/${sid}/code`;
const deployments = () => call("GET", `${code}/environments/production/deployments`);

async function waitDone(sinceId) {
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    const [latest] = await deployments();
    if (
      latest &&
      latest.id !== sinceId &&
      !["queued", "running", "pending"].includes(latest.status)
    )
      return latest;
    await sleep(1000);
  }
  assert.fail("部署超时");
}

async function publish(note, edits) {
  const before = (await deployments())[0];
  const draft = await call("POST", `${code}/draft`);
  for (const [kind, c, definition, extra] of edits) {
    const current = await raw("GET", `${code}/resources/${kind}/${encodeURIComponent(c)}`);
    await call("PUT", `${code}/changes/${draft.id}/resources/${kind}/${encodeURIComponent(c)}`, {
      definition,
      base: current.status === 200 ? current.body.files : {},
      ...extra,
    });
  }
  const result = await call("POST", `${code}/changes/${draft.id}/publish`, { note });
  assert.equal(result.state, "published", JSON.stringify(result.blockers));
  const done = await waitDone(before?.id);
  assert.equal(done.status, "succeeded", done.error);
  return call("GET", `${code}/deployments/${done.id}`);
}

const rows = [];
const PHASES = ["queued", "compile", "build", "wait_builds", "replicas", "models", "switch"];
function record(label, detail) {
  const total = (Date.parse(detail.finished_at) - Date.parse(detail.created_at)) / 1000;
  const row = { label, total, cube: detail.model_compile };
  for (const p of PHASES) row[p] = detail.timings[p] ?? null;
  rows.push(row);
  const cells = PHASES.map((p) =>
    row[p] ? `${p} ${row[p].wall ?? "-"}s(干活 ${row[p].work}s)` : `${p} -`,
  );
  console.log(
    `${label}: 总 ${total.toFixed(1)}s | ${cells.join(" | ")} | Cube 编译 ${JSON.stringify(row.cube)}`,
  );
}
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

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
  const dataset = {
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
  };
  record(
    "初始（含数据集构建）",
    await publish("测量：初始", [
      ["dataset", SALES, dataset, {}],
      ["model", FIN, { ...model(FIN, "财务"), space_id: sid }, {}],
      ["model", OTHER, { ...model(OTHER, "其他"), space_id: sid }, {}],
    ]),
  );
  for (let i = 1; i <= ONE; i++)
    record(
      `只改一个模型 #${i}`,
      await publish(`测量：改财务 ${i}`, [
        ["model", FIN, { ...model(FIN, `财务 ${i}`), space_id: sid }, {}],
      ]),
    );
  for (let i = 1; i <= TWO; i++)
    record(
      `同时改两个模型 #${i}`,
      await publish(`测量：改两个 ${i}`, [
        ["model", FIN, { ...model(FIN, `财务 双${i}`), space_id: sid }, {}],
        ["model", OTHER, { ...model(OTHER, `其他 双${i}`), space_id: sid }, {}],
      ]),
    );

  console.log("\n中位数（wall 秒）：");
  for (const prefix of ["只改一个模型", "同时改两个模型"]) {
    const group = rows.filter((r) => r.label.startsWith(prefix));
    const parts = PHASES.map((p) => `${p} ${median(group.map((r) => r[p]?.wall ?? 0))}`);
    const compiles = group.flatMap((r) => Object.values(r.cube));
    console.log(
      `${prefix}（n=${group.length}）：总 ${median(group.map((r) => r.total))} | ${parts.join(" | ")} | ` +
        `单个模型 Cube 编译中位 ${median(compiles)}、最大 ${compiles.length ? Math.max(...compiles) : "-"}（复用编译结果的不调 Cube，不计）`,
    );
  }
} finally {
  try {
    const last = (await deployments())[0];
    const draft = await call("POST", `${code}/draft`);
    for (const [kind, c] of [
      ["model", FIN],
      ["model", OTHER],
      ["dataset", SALES],
    ]) {
      const doc = await raw("GET", `${code}/changes/${draft.id}/resources/${kind}/${c}`);
      if (doc.status === 200)
        await call("DELETE", `${code}/changes/${draft.id}/resources/${kind}/${c}`, {
          base: doc.body.files,
        });
    }
    await call("POST", `${code}/changes/${draft.id}/publish`, { note: "测量：清理" });
    await waitDone(last?.id);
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
    console.log(`已清理空间 ${sid}`);
  } catch (error) {
    console.error(`清理空间 ${sid}（${space.name}）没做完，请手工删除：${error.message}`);
  }
}
