









import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture, fulfillCode, selectChange } from "./code-fixtures.mjs";
import { installModelFixtures } from "./semantic-model-fixtures.mjs";
import { installVisualFixtures, workflowCode } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});

async function newContext() {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 950 },
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  return context;
}

const until = async (check, message) => {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(message);
};


async function historyItems(page, scope = page) {
  await scope
    .locator('[data-slot="undo-controls"]')
    .getByRole("button", { name: "操作记录" })
    .click();
  const items = page.getByRole("menuitem");
  await items.first().waitFor();
  const texts = await items.allInnerTexts();
  const current = await page.locator('[role="menuitem"][data-current]').innerText();
  return { texts, current, items };
}

async function modelEditor() {
  const context = await newContext();
  await installModelFixtures(context, "undo_smoke");
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/models/edit?id=undo_smoke`, { waitUntil: "networkidle" });
  const node = (name) => page.locator(`.react-flow__node[data-id="${name}"]`);
  await node("orders").waitFor({ timeout: 60_000 });

  await node("orders").click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.getByText(/已复制表：orders/).waitFor();
  await page.keyboard.press("ControlOrMeta+v");
  await node("orders_2").waitFor();
  await page.getByText(/已粘贴表：orders_2/).waitFor();

  await page.keyboard.press("Control+z");
  await until(async () => !(await node("orders_2").count()), "撤销后粘出来的表还在");
  await page.keyboard.press("Control+Shift+z");
  await node("orders_2").waitFor();

  const { texts, current, items } = await historyItems(page);
  assert.equal(texts.length, 2, `动作列表：${texts.join(" | ")}`);
  assert.match(texts[0], /新增表：orders_2/);
  assert.match(current, /新增表：orders_2/);
  await items.filter({ hasText: "打开时" }).click();
  await until(async () => !(await node("orders_2").count()), "点「打开时」没回到最开始");
  await page.keyboard.press("Control+y");
  await node("orders_2").waitFor();

  const search = page.getByPlaceholder(/搜索表/).first();
  await search.fill("abc");
  await search.press("Control+z");
  await page.waitForTimeout(600);
  assert.equal(await search.inputValue(), "", "输入框自己的撤销没生效");
  const after = await historyItems(page);
  assert.match(after.current, /新增表：orders_2/, "输入框里的撤销把整页退回去了");
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();
  console.log("model: copy/paste table, undo/redo keys, action list, input keeps its own undo");
}

async function workflowEditor() {
  const context = await newContext();
  const flow = {
    nodes: ["start", "request", "end"].map((id, i) => ({
      id,
      kind: id === "request" ? "http" : id,
      label: id === "request" ? "取数" : id,
      config: id === "request" ? { url: "https://example.invalid/a", method: "GET" } : {},
      position: { x: 100, y: 40 + i * 150 },
    })),
    edges: [
      { source: "start", target: "request" },
      { source: "request", target: "end" },
    ],
  };
  await installVisualFixtures(context, { code: workflowCode(flow) });
  await context.route("**/api/v1/flows/node-types", (route) =>
    route.fulfill({
      json: ["start", "http", "end"].map((kind) => ({
        kind,
        version: "1",
        latest: true,
        config_schema: {},
        default_config: {},
        repeatable: "never",
        local_vars: [],
        literal_fields: [],
      })),
    }),
  );
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/workflows/edit?id=visual`, { waitUntil: "networkidle" });

  for (let stable = 0, i = 0; stable < 2 && i < 20; i++) {
    await page.evaluate(() => {
      const shell = document.querySelector("[class*='sidebar-wrapper']");
      if (shell) shell.dataset.settle = "1";
    });
    await page.waitForTimeout(1200);
    stable = (await page.locator("[data-settle='1']").count()) ? stable + 1 : 0;
  }
  const nodes = page.locator(".react-flow__node");
  await page.locator('.react-flow__node[data-id="request"]').waitFor({ timeout: 60_000 });
  const before = await nodes.count();
  await page.locator('.react-flow__node[data-id="request"]').click();
  await page.keyboard.press("ControlOrMeta+c");
  await page
    .getByText(/已复制节点：/)
    .first()
    .waitFor();
  await page.keyboard.press("ControlOrMeta+v");
  await until(async () => (await nodes.count()) === before + 1, "⌘V 没粘出新节点");
  await page
    .getByText(/已粘贴节点：/)
    .first()
    .waitFor();
  await page.keyboard.press("Control+z");
  await until(async () => (await nodes.count()) === before, "撤销后粘出来的节点还在");
  await page.keyboard.press("Control+Shift+z");
  await until(async () => (await nodes.count()) === before + 1, "重做没把节点粘回来");
  const { texts } = await historyItems(page);
  assert.match(texts[0], /新增节点：/, `动作列表：${texts.join(" | ")}`);
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();
  console.log("workflow: copy/paste node, undo/redo keys, action list");
}

async function datasetEditor() {
  const context = await newContext();
  await installVisualFixtures(context);
  const draft = {
    id: "undo_ds",
    name: "撤销数据集",
    space_id: null,
    tables: [
      {
        id: "orders",
        name: "订单",
        source: { kind: "sql", sql: "SELECT 1 AS id", inputs: [], query_context: {} },
        columns: [{ column: "id", type: "integer", nullable: true }],
        grain: [],
        storage_mode: "query_ref",
        readiness: "ready",
      },
    ],
  };
  const code = createCodeFixture({ datasets: { undo_ds: draft } });
  await selectChange(context, {
    tenant: undefined,
    actorType: "user",
    actorId: "visual-review",
    spaceId: "visual-space",
    changeId: code.openChange(),
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace("/api/v1", "");
    let body;
    try {
      body = req.postDataJSON();
    } catch {}
    const handled = code.handle(req.method(), path, body);
    if (handled) return fulfillCode(route, handled);
    if (path === "/dataset-collections/undo_ds")
      return route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND", message: "数据集不存在", request_id: "v" } },
      });
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.abort();
    return route.fallback();
  });
  await page.goto(`${base}/admin/collections/edit?id=undo_ds`);
  const list = page.getByRole("navigation", { name: "数据集表列表" });
  await list.getByText("订单", { exact: true }).waitFor({ timeout: 60_000 });
  await list.getByText("订单", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.getByText(/已复制表：订单/).waitFor();
  await page.keyboard.press("ControlOrMeta+v");
  await list.getByText("订单 2", { exact: true }).waitFor();
  await page.keyboard.press("Control+z");
  await until(async () => !(await list.getByText("订单 2").count()), "撤销后粘出来的表还在");
  await page.keyboard.press("Control+Shift+z");
  await list.getByText("订单 2", { exact: true }).waitFor();
  const { texts } = await historyItems(page);
  assert.match(texts[0], /新增表：订单 2/, `动作列表：${texts.join(" | ")}`);
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  await context.close();
  console.log("dataset: copy/paste table, undo/redo keys, action list");
}

try {
  await modelEditor();
  await workflowEditor();
  await datasetEditor();
  console.log("✅ editor-undo-smoke 通过");
} finally {
  await browser.close();
}
