import assert from "node:assert/strict";
import { chromium } from "playwright";
import { reportFixture } from "./report-fixture.mjs";
const browser = await chromium.launch();
const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1500, height: 1000 } });
const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const fixtures = [];
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
try {
  for (const tool of ["graphic", "perspective"]) fixtures.push(await reportFixture(page, tool));
  const spaces = await (await page.request.get(base + "/api/v1/spaces")).json();
  const space = spaces.find((s) => s.kind === "personal");
  const files = fixtures.map((f) => new URL(f.url).searchParams.get("file"));
  const endpoint = base + `/api/v1/spaces/${space.id}/files/`;

  for (let i = 0; i < fixtures.length; i++) {
    await page.goto(fixtures[i].url);
    const file = await (await page.request.get(endpoint + files[i])).json();
    const active = page
      .getByRole("tablist", { name: "已打开的页面" })
      .locator('[aria-selected="true"]');
    await active
      .getByRole("link", { name: (i ? "表格 · " : "报表 · ") + file.name, exact: true })
      .waitFor();
    assert.equal(
      await active.locator(i ? "svg.lucide-table2" : "svg.lucide-file-chart-column").count(),
      1,
    );
  }
  await page.goto(base + "/reports?folder=missing-folder");
  await page.getByRole("tablist").waitFor();
  await page.goto(base + "/reports?trash=1");
  await page.getByRole("tablist").getByRole("link", { name: "回收站", exact: true }).waitFor();
  await page.goto(base + "/reports");
  const list = page.getByRole("tablist", { name: "已打开的页面" });
  await list.getByRole("link", { name: "报表&图表开发", exact: true }).waitFor();
  assert.equal(await list.getByRole("tab").count(), 4);
  await page.goto(base + "/reports?folder=ignored&file=" + files[0]);
  const first = await (await page.request.get(endpoint + files[0])).json();
  await list
    .locator('[aria-selected="true"]')
    .getByRole("link", { name: "报表 · " + first.name, exact: true })
    .waitFor();
  assert.equal(await list.getByRole("tab").count(), 4);
  await page.reload();
  await list
    .locator('[aria-selected="true"]')
    .getByRole("link", { name: "报表 · " + first.name, exact: true })
    .waitFor();
  assert.equal(await list.getByRole("tab").count(), 4);

  await list.getByRole("link", { name: "报表&图表开发", exact: true }).click();
  await list.getByRole("link", { name: "报表 · " + first.name, exact: true }).click();
  await list
    .locator('[aria-selected="true"]')
    .getByRole("link", { name: "报表 · " + first.name, exact: true })
    .waitFor();
  const renamed = first.name + "-重命名";
  await fixtures[0].rename(renamed);
  await list.getByRole("button", { name: "刷新此页", exact: true }).click();
  await list
    .locator('[aria-selected="true"]')
    .getByRole("link", { name: "报表 · " + renamed, exact: true })
    .waitFor();
  assert.equal(await list.getByRole("tab").count(), 4);
  assert.deepEqual(errors, []);
  console.log("PASS: file titles/icons, directory reuse, legacy links, reload and deduplication");
} finally {
  for (const f of fixtures) await f.cleanup();
  await browser.close();
}
