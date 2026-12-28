










import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = process.env.API_BASE || "http://127.0.0.1:8000";
const json = async (path) => {
  const res = await fetch(`${api}/api/v1${path}`);
  assert.ok(res.ok, `${path} → HTTP ${res.status}`);
  return res.json();
};

const spaces = await json("/spaces");
let space, chart, dashboard;
for (const s of spaces) {
  const items = (await json(`/spaces/${s.id}/files?recursive=true&limit=200`)).items ?? [];
  chart = items.find((i) => i.kind === "chart" && i.name === "月度成交金额");
  dashboard = items.find((i) => i.kind === "dashboard" && i.name === "交易总览");
  if (chart && dashboard) {
    space = s;
    break;
  }
}
assert.ok(space, "没找到演示数据：空间里要有「月度成交金额」图表和「交易总览」看板");
const others = ((await json(`/spaces/${space.id}/files?recursive=true&limit=200`)).items ?? [])
  .filter((i) => i.kind === "chart" && i.id !== chart.id)
  .slice(0, 2);
assert.ok(others.length === 2, "要再有两张别的图表，才能开出 4 个页签");
const models = await json("/semantic-models");

const model =
  models.find((m) => m.draft?.id === "demo_bi_catalog") ??
  models.find((m) => m.draft?.space_id === space.id) ??
  models[0];
assert.ok(model, "没有语义模型");

const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const context = await browser.newContext({
  viewport: { width: 1700, height: 1000 },
  locale: "zh-CN",
});
await context.addInitScript((id) => localStorage.setItem("shuzi.space", id), space.id);
const page = await context.newPage();
const browserDialogs = [];
const errors = [];
const writes = [];
let requests = [];
page.on("dialog", async (d) => {
  browserDialogs.push(d.type());
  await d.accept().catch(() => {});
});
page.on("pageerror", (e) => errors.push(e.message));
page.on("request", (r) => {
  const url = r.url();
  if (
    /\/api\/v1\/spaces/.test(url) &&
    !/\/code\/stash\//.test(url) &&
    !/\/files\/[^/]+\/views$/.test(url) &&
    ["PUT", "POST", "PATCH", "DELETE"].includes(r.method())
  )
    writes.push(`${r.method()} ${url}`);
  if (/\/api\/v1\//.test(url) && !/jobs|auth\/|preferences/.test(url)) requests.push(url);
});




const SLOW = Number(process.env.KEEPALIVE_SLOW ?? 3);
const wait = (ms = 1500) => page.waitForTimeout(ms * SLOW);
const confirm = page.locator("[role=alertdialog]");
const tab = (name) => page.locator("header").getByRole("link", { name }).first();
const go = (path) => page.evaluate((p) => window.next.router.push(p), path);
const mark = (value) =>
  page.evaluate((v) => {
    document.querySelector(
      "[data-keep-alive] .lightdash-root, .lightdash-root.flex",
    ).dataset.marker = v;
  }, value);
const marker = () =>
  page.evaluate(
    () =>
      document.querySelector("[data-keep-alive] .lightdash-root, .lightdash-root.flex")?.dataset
        .marker ?? "已重建",
  );



const saveEnabled = () =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
const addMarkdownTile = async (title) => {
  await page.getByRole("button", { name: "添加图块" }).click();
  await wait(600);
  await page.getByRole("menuitem", { name: "Markdown" }).click();
  await wait(1000);
  const dialog = page.locator("[role=dialog]").first();
  await dialog.locator("input").first().fill(title);
  await dialog.getByRole("button", { name: "添加" }).click();
  await wait(1500);
};
const step = (text) => console.log(`✓ ${text}`);

try {

  await page.goto(`${base}/reports?file=${chart.id}`);
  await wait(5000);
  await page.getByRole("button", { name: "编辑图表" }).first().click();
  await wait(3500);
  assert.equal(await saveEnabled(), false, "刚进入编辑、什么都没改，不该有改动");
  await page.getByText("交易对手", { exact: true }).first().click();
  await wait(2500);
  assert.equal(await saveEnabled(), true);
  await mark("chart");
  requests = [];
  await tab("工作台").click();
  await wait(3500);
  assert.equal(await confirm.count(), 0, "切页签不该弹确认框");
  assert.deepEqual(
    requests.filter((u) => /\/query|\/schema|\/saved|\/dashboards/.test(u)),
    [],
    "隐藏的页签不该在后台请求数据",
  );

  await page.waitForURL(`${base}/`, { timeout: 15000 });
  assert.equal(page.url().replace(base, ""), "/");
  await tab(/月度成交金额/).click();
  await wait(3500);
  assert.equal(await marker(), "chart", "切回来内容被重建了（刷新了）");
  assert.equal(await saveEnabled(), true, "切回来草稿丢了");
  step("图表：切页签不弹框、不请求、草稿和页面都原样");


  await tab(/月度成交金额/).hover();
  await page.getByRole("button", { name: /关闭/ }).first().click();
  await wait(1000);
  assert.equal(await confirm.count(), 1, "关有改动的页签该弹确认框");
  await page.getByRole("button", { name: "继续编辑" }).click();
  await wait(600);
  assert.match(page.url(), /file=/, "点继续编辑应该留在原页");
  await tab("工作台").click();
  await wait(1500);
  await tab(/月度成交金额/).hover();
  await page.getByRole("button", { name: /关闭/ }).first().click();
  await wait(1000);
  assert.equal(await confirm.count(), 1, "关隐藏着的、有改动的页签也该弹框");
  await page.getByRole("button", { name: "放弃修改并离开" }).click();
  await wait(1500);
  assert.equal(
    await page.locator("header a", { hasText: /月度成交金额/ }).count(),
    0,
    "放弃后页签该关掉",
  );
  await go(`/reports?file=${chart.id}`);
  await wait(5000);
  assert.equal(await marker(), "已重建", "关掉再开应该是全新的");
  assert.equal(await saveEnabled(), false, "关掉再开不该带着刚放弃的草稿");
  step("关页签：有草稿才问（含隐藏的），放弃后重开是全新的");


  await go(`/reports?file=${dashboard.id}`);
  await wait(5000);
  await page
    .getByRole("button", { name: /编辑看板/ })
    .first()
    .click();
  await wait(3500);
  const tiles = await page.locator(".react-grid-item").count();
  await addMarkdownTile("新图块");
  assert.equal(await page.locator(".react-grid-item").count(), tiles + 1);
  await mark("dashboard");
  await tab("工作台").click();
  await wait(3000);
  assert.equal(await confirm.count(), 0);
  await tab(/交易总览/).click();
  await wait(3500);


  await page
    .waitForFunction((n) => document.querySelectorAll(".react-grid-item").length === n, tiles + 1, {
      timeout: 10000,
    })
    .catch(() => {});
  assert.equal(await page.locator(".react-grid-item").count(), tiles + 1, "看板新增的图块丢了");
  assert.equal(await marker(), "dashboard");

  await page.setViewportSize({ width: 1700, height: 520 });
  await wait(800);
  const scrollTop = () =>
    page.evaluate(() => {
      const el = [...document.querySelectorAll("[data-keep-alive] .overflow-y-auto")].find(
        (e) => e.scrollHeight > e.clientHeight + 20,
      );
      return el ? el.scrollTop : -1;
    });
  assert.notEqual(await scrollTop(), -1, "窗口矮了看板该能滚动");
  await page.evaluate(() => {
    [...document.querySelectorAll("[data-keep-alive] .overflow-y-auto")].find(
      (e) => e.scrollHeight > e.clientHeight + 20,
    ).scrollTop = 100;
  });
  await wait(300);
  await tab("工作台").click();
  await wait(2000);
  await tab(/交易总览/).click();
  await wait(2500);

  for (let i = 0; i < 20 && (await scrollTop()) <= 50; i++) await wait(300);
  assert.ok((await scrollTop()) > 50, "切回来看板滚动位置丢了");
  await page.setViewportSize({ width: 1700, height: 1000 });
  await wait(800);
  await page.getByRole("button", { name: "返回文件目录" }).click();
  await wait(1000);
  assert.equal(await confirm.count(), 1, "返回目录该问");
  await page.getByRole("button", { name: "放弃修改并离开" }).click();
  await wait(2500);
  await go(`/reports?file=${dashboard.id}`);
  await wait(5000);
  assert.equal(await marker(), "已重建", "放弃后回到这个看板应该是全新的");
  step("看板：切页签草稿和滚动位置还在；返回目录要问，放弃后是全新的");


  await page
    .getByRole("button", { name: /编辑看板/ })
    .first()
    .click();
  await wait(3000);
  await mark("dashboard2");
  await go(`/reports?file=${chart.id}`);
  await wait(4500);
  await mark("chart2");
  await page
    .locator("header button[title*='刷新'], header button[aria-label*='刷新']")
    .first()
    .click();
  await wait(4000);
  assert.equal(await marker(), "已重建", "刷新的那一页该重来");
  await go(`/reports?file=${dashboard.id}`);
  await wait(3000);
  assert.equal(await marker(), "dashboard2", "刷新一页不该冲掉别的页签保着的内容");
  step("刷新此页：只重来当前页");


  for (const [i, id] of [chart.id, ...others.map((o) => o.id), dashboard.id].entries()) {
    await go(`/reports?file=${id}`);
    await wait(4500);
    await mark(`tab${i}`);
  }
  const seen = [];
  for (const id of [chart.id, ...others.map((o) => o.id), dashboard.id]) {
    await go(`/reports?file=${id}`);
    await wait(2500);
    seen.push(await marker());
  }
  assert.deepEqual(seen, ["tab0", "tab1", "tab2", "tab3"], "4 个页签该全部保活");
  step("4 个报表页签全部保活（Next 自带的只能留 3 个）");



  let stashRevision = 0;
  await page.route("**/api/v1/spaces/*/code/stash/**", async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.continue();
    if (request.method() === "DELETE") return route.fulfill({ status: 204 });
    const body = request.postDataJSON() ?? {};
    const [kind, code] = new URL(request.url()).pathname
      .split("/")
      .slice(-2)
      .map(decodeURIComponent);
    return route.fulfill({
      json: {
        kind,
        code,
        definition: body.definition,
        base: body.base ?? {},
        revision: ++stashRevision,
        updated_at: new Date().toISOString(),
      },
    });
  });
  const homeLabel = await page.locator("header a[href='/']").first().innerText();
  await go(`/models/edit?id=${model.draft.id}`);
  await wait(5000);

  const settings = async () => {
    await page.getByRole("button", { name: "模型设置" }).first().click();
    await wait(800);
  };
  const nameValue = () =>
    page.evaluate((n) => {
      const inputs = [...document.querySelectorAll("[role=dialog] input")];
      return inputs.map((el) => el.value).find((v) => v.startsWith(n)) ?? null;
    }, model.draft.name);
  await settings();
  const name = page.locator(`[role=dialog] input[value='${model.draft.name}']`);
  assert.equal(await name.count(), 1, "没找到模型名称输入框");
  await name.evaluate((el) => (el.dataset.probe = "name"));
  await page.locator("[data-probe=name]").click();
  await page.keyboard.type("（改）", { delay: 40 });
  await wait(600);
  const edited = await page.locator("[data-probe=name]").inputValue();
  await page.keyboard.press("Escape");
  await wait(600);
  await tab("工作台").click();
  await wait(2500);
  assert.equal(await confirm.count(), 0);
  assert.equal(
    await page.locator("header a[href='/']").first().innerText(),
    homeLabel,
    "隐藏的编辑器把「工作台」页签改名了",
  );
  await page
    .locator("header")
    .getByRole("link", { name: /语义模型/ })
    .first()
    .click();
  await wait(3500);
  await settings();
  assert.equal(await nameValue(), edited, "模型草稿丢了");
  await page.keyboard.press("Escape");
  await wait(600);
  step("模型编辑器：草稿保住，页签标题不串");


  await go(`/reports?file=${chart.id}`);
  await wait(5000);
  await page.getByRole("button", { name: "编辑图表" }).first().click();
  await wait(3500);
  await page.getByText("交易对手", { exact: true }).first().click();
  await wait(2500);
  assert.equal(await saveEnabled(), true);
  await tab("工作台").click();
  await wait(2000);
  browserDialogs.length = 0;
  await page.close({ runBeforeUnload: true });
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(browserDialogs.includes("beforeunload"), "有隐藏着的草稿，关浏览器标签页该提示");
  step("浏览器关闭：隐藏着的草稿也会提示");

  assert.deepEqual(errors, [], "页面有未捕获的错误");
  assert.deepEqual(writes, [], "不该写任何业务数据");
  console.log("全部通过");
} finally {
  await browser.close();
}
