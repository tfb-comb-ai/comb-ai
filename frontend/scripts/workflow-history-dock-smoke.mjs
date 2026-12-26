






import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";

function run(id, version, startedAt, label) {
  return {
    id,
    workflow_id: "visual",
    status: "success",
    trigger_type: "manual",
    version,
    started_at: startedAt,
    finished_at: startedAt,
    nodes: [
      {
        node_id: "request",
        label,
        kind: "http",
        status: "success",
        duration_ms: 12,
        row_count: 3,
        note: `${label}的备注`,
        sample: [],
      },
    ],
  };
}

const runs = {
  run_new: run("run_new", 0, "2026-09-25T05:00:00Z", "新一次的节点"),
  run_old: run("run_old", 3, "2026-09-24T05:00:00Z", "旧一次的节点"),
};

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },

    locale: "zh-CN",
  });
  await installVisualFixtures(context);

  await context.route(/\/api\/v1\/flows\/runs\?/, (route) =>
    route.fulfill({ json: Object.values(runs) }),
  );
  await context.route(/\/api\/v1\/flows\/runs\/(run_new|run_old)(\?|$)/, (route) =>
    route.fulfill({
      json: runs[
        route
          .request()
          .url()
          .match(/runs\/(run_\w+)/)[1]
      ],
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

  const dialog = page.getByRole("dialog");
  const expand = page.getByRole("button", { name: "展开查看" });


  await page.getByRole("button", { name: "运行历史", exact: true }).click();
  await expand.waitFor();
  await page.waitForTimeout(400);
  assert.equal(await dialog.count(), 0, "一点「运行历史」就弹窗了，应该先是底部停靠区");
  const box = await expand.locator("xpath=ancestor::div[contains(@class,'h-64')]").boundingBox();
  assert.ok(
    box && Math.abs(box.y + box.height - 1000) <= 2,
    `停靠区没贴着窗口底部：${JSON.stringify(box)}`,
  );
  assert.ok(await page.locator(".react-flow__node").first().isVisible(), "停靠区把画布盖住了");


  await page.getByRole("button", { name: /v3/ }).click();
  await page.getByRole("button", { name: /旧一次的节点/ }).click();
  await expand.click();
  await dialog.waitFor();
  await dialog.getByText("旧一次的节点的备注").waitFor();
  assert.equal(await dialog.getByRole("button", { name: "展开查看" }).count(), 0);


  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.ok(await expand.isVisible(), "关掉弹窗后停靠区也没了，应该回到停靠区");
  await page.getByRole("button", { name: "运行历史", exact: true }).click();
  await expand.waitFor({ state: "detached" });

  assert.deepEqual(errors, []);
  console.log("workflow-history-dock-smoke: PASS（底部停靠区 → 展开查看弹窗 → 关掉回到停靠区）");
} finally {
  await browser.close();
}
