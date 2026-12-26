






import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";

function graph(label) {
  return {
    variables: [],
    nodes: [
      { id: "start", kind: "start", label: "开始", config: {}, position: { x: 80, y: 40 } },
      {
        id: "request",
        kind: "http",
        label,
        config: { url: "", method: "GET" },
        position: { x: 80, y: 220 },
      },
      { id: "end", kind: "end", label: "结束", config: {}, position: { x: 80, y: 420 } },
    ],
    edges: [
      { source: "start", target: "request" },
      { source: "request", target: "end" },
    ],
  };
}

const drafts = { wf_a: graph("取合同"), wf_b: graph("取主体") };
const writes = [];

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },

    locale: "zh-CN",
  });
  await installVisualFixtures(context);
  await context.route("**/api/v1/flows", (route) =>
    route.fulfill({
      json: Object.keys(drafts).map((id) => ({
        id,
        name: id === "wf_a" ? "合同取数" : "主体取数",
        description: "",


        space_id: "visual-space",
        published_version: null,
        updated_at: "2026-09-25T00:00:00Z",
      })),
    }),
  );


  await context.route(/\/api\/v1\/spaces\/[^/]+\/resources(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        items: Object.keys(drafts).map((id) => ({
          id,
          kind: "workflow",
          name: id === "wf_a" ? "合同取数" : "主体取数",
          space_id: "visual-space",
          shared: false,
          inherit: true,
          permissions: ["view", "use", "edit", "delete", "preview", "run", "publish", "manage"],
          platform_required_actions: [],
        })),
        counts: {},
      },
    }),
  );
  await context.route(/\/api\/v1\/flows\/(wf_a|wf_b)\/draft$/, async (route) => {
    const id = route
      .request()
      .url()
      .match(/flows\/(wf_[ab])\/draft/)[1];
    if (route.request().method() === "PUT") {
      writes.push({ id, body: route.request().postDataJSON() });
      drafts[id] = route.request().postDataJSON();
    }
    await route.fulfill({ json: drafts[id] });
  });

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const settle = async () => {

    for (let stable = 0, i = 0; stable < 2 && i < 20; i++) {
      await page.evaluate(() => {
        const shell = document.querySelector("[class*='sidebar-wrapper']");
        if (shell) shell.dataset.settle = "1";
      });
      await page.waitForTimeout(1200);
      stable = (await page.locator("[data-settle='1']").count()) ? stable + 1 : 0;
    }
  };
  const canvas = async () => (await page.locator(".react-flow__node").allInnerTexts()).join(" ");


  await page.goto(`${base}/workflows`, { waitUntil: "networkidle" });
  await settle();
  for (const id of ["wf_a", "wf_b"]) {

    await page
      .locator(`main tr[data-workflow-id="${id}"] button:not([role="checkbox"])`)
      .first()
      .click();
    await page.waitForURL((url) => url.search.endsWith(id));
    await page.locator(".react-flow__node").first().waitFor();
    await page.locator('[role=tab] a[href="/workflows"]').first().click();
    await page.waitForURL((url) => url.pathname === "/workflows");
  }

  for (const [id, want, other] of [
    ["wf_a", "取合同", "取主体"],
    ["wf_b", "取主体", "取合同"],
    ["wf_a", "取合同", "取主体"],
  ]) {
    await page.locator(`[role=tab] a[href="/workflows/edit?id=${id}"]`).first().click();
    await page.waitForURL((url) => url.search.endsWith(id));
    await page.locator(".react-flow__node", { hasText: want }).waitFor({ timeout: 10000 });
    const text = await canvas();
    assert.ok(!text.includes(other), `切到 ${id} 后画布上还是另一个工作流：${text}`);
  }

  for (const { id, body } of writes) {
    const labels = body.nodes.map((node) => node.label);
    assert.ok(
      labels.includes(id === "wf_a" ? "取合同" : "取主体"),
      `${id} 的草稿被写进了另一个工作流的图：${labels.join("、")}`,
    );
  }
  assert.deepEqual(errors, []);
  console.log("workflow-tab-switch-smoke: PASS（来回切换画布跟着换，草稿没有串）");
} finally {
  await browser.close();
}
