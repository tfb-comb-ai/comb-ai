




import assert from "node:assert/strict";
import { chromium } from "playwright";
import { reportFixture } from "./report-fixture.mjs";
const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const browser = await chromium.launch();


const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const fixtures = [];
async function api(path) {
  const response = await page.request.get(base + "/api/v1" + path);
  assert.ok(response.ok(), await response.text());
  return response.json();
}
try {
  const space = (await api("/spaces")).find((s) => s.kind === "personal");
  const files = [];
  for (const tool of ["graphic", "perspective"]) {
    const fixture = await reportFixture(page, tool);
    fixtures.push(fixture);
    const id = new URL(fixture.url).searchParams.get("file");
    files.push(await api(`/spaces/${space.id}/files/${id}`));
  }
  for (const [route, kind] of [
    ["graphic-walker", "graphic"],
    ["perspective", "perspective"],
  ]) {
    await page.goto(base + "/" + route);
    await page.getByRole("combobox", { name: "绘制方式筛选" }).click();
    await page
      .getByRole("option", { name: kind === "graphic" ? "可视化图表" : "交互式表格", exact: true })
      .click();
    const tree = page.getByRole("navigation", { name: "文件夹导航" });
    const own = files.find((f) => f.kind === kind);
    const other = files.find((f) => f.kind !== kind);
    await tree.getByRole("button", { name: own.name, exact: true }).waitFor();
    assert.equal(await tree.getByRole("button", { name: other.name, exact: true }).count(), 0);
    await page.getByRole("combobox", { name: "绘制方式筛选" }).click();

    await page.getByRole("option", { name: "全部类型", exact: true }).click();
    await tree.getByRole("button", { name: other.name, exact: true }).click();
    await page.waitForURL("**/*?file=" + other.id);
    assert.equal(new URL(page.url()).pathname, "/reports");
    await page.getByRole("button", { name: "保存", exact: true }).waitFor();
  }
  assert.deepEqual(errors, []);
  console.log("Both tools: root files, scope filter and cross-editor opening passed.");
} finally {
  for (const fixture of fixtures) await fixture.cleanup();
  await browser.close();
}
