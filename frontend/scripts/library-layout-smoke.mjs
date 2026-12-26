
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const browser = await chromium.launch();


const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
let endpoint, root;
async function api(path, method = "GET", data) {
  const response = await page.request.fetch(base + "/api/v1" + path, { method, data });
  assert.ok(response.ok(), await response.text());
  return response.status() === 204 ? null : response.json();
}
try {
  await page.goto(base + "/graphic-walker");
  const space = (await api("/spaces")).find((s) => s.kind === "personal");
  endpoint = `/spaces/${space.id}/files`;
  root = await api(endpoint, "POST", { name: "布局验收-" + Date.now(), kind: "folder" });
  const child = await api(endpoint, "POST", {
    name: "经营分析",
    kind: "folder",
    parent_id: root.id,
  });
  const leaf = await api(endpoint, "POST", {
    name: "月度报告",
    kind: "folder",
    parent_id: child.id,
  });
  for (const route of ["graphic-walker", "perspective"]) {
    await page.goto(base + "/" + route + "?folder=" + child.id);
    const tree = page.getByRole("navigation", { name: "文件夹导航" });
    await tree.getByRole("button", { name: "月度报告", exact: true }).waitFor();
    await tree.getByRole("button", { name: "收起 " + root.name, exact: true }).click();
    assert.equal(await tree.getByRole("button", { name: "经营分析", exact: true }).count(), 0);
    await tree.getByRole("button", { name: "展开 " + root.name, exact: true }).click();
    await tree.getByRole("button", { name: "经营分析", exact: true }).waitFor();
    await page.getByRole("button", { name: "卡片视图", exact: true }).click();
    const card = page.locator('[data-slot="card"]').filter({ hasText: "月度报告" });
    await card.getByRole("button", { name: "操作 月度报告", exact: true }).click();
    await page.getByRole("menuitem", { name: "重命名", exact: true }).click();
    await page.getByRole("dialog").getByLabel("名称", { exact: true }).fill("月度报告");
    await page.getByRole("button", { name: "确定", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await card.getByRole("button", { name: "月度报告", exact: true }).click();
    await page.waitForURL("**/*?folder=" + leaf.id);
    await page
      .getByRole("navigation", { name: "文件路径" })
      .getByRole("button", { name: "经营分析", exact: true })
      .click();
    await page.waitForURL("**/*?folder=" + child.id);
    await page.getByRole("button", { name: "列表视图", exact: true }).click();
    await page.locator("tbody").getByRole("button", { name: "月度报告", exact: true }).waitFor();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const size = await page.evaluate(() => ({
        w: document.documentElement.scrollWidth,
        h: document.documentElement.scrollHeight,
        iw: innerWidth,
        ih: innerHeight,
      }));
      assert.ok(size.w <= size.iw && size.h <= size.ih, JSON.stringify(size));
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await page.screenshot({ path: "/tmp/library-layout.png" });
  assert.deepEqual(errors, []);
  console.log(
    "Both tools: nested collapse, breadcrumbs, list/cards, rename and viewport checks passed.",
  );
} finally {
  if (root) {
    const latest = await api(endpoint + "/" + root.id);
    await api(endpoint + "/" + root.id, "DELETE", { expected_revision: latest.revision });
  }
  await browser.close();
}
