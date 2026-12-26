









import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = process.env.API_BASE || "http://127.0.0.1:8000";
const heights = (process.env.HEIGHTS || "700,800,929").split(",").map(Number);
const json = async (path) => {
  const res = await fetch(`${api}/api/v1${path}`);
  assert.ok(res.ok, `${path} → HTTP ${res.status}`);
  return res.json();
};


let target;
for (const space of await json("/spaces")) {
  const page = await json(`/spaces/${space.id}/files?recursive=true&limit=200`);
  for (const item of (page.items ?? []).filter((entry) => entry.kind === "chart")) {
    const detail = await json(`/spaces/${space.id}/files/${item.id}`);
    if (detail.document?.config?.chartConfig?.type === "cartesian") {
      target = { space: space.id, file: item.id };
      break;
    }
  }
  if (target) break;
}
assert.ok(target, "没有已保存的图表：先 make dev 并播种演示数据");

const browser = await chromium.launch();
const problems = [];
try {
  for (const height of heights) {

    const context = await browser.newContext({
      viewport: { width: 1700, height },
      locale: "en-US",
    });
    await context.addInitScript(
      (space) => localStorage.setItem("shuzi.space", space),
      target.space,
    );
    const page = await context.newPage();
    await page.goto(`${base}/reports?file=${target.file}`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Edit chart" }).click();
    await page.getByRole("button", { name: "Configure" }).click();
    await page.getByRole("tab", { name: "Axes", exact: true }).click();
    await page.waitForTimeout(1500);


    const overflow = await page.evaluate(() => {
      const root = document.getElementById("page-root");
      return root ? Math.round(root.getBoundingClientRect().bottom - window.innerHeight) : null;
    });
    if (overflow === null || overflow > 1)
      problems.push(`窗口高 ${height}：Page 根容器底边超出窗口 ${overflow}px`);


    const panel = page.locator('[role="tabpanel"]').filter({ hasText: "X-axis label" }).first();
    const box = await panel.boundingBox();
    await page.mouse.move(box.x + 100, box.y + 100);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, 400);
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(300);
    const last = await page
      .getByText(/Axis title size/i)
      .first()
      .locator("xpath=following::input[1]")
      .boundingBox();
    if (!last || last.y + last.height > height + 1)
      problems.push(
        `窗口高 ${height}：滚到底后最后一个输入框底边在 ${last ? Math.round(last.y + last.height) : "?"}，超出窗口`,
      );
    await context.close();
  }
} finally {
  await browser.close();
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`config panel fits the window at heights ${heights.join(", ")}`);
