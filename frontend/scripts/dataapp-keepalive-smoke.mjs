








import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture, reportIdOf } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const legacy = !!process.env.NO_MOVE_BEFORE;
const SPACE = "visual-space";

const html = (name) => `<!doctype html><html><body style="height:3000px"><h1>${name}</h1>
<input id="pick"><p id="out">加载中</p><script>
var ask=function(v){return shuzi.query({model_id:"m",view:"${name}",query:{measures:["${name}."+v]}})};
ask("one").then(function(){return ask("two")}).then(function(){document.getElementById("out").textContent="好了"},function(e){document.getElementById("out").textContent="失败 "+e.message});
</script></body></html>`;
const apps = Object.fromEntries([..."abcdefgh"].map((name) => [name, html(name)]));
const now = new Date().toISOString();
const file = (code) => ({
  id: reportIdOf(SPACE, "dataapp", code),
  space_id: SPACE,
  parent_id: null,
  name: `报表${code}`,
  kind: "dataapp",
  path: `/${code}`,
  revision: 1,
  latest_version: 1,
  published_version: 1,
  created_by: "u",
  updated_by: "u",
  created_at: now,
  updated_at: now,
  deleted_at: null,
  expires_at: null,
  trash_root_id: null,
  source_file_id: null,
  document: { kind: "dataapp", binding: null, config: { html: apps[code] } },
});
const files = Object.keys(apps).map(file);

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1500, height: 900 },
  locale: "zh-CN",
});
if (legacy) await context.addInitScript(() => delete Element.prototype.moveBefore);
await installVisualFixtures(context, {
  code: createCodeFixture({
    spaceId: SPACE,
    dataapps: Object.fromEntries(
      files.map((f) => [
        f.path.slice(1),
        { name: f.name, kind: "dataapp", binding: null, config: f.document.config },
      ]),
    ),
  }),
});
await context.route("**/api/v1/spaces/*/files/**", (route) => {
  const id = new URL(route.request().url()).pathname.split("/").pop();
  const found = files.find((f) => f.id === id);
  return found ? route.fulfill({ json: found }) : route.fallback();
});
await context.route("**/api/v1/assistant/options", (route) =>
  route.fulfill({ json: { models: [], default_model: null, examples: [], page_sources: [] } }),
);
const asked = [];
let delay = 0;
await context.route("**/api/v1/query", async (route) => {
  asked.push(route.request().postDataJSON().query.measures[0]);
  await new Promise((done) => setTimeout(done, delay));
  await route.fulfill({ json: { data: [], next_cursor: null } }).catch(() => {});
});

const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const frame = page.locator('iframe[title="Data App"]:visible');
const inside = frame.contentFrame();
const tab = (name) => page.getByRole("tab", { name: new RegExp(name) }).first();
const ready = (name) =>
  inside
    .locator("h1", { hasText: name })
    .waitFor({ timeout: 60_000 })
    .then(() => inside.locator("#out", { hasText: "好了" }).waitFor({ timeout: 20_000 }));

const only =
  (await page.goto(`${base}/reports/library?file=${files[0].id}`, {
    timeout: 100_000,
    waitUntil: "domcontentloaded",
  }),
  await ready("a"),
  asked.length);
assert.equal(only, 2, `打开一次只取两次数：${asked}`);
await inside.locator("#pick").fill("选了华东");
await inside.locator("body").evaluate(() => window.scrollTo(0, 400));
await page.waitForTimeout(200);


delay = 1500;
await page.evaluate(
  (path) => window.next.router.push(path),
  `/reports/library?file=${files[1].id}`,
);
await inside.locator("h1", { hasText: "b" }).waitFor({ timeout: 60_000 });
await page.waitForTimeout(300);
await tab("报表a").click();
await inside.locator("h1", { hasText: "a" }).waitFor();
if (legacy) {
  delay = 0;
  await ready("a");
} else {
  assert.equal(await inside.locator("#pick").inputValue(), "选了华东", "页面里选的东西还在");
  assert.equal(await inside.locator("#out").textContent(), "好了", "不回到加载中");
  await page.waitForTimeout(300);
  assert.equal(await inside.locator("body").evaluate(() => window.scrollY), 400, "滚动位置还在");
  await page.waitForTimeout(3500);
  assert.deepEqual(asked, ["a.one", "a.two", "b.one", "b.two"], "切回来没有重新取数，隐藏的接着取");
}
await tab("报表b").click();
await ready("b");
if (!legacy) assert.equal(asked.length, 4, `来回切之后没有再取数：${asked}`);
assert.equal(await page.locator('iframe[title="Data App"]').count(), legacy ? 1 : 2);


await tab("报表a").hover();
await page.locator("[role=tab]", { hasText: "报表a" }).getByRole("button").last().click();
await page.waitForTimeout(500);
assert.equal(await page.locator('iframe[title="Data App"]').count(), 1, "关页签后隐藏的框要销毁");


if (!legacy) {
  delay = 0;
  for (const next of files.slice(2)) {
    await page.evaluate((id) => window.next.router.push(`/reports/library?file=${id}`), next.id);
    await ready(next.name.slice(-1));
    await page.waitForTimeout(300);
  }
  assert.equal(await page.locator('iframe[title="Data App"]').count(), 6, "最多同时留 6 份");
  const before = asked.length;
  await tab("报表b").click();
  await ready("b");
  assert.deepEqual(asked.slice(before), ["b.one", "b.two"], "释放过的点回来重新取一遍");
  assert.equal(await page.locator('iframe[title="Data App"]').count(), 6);
  await tab("报表h").click();
  await ready("h");
  assert.equal(asked.length, before + 2, "没被释放的不重新取");
}
assert.deepEqual(errors, []);
console.log("通过");
await browser.close();
