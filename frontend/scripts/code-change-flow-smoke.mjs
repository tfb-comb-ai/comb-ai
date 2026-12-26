

















import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const apiBase = process.env.API_BASE || "http://127.0.0.1:8000";
const shots = process.env.SHOT_DIR;
const tag = Math.random().toString(36).slice(2, 8);
const SALES = `smoke_sales_${tag}`;
const FINANCE = `smoke_finance_${tag}`;
const CLEAN = `smoke_clean_${tag}`;
const FLOW = `smoke_flow_${tag}`;
const CONFIRM = new URLSearchParams({ recycle: "false", confirmation: "确认删除" });

const call = async (method, path, body, ok = [200, 201, 202, 204]) => {
  const res = await fetch(`${apiBase}/api/v1${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  assert.ok(
    ok.includes(res.status),
    `${method} ${path} → HTTP ${res.status}\n${text.slice(0, 600)}`,
  );
  return text ? JSON.parse(text) : null;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitDeployment(code, label) {
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const history = await call("GET", `${code}/environments/production/deployments`);
    if (history[0] && !["queued", "running"].includes(history[0].status)) {
      assert.equal(history[0].status, "succeeded", `${label}：${history[0].error}`);
      return;
    }
    await sleep(2000);
  }
  assert.fail(`${label}：部署超时`);
}

async function ship(code, title, resources) {
  const change = (await call("POST", `${code}/changes`, { title })).id;
  for (const [kind, ident, definition] of resources)
    await call("PUT", `${code}/changes/${change}/resources/${kind}/${ident}`, {
      definition,
      base: {},
    });
  await call("POST", `${code}/changes/${change}/commit`, {});
  await call("POST", `${code}/changes/${change}/submit`);
  await call("POST", `${code}/changes/${change}/merge`);
}

const space = await call("POST", "/spaces", { kind: "team", name: `浏览器验收-代码管理-${tag}` });
const sid = space.id;
const code = `/spaces/${sid}/code`;
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const problems = [];
let step = 0;
try {
  await call("PUT", `${code}/settings`, {
    required_approvals: 0,
    require_code_owner_review: false,
    allow_self_approval: true,
  });
  const env = (await call("GET", `${code}/environments`))[0];
  await call("PUT", `${code}/environments/production`, {
    auto_deploy: true,
    row_policies: { [FINANCE]: { unrestricted: true } },
    expected_revision: env.revision,
  });
  await ship(code, "验收：销售数据集和财务模型", [
    [
      "dataset",
      SALES,
      {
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
          {

            id: "py_years",
            name: "年份（Python）",
            source: {
              kind: "python",
              code: "def handle(inputs):\n    return [{'year': y} for y in sorted({r['year'] for r in inputs['days']})]\n",
              inputs: [{ alias: "days", table_id: "days" }],
            },
            grain: ["year"],
            storage_mode: "materialized",
            columns: [{ column: "year", type: "integer", nullable: false }],
          },
        ],
      },
    ],
    ["script", CLEAN, { name: "验收清洗", code: "def handle(rows):\n    return rows\n" }],
    [
      "workflow",
      FLOW,
      {
        name: "验收工作流",
        spec: {
          nodes: [
            { id: "s", kind: "start", label: "开始" },
            { id: "p", kind: "script", label: "清洗", config: { script: CLEAN } },
            { id: "e", kind: "end", label: "结束" },
          ],
          edges: [
            { source: "s", target: "p" },
            { source: "p", target: "e" },
          ],
        },
      },
    ],
    [
      "model",
      FINANCE,
      {
        id: FINANCE,
        name: "财务",
        space_id: sid,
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
      },
    ],
  ]);
  await waitDeployment(code, "首次部署");

  const flow = (await call("GET", "/flows")).find((item) => item.id === FLOW);
  assert.ok(
    flow?.code_managed && flow.published_version === 1,
    `工作流没有部署出来：${JSON.stringify(flow)}`,
  );
  const deployed = await call("GET", `/dataset-collections/${SALES}`);
  assert.ok(deployed.draft.tables.some((t) => t.id === "py_years" && t.source.kind === "python"));

  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    locale: "zh-CN",
  });
  await context.addInitScript((id) => localStorage.setItem("shuzi.space", id), sid);
  const page = await context.newPage();

  page.setDefaultTimeout(180_000);
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || message.text().startsWith("Failed to load resource")) return;
    problems.push(`console: ${message.text().slice(0, 300)}`);
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api/") || response.status() < 400) return;

    if (/\/users\/me\//.test(url.pathname)) return;

    if (response.status() === 404 && url.pathname.includes(`/dataset-collections/smoke_new_${tag}`))
      return;
    problems.push(
      `HTTP ${response.status()} ${response.request().method()} ${url.pathname}${url.search}`,
    );
  });
  const shot = async (name) => {
    await page.waitForLoadState("networkidle").catch(() => {});
    if (shots)
      await page.screenshot({
        path: `${shots}/code-change-${String(++step).padStart(2, "0")}-${name}.png`,
      });
  };
  const open = async (path, ready) => {
    await page.goto(base + path, { waitUntil: "domcontentloaded" });
    await ready.waitFor();
  };


  try {
    await open("/data-factory", page.getByText("销售", { exact: true }).first());
    await page.getByText("财务", { exact: true }).first().waitFor();
    await shot("data-factory");


    await open(
      `/admin/collections/edit?id=${SALES}`,
      page.getByRole("button", { name: "保存", exact: true }),
    );
    assert.equal(await page.getByTestId("draft-bar").count(), 0, "没有草稿时不显示草稿条");
    for (const word of ["当前变更", "新建变更", "提交审核"])
      assert.equal(await page.getByText(word).count(), 0, `编辑页不该出现「${word}」`);
    await page.getByText("日期").first().waitFor();
    await shot("dataset-editor");


    assert.equal(
      (await call("GET", `${code}/changes`)).filter((c) => c.status === "open").length,
      0,
    );
    await page.getByLabel("表名称").fill("日期（已改）");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByText("已保存到草稿").first().waitFor();
    await page.getByTestId("draft-bar").waitFor();
    const open1 = (await call("GET", `${code}/changes`)).filter((c) => c.status === "open");
    assert.equal(open1.length, 1, "保存时没有草稿，应该自动新建一个");
    assert.equal(open1[0].origin, "draft", "自动建的是“我的草稿”");
    assert.ok(open1[0].pending_files > 0, "保存后变更里应有待提交的文件");
    const live = await call("GET", `/dataset-collections/${SALES}`);
    assert.equal(live.draft.tables[0].name, "日期", "线上投影不能被保存改动");
    const saved = await call("GET", `${code}/changes/${open1[0].id}/resources/dataset/${SALES}`);
    assert.equal(saved.definition.tables[0].name, "日期（已改）");
    await shot("dataset-saved");
    await page.getByRole("button", { name: "运行预览" }).click();
    await page.getByRole("cell", { name: "2026-01-01" }).first().waitFor();
    await shot("dataset-preview");


    await open(`/models/edit?id=${FINANCE}`, page.getByTestId("draft-bar"));
    await shot("model-editor");


    await open("/reports", page.getByRole("heading").first());
    await shot("reports");
    await open("/recycle", page.getByRole("heading").first());
    await open("/code", page.locator('section[aria-label="代码仓库"]'));
    await shot("code");
    await open("/admin/upload", page.getByRole("heading").first());


    await open("/data-factory", page.getByText("销售", { exact: true }).first());
    await page.getByRole("button", { name: "新建数据集" }).click();
    await page.getByLabel("名称").fill("验收新数据集");
    await page.getByLabel("编码").fill(`smoke_new_${tag}`);
    await page.getByRole("button", { name: "确定" }).click();
    await page.waitForURL(new RegExp(`/admin/collections/edit\\?id=smoke_new_${tag}`));
    await page.getByTestId("draft-bar").waitFor();
    const created = await call(
      "GET",
      `${code}/changes/${open1[0].id}/resources/dataset/smoke_new_${tag}`,
    );
    assert.equal(created.definition.name, "验收新数据集");
    await shot("dataset-created");


    await open("/workflows", page.getByText("验收工作流", { exact: true }).first());
    await open(`/workflows/edit?id=${FLOW}`, page.locator('.react-flow__node[data-id="p"]'));
    await shot("workflow-editor");
    await open(`/admin/collections/edit?id=${SALES}`, page.getByTestId("draft-bar"));
    await page.getByText("年份（Python）").first().click();
    await page.getByRole("tab", { name: "数据来源" }).click();
    await page.locator(".cm-content").filter({ hasText: "def handle(inputs)" }).waitFor();
    await shot("python-table");
  } catch (error) {
    if (shots) await page.screenshot({ path: `${shots}/code-change-failure.png` }).catch(() => {});
    console.error(
      "页面上的提示：",
      await page
        .locator('[role="alert"], [data-sonner-toast]')
        .allInnerTexts()
        .catch(() => []),
    );
    console.error("已记录的问题：", problems);
    throw error;
  }
  assert.deepEqual(problems, [], `页面有错误或失败的请求：\n${problems.join("\n")}`);
  console.log("OK 页面逐个打开，没有控制台错误，没有失败的接口请求");
} finally {
  await browser.close();

  try {
    const change = (await call("POST", `${code}/changes`, { title: "验收：清理" })).id;
    for (const [kind, ident] of [
      ["workflow", FLOW],
      ["script", CLEAN],
      ["model", FINANCE],
      ["dataset", SALES],
    ]) {
      const doc = await call("GET", `${code}/changes/${change}/resources/${kind}/${ident}`);
      await call("DELETE", `${code}/changes/${change}/resources/${kind}/${ident}`, {
        base: doc.files,
      });
    }
    await call("POST", `${code}/changes/${change}/commit`, {});
    await call("POST", `${code}/changes/${change}/submit`);
    await call("POST", `${code}/changes/${change}/merge`);
    await waitDeployment(code, "清理部署");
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
  } catch (error) {
    console.error(`清理空间 ${sid}（${space.name}）没做完，请手工删除：${error.message}`);
  }
}
