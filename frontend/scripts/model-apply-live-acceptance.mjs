
















import assert from "node:assert/strict";

const apiBase = process.env.API_BASE || "http://127.0.0.1:8000";
const token = process.env.SHUZI_TOKEN;
if (!token) {
  console.error("需要 SHUZI_TOKEN（平台管理员的个人访问令牌）");
  process.exit(2);
}
const tag = Math.random().toString(36).slice(2, 8);
const SALES = `mac_sales_${tag}`;
const FIN = `mac_fin_${tag}`;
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

const model = (includes, measures = [{ name: "n", type: "count" }]) => ({
  id: FIN,
  name: "财务",
  native: {
    cubes: [
      {
        name: "days",
        dimensions: [
          { name: "date_key", sql: '"date_key"', type: "string", primary_key: true },
          { name: "year", sql: '"year"', type: "number" },
        ],
        measures,
      },
    ],
    views: [{ name: "calendar", cubes: [{ join_path: "days", includes }] }],
  },
  bindings: { days: { collection_id: SALES, definition_revision: 1, table_id: "days" } },
});
const chart = (dimensions, metrics) => ({
  kind: "chart",
  binding: {
    kind: "cube",
    model: {
      id: FIN,
      name: FIN,
      semantic_revision: "r",
      views: ["calendar"],
      release_id: "rel",
      artifact_id: "art",
      members: [],
    },
    view_name: "calendar",
  },
  config: {
    tableName: `${FIN}__calendar`,
    metricQuery: { exploreName: `${FIN}__calendar`, limit: 500, dimensions, metrics },
    chartConfig: { type: "table" },
  },
});

const results = [];
const note = (line) => {
  results.push(line);
  log("✓", line);
};
const spaces = [];

async function newSpace(name) {
  const space = await call("POST", "/spaces", { kind: "team", name: `${name}-${tag}` });
  spaces.push(space);
  const code = `/spaces/${space.id}/code`;
  await call("PUT", `${code}/settings`, {
    required_approvals: 0,
    require_code_owner_review: false,
    allow_self_approval: true,
  });
  return { space, code };
}
async function followMain(code, rowPolicies = {}) {
  const env = (await call("GET", `${code}/environments`))[0];
  await call("PUT", `${code}/environments/production`, {
    auto_deploy: true,
    row_policies: rowPolicies,
    expected_revision: env.revision,
  });
}
async function waitLive(code, label, sinceId = null) {
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    const [latest] = await call("GET", `${code}/environments/production/deployments`);
    if (
      latest &&
      latest.id !== sinceId &&
      !["queued", "running", "pending"].includes(latest.status)
    ) {
      assert.equal(latest.status, "succeeded", `${label}：${latest.error}`);
      return latest;
    }
    await sleep(1000);
  }
  assert.fail(`${label}：部署超时`);
}
async function waitApplied(code, id, label) {
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    const record = await call("GET", `${code}/applies/${id}`);
    if (!["checked", "queued", "building"].includes(record.state)) {
      assert.equal(record.state, "applied", `${label}：${record.error}`);
      return record;
    }
    await sleep(500);
  }
  assert.fail(`${label}：应用超时`);
}
const resource = (code, kind, c) =>
  call("GET", `${code}/resources/${kind}/${encodeURIComponent(c)}`);
const modelItem = async (code, definition) => ({
  kind: "model",
  code: FIN,
  op: "save",
  definition,
  base: (await resource(code, "model", FIN)).files,
});
const check = (code, item) => call("POST", `${code}/apply/check`, { items: [item] });
const applyModel = (code, item, checkId) =>
  raw("POST", `${code}/apply`, {
    idempotency_key: crypto.randomUUID(),
    items: [item],
    check_id: checkId,
  });

let A;
try {

  A = await newSpace("验收-模型应用A");
  await followMain(A.code, { [FIN]: { unrestricted: true } });
  const draft = await call("POST", `${A.code}/draft`);
  const put = (kind, c, definition, name) =>
    call("PUT", `${A.code}/changes/${draft.id}/resources/${kind}/${encodeURIComponent(c)}`, {
      definition,
      base: {},
      ...(name ? { name, directory: c } : {}),
    });
  await put("dataset", SALES, {
    id: SALES,
    name: "销售",
    space_id: A.space.id,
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
  await put("model", FIN, { ...model(["n", "year"]), space_id: A.space.id });
  await put("chart", "alpha", chart([`calendar_year`], [`calendar_n`]), "甲");
  const published = await call("POST", `${A.code}/changes/${draft.id}/publish`, {
    note: "验收：初始内容",
  });
  assert.equal(published.state, "published", JSON.stringify(published.blockers));
  await waitLive(A.code, "初始部署");
  const repo = await call("GET", A.code);
  assert.ok(repo.model_apply_ready, repo.apply_blocked_reason);
  note("空间 A 上线，能直接应用模型");


  const withN2 = model(
    ["n", "n2", "year"],
    [
      { name: "n", type: "count" },
      { name: "n2", type: "count" },
    ],
  );
  let item = await modelItem(A.code, { ...withN2, space_id: A.space.id });
  let started = Date.now();
  const checked = await check(A.code, item);
  const checkMs = Date.now() - started;
  assert.deepEqual(checked.blockers, [], JSON.stringify(checked.blockers));
  let res = await applyModel(A.code, item, checked.check_id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const first = res.body;
  assert.equal(first.state, "queued");
  await waitApplied(A.code, first.id, "加度量");
  const elapsed = Date.now() - started;
  note(`改模型：检查 ${checkMs} ms，点“应用”到已生效 ${(elapsed / 1000).toFixed(1)} 秒`);
  assert.ok(elapsed <= 15_000, `没有排队时应在 15 秒内生效，实际 ${elapsed} ms`);


  if (process.env.CRASH_SCHEDULER_PID) {
    const withN9 = model(
      ["n", "n2", "n9", "year"],
      [...withN2.native.cubes[0].measures, { name: "n9", type: "count" }],
    );
    const crashItem = await modelItem(A.code, { ...withN9, space_id: A.space.id });
    const deploymentsBefore = await call("GET", `${A.code}/environments/production/deployments`);
    res = await applyModel(A.code, crashItem, (await check(A.code, crashItem)).check_id);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const crashing = res.body;
    for (let i = 0; i < 100; i++) {
      if ((await call("GET", `${A.code}/applies/${crashing.id}`)).state === "building") break;
      await sleep(100);
    }
    process.kill(Number(process.env.CRASH_SCHEDULER_PID), "SIGKILL");
    log("已 SIGKILL 调度器", process.env.CRASH_SCHEDULER_PID);
    const landed = await waitApplied(A.code, crashing.id, "调度器重启后");
    const deploymentsAfter = await call("GET", `${A.code}/environments/production/deployments`);
    const fresh = deploymentsAfter.filter((d) => !deploymentsBefore.some((b) => b.id === d.id));
    assert.deepEqual(
      fresh.map((d) => d.id),
      [crashing.deployment_id],
      "只有这次应用的那一单部署",
    );
    const repoNow = await call("GET", A.code);
    const envNow = (await call("GET", `${A.code}/environments`))[0];
    assert.equal(repoNow.head, landed.candidate_commit);
    assert.equal(envNow.deployed_commit, landed.candidate_commit);
    note("应用编译中调度器被 SIGKILL：重启后照样生效，只有一单部署，主线 = 环境 = 候选提交");
  }


  const noYear = await modelItem(A.code, {
    ...model(["n", "n2"], withN2.native.cubes[0].measures),
    space_id: A.space.id,
  });
  const blocked = await check(A.code, noYear);
  assert.ok(
    blocked.blockers.some((b) => b.kind === "breaks_reports"),
    JSON.stringify(blocked),
  );
  assert.ok(
    blocked.broken.some(
      (r) => r.same_space && r.name === "甲" && r.fields.includes("calendar_year"),
    ),
    JSON.stringify(blocked.broken),
  );
  res = await applyModel(A.code, noYear, blocked.check_id);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "APPLY_BLOCKED");
  note("去掉甲在用的 year：检查列出甲和字段，应用 409 APPLY_BLOCKED");


  const withN3 = model(
    ["n", "n2", "n3", "year"],
    [...withN2.native.cubes[0].measures, { name: "n3", type: "count" }],
  );
  item = await modelItem(A.code, { ...withN3, space_id: A.space.id });
  const third = await check(A.code, item);

  const draftA = await call("POST", `${A.code}/draft`);
  const dataset = await resource(A.code, "dataset", SALES);
  await call("PUT", `${A.code}/changes/${draftA.id}/resources/dataset/${SALES}`, {
    definition: { ...dataset.definition, name: "销售·草稿" },
    base: dataset.files,
  });
  const alphaItem = {
    kind: "chart",
    code: "alpha",
    op: "save",
    definition: chart([`calendar_year`], [`calendar_n`]),
    name: "甲·在途",
    base: (await resource(A.code, "chart", "alpha")).files,
  };
  res = await applyModel(A.code, item, third.check_id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const inflight = res.body;
  const [publishWhile, alphaWhile] = await Promise.all([
    raw("POST", `${A.code}/changes/${draftA.id}/publish`, { note: "" }),
    raw("POST", `${A.code}/apply`, { idempotency_key: crypto.randomUUID(), items: [alphaItem] }),
  ]);
  const stillFlying = ["queued", "building"].includes(
    (await call("GET", `${A.code}/applies/${inflight.id}`)).state,
  );
  if (stillFlying) {
    assert.equal(publishWhile.status, 409, JSON.stringify(publishWhile.body));
    assert.equal(publishWhile.body.error.code, "APPLY_IN_FLIGHT");
    assert.equal(alphaWhile.status, 409, JSON.stringify(alphaWhile.body));
    assert.equal(alphaWhile.body.error.code, "MODEL_DEPLOYING");
    note("在途时：发布草稿 409 APPLY_IN_FLIGHT，改甲（用这个模型）409 MODEL_DEPLOYING");
  } else log("⚠ 应用上线太快，没赶上在途窗口（这一步没验到）");
  await waitApplied(A.code, inflight.id, "加 n3");
  res = await raw("POST", `${A.code}/apply`, {
    idempotency_key: crypto.randomUUID(),
    items: [
      { ...alphaItem, name: "甲·之后", base: (await resource(A.code, "chart", "alpha")).files },
    ],
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.state, "applied", res.body.error);
  const before = (await call("GET", `${A.code}/environments/production/deployments`))[0];
  const publishAfter = await call("POST", `${A.code}/changes/${draftA.id}/publish`, { note: "" });
  assert.equal(publishAfter.state, "published", JSON.stringify(publishAfter.blockers));
  await waitLive(A.code, "草稿发布", before?.id);
  note("上线后：甲能改、草稿能发布");


  const undo = await call("POST", `${A.code}/applies/${inflight.id}/revert`, {
    discard_draft: false,
  });
  assert.ok(["queued", "building"].includes(undo.record.state), JSON.stringify(undo.record));
  await waitApplied(A.code, undo.record.id, "撤销");
  const after = await resource(A.code, "model", FIN);
  const names = after.definition.native.cubes[0].measures.map((m) => m.name);
  assert.ok(!names.includes("n3") && names.includes("n2"), names.join(","));
  note(`撤销模型应用：排队上线后恢复（度量 ${names.join("、")}）`);
  console.log("\n✅ model-apply-live-acceptance 通过\n" + results.map((r) => "- " + r).join("\n"));
} finally {
  for (const space of [...spaces].reverse()) {
    const code = `/spaces/${space.id}/code`;
    try {
      const last = (await call("GET", `${code}/environments/production/deployments`))[0];
      const draft = await call("POST", `${code}/draft`);
      let any = false;
      for (const [kind, ident] of [
        ["chart", "alpha"],
        ["model", FIN],
        ["dataset", SALES],
      ]) {
        const doc = await raw("GET", `${code}/changes/${draft.id}/resources/${kind}/${ident}`);
        if (doc.status !== 200) continue;
        any = true;
        await call("DELETE", `${code}/changes/${draft.id}/resources/${kind}/${ident}`, {
          base: doc.body.files,
        });
      }
      if (any) {
        await call("POST", `${code}/changes/${draft.id}/publish`, { note: "验收：清理" });
        await waitLive(code, "清理部署", last?.id);
      }

      const trash = await call("GET", `/spaces/${space.id}/files?trash=true`);
      for (const f of trash.items ?? trash)
        await call("DELETE", `/spaces/${space.id}/files/${f.id}?${CONFIRM}`, {
          expected_revision: f.revision,
        });
      for (const entry of await call("GET", "/recycle"))
        if (entry.space_id === space.id) await call("DELETE", `/recycle/${entry.id}?${CONFIRM}`);
      const archived = await call("PATCH", `/spaces/${space.id}`, {
        expected_revision: space.revision,
        archived: true,
      });
      await call("DELETE", `/spaces/${space.id}`, {
        expected_revision: archived.revision,
        confirmation_name: archived.name,
      });
      log(`已清理空间 ${space.id}`);
    } catch (error) {
      console.error(`清理空间 ${space.id}（${space.name}）没做完，请手工删除：${error.message}`);
    }
  }
}
