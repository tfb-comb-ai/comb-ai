






import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";

const draft = {
  variables: [],
  nodes: [
    { id: "start", kind: "start", label: "开始", config: {}, position: { x: 80, y: 40 } },
    {
      id: "fetch",
      kind: "http",
      label: "取合同",
      config: { url: "", method: "GET" },
      position: { x: 80, y: 220 },
    },
    { id: "end", kind: "end", label: "结束", config: {}, position: { x: 80, y: 420 } },
  ],
  edges: [
    { source: "start", target: "fetch" },
    { source: "fetch", target: "end" },
  ],
};

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },

    locale: "zh-CN",
  });
  await installVisualFixtures(context);

  await context.route(/\/api\/v1\/flows\/visual\/draft$/, (route) =>
    route.fulfill({ json: draft }),
  );
  await context.route(/\/api\/v1\/flows\/visual\/debug$/, (route) =>
    route.fulfill({ json: ["fetch", "start"] }),
  );
  await context.route(/\/api\/v1\/flows\/visual\/debug\/fetch\/data/, (route) =>
    route.fulfill({
      json: {
        node_id: "fetch",
        label: "取合同",
        columns: [
          { name: "contract", type: "string" },
          { name: "amount", type: "decimal" },
        ],
        rows: [
          { contract: "合同甲", amount: "100.50" },
          { contract: "合同乙", amount: "88.00" },
        ],
        total: 2,
        offset: 0,
        oversized: false,
        expired: false,
        value: null,
        shape: [],
      },
    }),
  );

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/workflows/edit?id=visual`, { waitUntil: "networkidle" });

  for (let stable = 0, i = 0; stable < 2 && i < 20; i++) {
    await page.evaluate(() => {
      const shell = document.querySelector("[class*='sidebar-wrapper']");
      if (shell) shell.dataset.settle = "1";
    });
    await page.waitForTimeout(1200);
    stable = (await page.locator("[data-settle='1']").count()) ? stable + 1 : 0;
  }


  await page.locator('.react-flow__node[data-id="fetch"]').click();
  await page.getByRole("tab", { name: "结果", exact: true }).click();
  const panel = page.getByRole("tabpanel").last();
  await panel.getByText("合同甲").waitFor({ timeout: 10000 });


  await page.locator('.react-flow__node[data-id="end"]').click();
  await panel.getByText("还没有产出", { exact: false }).waitFor();

  assert.deepEqual(errors, []);
  console.log("flow-result-panel-smoke: PASS（没在这个页面里跑过，缓存里有的节点也显示结果）");
} finally {
  await browser.close();
}
