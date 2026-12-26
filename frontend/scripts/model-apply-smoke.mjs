











import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installModelFixtures } from "./semantic-model-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const ID = "apply_smoke";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];

async function setup({ modelReady = true } = {}) {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 950 },
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const state = await installModelFixtures(context, ID);
  state.code.setApplyReady(true);
  state.code.setModelApplyReady(modelReady);
  return { context, state, code: state.code };
}

async function open(context) {
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto(`${base}/models/edit?id=${ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.locator('.react-flow__node[data-id="orders"]').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  return page;
}


async function pasteTable(page, name) {
  await page.locator('.react-flow__node[data-id="orders"]').click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await page.locator(`.react-flow__node[data-id="${name}"]`).waitFor();
}

const bar = (page) => page.getByTestId("stash-bar");
const until = async (check, message) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(message);
};
const node = (page, name) => page.locator(`.react-flow__node[data-id="${name}"]`);
const applyButton = (page) => page.getByRole("button", { name: "应用", exact: true });


{
  const { context } = await setup({ modelReady: false });
  const page = await open(context);
  await page.getByRole("button", { name: "保存", exact: true }).waitFor();
  assert.equal(await bar(page).count(), 0, "不能直接应用模型时没有暂存条");
  await context.close();
}

const { context, code } = await setup();
const page = await open(context);


assert.ok(await applyButton(page).isDisabled(), "没改动时不能应用");
await pasteTable(page, "orders_2");
await bar(page)
  .getByText(/已暂存/)
  .waitFor({ timeout: 10_000 });
assert.equal(await page.getByText("未保存", { exact: true }).count(), 0, "已暂存就不挂“未保存”");
const stashed = code.writes.filter((w) => w.kind === "stash");
assert.equal(stashed.length, 1, "停 1.5 秒写一次，不是每一步都写");
assert.equal(stashed[0].body.expected_revision, null);
assert.ok(stashed[0].body.definition.native.cubes.some((c) => c.name === "orders_2"));
assert.equal(code.writes.filter((w) => w.kind === "draft").length, 0, "暂存不建草稿");

await page.reload({ waitUntil: "domcontentloaded" });
await page.locator('.react-flow__node[data-id="orders"]').waitFor({ timeout: 120_000 });
const resume = page.getByTestId("stash-resume");
await resume.waitFor({ timeout: 20_000 });
assert.match(await resume.innerText(), /你有没应用的修改/);
assert.equal(
  await page.getByRole("dialog").count(),
  1,
  "继续 / 放弃是模态的：选之前改不了，免得改了不进暂存",
);
assert.equal(
  await page.locator('.react-flow__node[data-id="orders_2"]').count(),
  0,
  "问之前显示线上的",
);
await resume.getByRole("button", { name: "继续编辑" }).click();
await page.locator('.react-flow__node[data-id="orders_2"]').waitFor();


code.bumpStash("model", ID, { name: "别处的" });
await pasteTable(page, "orders_3");
const conflict = page.getByTestId("stash-conflict");
await conflict.waitFor({ timeout: 10_000 });
assert.match(await conflict.innerText(), /这份修改在另一个标签页里变了/);
assert.equal(code.stashes.get(`model/${ID}`).definition.name, "别处的", "冲突时不覆盖");
await conflict.getByRole("button", { name: "用这里的" }).click();
await bar(page)
  .getByText(/已暂存/)
  .waitFor({ timeout: 10_000 });
assert.ok(
  code.stashes.get(`model/${ID}`).definition.native.cubes.some((c) => c.name === "orders_3"),
);


const previewCalls = [];
await context.route("**/api/v1/spaces/*/code/changes/*/preview/models/*", (route) => {
  previewCalls.push(new URL(route.request().url()).pathname);
  return route.fulfill({
    json: {
      artifact_id: "a".repeat(64),
      model: ID,
      views: ["sales"],
      members: [
        {
          name: "sales",
          title: "销售",
          description: "",
          dimensions: [{ name: "region", label: "区域", type: "string", description: "" }],
          measures: [{ name: "count", label: "订单数", type: "number", description: "" }],
        },
      ],
      timezone: "Asia/Shanghai",
      snapshot_set_id: "s".repeat(64),
    },
  });
});
await page.getByRole("tab", { name: "试查询" }).click();
await until(() => previewCalls.length > 0, "试查询没有去编译预览");
assert.match(previewCalls[0], new RegExp(`/changes/stash/preview/models/${ID}$`));
assert.equal(code.writes.filter((w) => w.kind === "draft").length, 0, "试查询不建草稿");
assert.equal(code.writes.filter((w) => w.method === "PUT" && w.kind === "model").length, 0);
await page.getByRole("tab", { name: "画布" }).click();
await page.locator('.react-flow__node[data-id="orders"]').waitFor();


code.setCheck({
  blockers: [{ kind: "breaks_reports", message: "这次改动会让 3 份报表打不开或缺字段", paths: [] }],
  broken: [
    {
      space_id: "s2",
      space_name: "华东分析",
      same_space: false,
      kind: "chart",
      id: "c1",
      name: "月度收入",
      problems: ["指标：指标「revenue_n」在模型里找不到"],
      fields: ["revenue_n"],
    },
  ],
  hidden_broken: 2,
  using: 5,
});
await applyButton(page).click();
const dialog = page.getByTestId("apply-dialog");
await dialog.getByTestId("apply-report").waitFor({ timeout: 10_000 });
assert.match(await dialog.innerText(), /月度收入 · 华东分析/);
assert.match(await dialog.getByTestId("apply-hidden").innerText(), /另有 2 份在你看不到的空间里/);
assert.ok(await dialog.getByTestId("apply-submit").isDisabled(), "有阻断时不能应用");
const recreatedSent = code.checks.at(-1).items[0];
assert.equal(recreatedSent.kind, "model");
assert.deepEqual(recreatedSent.recreated, []);
await dialog.getByRole("button", { name: "取消" }).click();


code.setCheck({});
await applyButton(page).click();
await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 10_000 });
code.setCheck({});
await dialog.getByTestId("apply-submit").click();
await dialog.getByTestId("apply-refreshed").waitFor({ timeout: 10_000 });
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
const progress = page.getByTestId("apply-progress");
await progress.waitFor();
assert.match(await progress.innerText(), /排队中 · 排在「发布 月度看板」之后/);
await page
  .locator('[data-testid="apply-progress"][data-state="applied"]')
  .waitFor({ timeout: 20_000 });
assert.match(await progress.innerText(), /已生效/);
assert.equal(code.stashes.has(`model/${ID}`), false, "上线后服务端清掉了暂存");
const applied = code.writes.filter((w) => w.kind === "apply");
assert.equal(applied.length, 2, "第一次过期，第二次成功");
assert.equal(
  applied[0].body.idempotency_key,
  applied[1].body.idempotency_key,
  "同一次确认沿用幂等键",
);


await pasteTable(page, "orders_4");
await bar(page)
  .getByText(/已暂存/)
  .waitFor({ timeout: 10_000 });
const theirs = structuredClone(code.resources.get(`model/${ID}`).definition);
theirs.label = "张三改的标题";
code.bumpResource("model", ID, theirs);
code.setHistory([
  {
    id: "pub-zs",
    title: "张三改模型",
    merged_at: new Date().toISOString(),
    changes: [{ kind: "model", code: ID, name: ID, status: "modified" }],
  },
]);
const before6 = code.writes.filter((w) => w.kind === "apply").length;
const checks6 = code.checks.length;
await applyButton(page).click();
const clash = dialog.getByTestId("apply-conflict");
await clash.waitFor({ timeout: 10_000 });
assert.match(
  await dialog.getByTestId("apply-conflict-title").innerText(),
  /你编辑期间，张三 先应用了这一份/,
);
await dialog.getByTestId("apply-conflict-diff").getByText("张三改的标题").waitFor();
assert.equal(await dialog.getByTestId("apply-submit").count(), 0, "冲突时没有“应用”");
await dialog.getByTestId("apply-rebase").click();
await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 10_000 });
const [stale6, rebased6] = code.checks.slice(checks6).map((c) => c.items[0].base);
assert.notDeepEqual(rebased6, stale6, "重新应用换了基线");
assert.ok(
  code.checks.at(-1).items[0].definition.native.cubes.some((c) => c.name === "orders_4"),
  "重新应用的是我的内容",
);
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
const sent6 = code.writes.filter((w) => w.kind === "apply").slice(before6);
assert.equal(sent6.length, 1, "检查时就发现了冲突，没发过旧基线的应用");
await page
  .locator('[data-testid="apply-progress"][data-state="applied"]')
  .waitFor({ timeout: 20_000 });


await pasteTable(page, "orders_5");
await bar(page)
  .getByText(/已暂存/)
  .waitFor({ timeout: 10_000 });
const theirs2 = structuredClone(code.resources.get(`model/${ID}`).definition);
theirs2.native.cubes = theirs2.native.cubes.filter((c) => c.name !== "orders_5");
theirs2.label = "张三又改了";
code.bumpResource("model", ID, theirs2);
await applyButton(page).click();
await clash.waitFor({ timeout: 10_000 });
await dialog.getByTestId("apply-discard-mine").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
await until(() => !code.stashes.has(`model/${ID}`), "放弃我的没有清掉暂存");
await page.locator('.react-flow__node[data-id="orders_5"]').waitFor({ state: "detached" });



const FRESH = "fresh_model";
const freshDefinition = {
  ...structuredClone(code.resources.get(`model/${ID}`).definition),
  name: "新模型",
};

delete freshDefinition.timezone;
code.stashes.set(`model/${FRESH}`, {
  kind: "model",
  code: FRESH,
  definition: freshDefinition,
  base: {},
  revision: 1,
  updated_at: new Date().toISOString(),
});
await page.goto(`${base}/models/edit?id=${FRESH}`, { waitUntil: "domcontentloaded" });
await page.locator('.react-flow__node[data-id="orders"]').waitFor({ timeout: 120_000 });
await page.waitForTimeout(3000);
assert.equal(await page.getByTestId("stash-resume").count(), 0, "暂存就是这份，不用问继续 / 放弃");
assert.ok(
  !(await applyButton(page).isDisabled()),
  "只在暂存里的新模型，打开就能应用（没再改也一样）",
);
await pasteTable(page, "orders_5");
await bar(page)
  .getByText(/已暂存/)
  .waitFor({ timeout: 10_000 });
await applyButton(page).click();
await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 10_000 });
const freshItem = code.checks.at(-1).items[0];
assert.equal(freshItem.code, FRESH);
assert.deepEqual(freshItem.base, {}, "线上还没有：基线是空的");
await dialog.getByTestId("apply-submit").click();
await page
  .locator('[data-testid="apply-progress"][data-state="applied"]')
  .waitFor({ timeout: 20_000 });
assert.equal(code.resources.get(`model/${FRESH}`).definition.name, "新模型");

await page.waitForTimeout(2000);
assert.equal(await page.getByTestId("stash-resume").count(), 0, "应用上线后不再问继续 / 放弃");
await context.close();


{
  const { context, code } = await setup();
  const page = await open(context);
  const key = `model/${ID}`;
  const hasTable = (name) =>
    code.stashes.get(key)?.definition.native.cubes.some((c) => c.name === name);
  await pasteTable(page, "orders_2");
  await until(() => hasTable("orders_2"), "改动没进暂存");
  await page.locator(".react-flow__pane").click();
  await page.keyboard.press("ControlOrMeta+z");
  await page.locator('.react-flow__node[data-id="orders_2"]').waitFor({ state: "detached" });
  await until(() => code.stashes.has(key) && !hasTable("orders_2"), "撤销后暂存还留着撤掉的表");

  await pasteTable(page, "orders_2");
  await until(() => hasTable("orders_2"), "改动没进暂存");
  let failNext = true;
  let release;
  const held = new Promise((r) => (release = r));
  await context.route(`**/code/stash/model/${ID}`, async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    if (failNext) {
      failNext = false;
      return route.fulfill({
        status: 500,
        json: { detail: { code: "INTERNAL", message: "删不掉" } },
      });
    }
    await held;
    return route.fallback();
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  const resume = page.getByTestId("stash-resume");
  await resume.waitFor({ timeout: 120_000 });
  const drop = resume.getByRole("button", { name: "放弃修改" });
  await drop.click();
  await resume.getByRole("alert").waitFor({ timeout: 10_000 });
  assert.ok(code.stashes.has(key), "删失败：暂存还在");
  assert.equal(await resume.count(), 1, "删失败不关对话框");
  await drop.click();
  await until(async () => await drop.isDisabled(), "删的时候按钮没禁用");
  assert.equal(await resume.count(), 1, "删完之前不关对话框（关了就能改，改动又会被这次删除清掉）");
  release();
  await resume.waitFor({ state: "detached", timeout: 10_000 });
  assert.ok(!code.stashes.has(key), "放弃后暂存清掉了");
  await pasteTable(page, "orders_2");
  await until(() => hasTable("orders_2"), "放弃之后马上改，改动没进暂存");


  await page.getByRole("tab", { name: "代码" }).click();
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\n# 还没应用\n");
  await page.getByText("未保存", { exact: true }).waitFor({ timeout: 10_000 });
  await page.getByRole("button", { name: "返回数据工厂" }).click();
  await page.getByRole("alertdialog").waitFor({ timeout: 10_000 });
  await context.close();
}


{
  const { context, code } = await setup();
  const EMPTY = "empty_model";
  const definition = structuredClone(code.resources.get(`model/${ID}`).definition);
  definition.native = { cubes: [], views: [] };
  definition.bindings = {};
  code.stashes.set(`model/${EMPTY}`, {
    kind: "model",
    code: EMPTY,
    definition,
    base: {},
    revision: 1,
    updated_at: new Date().toISOString(),
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto(`${base}/models/edit?id=${EMPTY}`, { waitUntil: "domcontentloaded" });
  await applyButton(page).waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  const checks = code.checks.length;
  await applyButton(page).click();
  await page
    .locator("[data-sonner-toast]")
    .getByText("模型里还没有表，先从左侧添加。")
    .waitFor({ timeout: 10_000 });
  assert.equal(code.checks.length, checks, "没有表就不发检查");
  await context.close();
}



{
  const { context, code } = await setup();
  const page = await open(context);
  const key = `model/${ID}`;
  const hasTable = (name) =>
    code.stashes.get(key)?.definition.native.cubes.some((c) => c.name === name);
  const dialog = page.getByTestId("apply-dialog");
  const applyNow = async () => {
    code.setCheck({});
    await applyButton(page).click();
    await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 10_000 });
    await dialog.getByTestId("apply-submit").click();
    await dialog.waitFor({ state: "detached", timeout: 10_000 });
  };
  const applied = (n) =>
    until(() => code.resources.get(key)?.version === n, `第 ${n - 1} 次应用没有上线`);
  await pasteTable(page, "orders_2");
  await until(() => hasTable("orders_2"), "改动没进暂存");
  const version = code.resources.get(key)?.version ?? 0;
  await applyNow();
  await pasteTable(page, "orders_3");
  await until(() => hasTable("orders_3"), "构建期间的改动没进暂存");
  await applied(version + 1);
  await page.waitForTimeout(3000);
  await page.locator('.react-flow__node[data-id="orders_3"]').waitFor();
  assert.ok(hasTable("orders_3"), "构建期间的改动留在暂存里");
  await pasteTable(page, "orders_4");
  await until(() => hasTable("orders_4"), "上线后接着写暂存");
  assert.equal(await page.getByTestId("stash-conflict").count(), 0, "不报在别处改过");

  await applyNow();
  const theirs = structuredClone(code.stashes.get(key).definition);
  theirs.name = "别的标签页";
  code.bumpStash("model", ID, theirs);
  await applied(version + 2);
  await page.waitForTimeout(3000);
  await pasteTable(page, "orders_5");
  await page.getByTestId("stash-conflict").waitFor({ timeout: 10_000 });
  assert.equal(code.stashes.get(key).definition.name, "别的标签页", "不盖别的标签页的暂存");
  await context.close();
}



{
  const { context, code } = await setup();
  const page = await open(context);
  const key = `model/${ID}`;
  const dialog = page.getByTestId("apply-dialog");
  const node = (name) => page.locator(`.react-flow__node[data-id="${name}"]`);
  const hasTable = (name) =>
    code.stashes.get(key)?.definition.native.cubes.some((c) => c.name === name);
  const down = { status: 503, json: { detail: { code: "UNAVAILABLE", message: "断网" } } };
  let failPut = false;
  let failGet = false;
  let held = null;
  let gets = 0;
  await context.route(`**/code/stash/model/${ID}`, async (route) => {
    const method = route.request().method();
    if (method === "PUT" && failPut) return route.fulfill(down);
    if (method === "GET") {
      gets += 1;
      if (failGet) return route.fulfill(down);
      if (held) await held;
    }
    return route.fallback();
  });
  let version = code.resources.get(key)?.version ?? 0;
  const apply = async (during) => {
    code.setCheck({});
    await applyButton(page).click();
    await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 10_000 });
    await dialog.getByTestId("apply-submit").click();
    await dialog.waitFor({ state: "detached", timeout: 10_000 });
    await during();
    version += 1;
    await until(() => code.resources.get(key)?.version === version, "应用没有上线");
  };


  await pasteTable(page, "orders_2");
  await until(() => hasTable("orders_2"), "改动没进暂存");
  failPut = true;
  await apply(() => pasteTable(page, "orders_3"));
  await page.waitForTimeout(4000);
  await node("orders_3").waitFor({ timeout: 5_000 });
  failPut = false;
  await pasteTable(page, "orders_4");
  await until(() => hasTable("orders_4") && hasTable("orders_3"), "恢复后没接着写暂存");


  let release;
  held = new Promise((r) => (release = r));
  const before = gets;
  await apply(async () => {});
  await until(() => gets > before, "上线后没有读暂存");
  await pasteTable(page, "orders_5");
  release();
  held = null;
  await page.waitForTimeout(3000);
  await node("orders_5").waitFor({ timeout: 5_000 });


  failGet = true;
  await apply(async () => {
    await pasteTable(page, "orders_6");
    await until(() => hasTable("orders_6"), "构建期间的改动没进暂存");
  });
  await page.waitForTimeout(4000);
  await node("orders_6").waitFor({ timeout: 5_000 });
  failGet = false;
  await pasteTable(page, "orders_7");
  await until(() => hasTable("orders_7"), "读暂存失败之后接着写暂存");
  assert.equal(await page.getByTestId("stash-conflict").count(), 0, "版本号没丢，不报冲突");
  await context.close();
}




{
  const { context, code } = await setup();
  const page = await open(context);
  const key = `model/${ID}`;
  const dialog = page.getByTestId("apply-dialog");
  const hasTable = (name) =>
    code.stashes.get(key)?.definition.native.cubes.some((c) => c.name === name);
  let hold = null;
  let held = 0;
  await context.route(`**/code/stash/model/${ID}`, async (route) => {
    if (route.request().method() === "GET" && hold) {
      held += 1;
      await hold;
    }
    return route.fallback();
  });
  const submit = async () => {
    code.setCheck({});
    await applyButton(page).click();
    await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 10_000 });
    await dialog.getByTestId("apply-submit").click();
    await dialog.waitFor({ state: "detached", timeout: 10_000 });
  };
  const version = code.resources.get(key)?.version ?? 0;
  const live = (n) => until(() => code.resources.get(key)?.version === n, `第 ${n} 版没上线`);
  await pasteTable(page, "orders_2");
  await until(() => hasTable("orders_2"), "改动没进暂存");
  await submit();
  await pasteTable(page, "orders_3");
  await live(version + 1);
  await page.waitForTimeout(3000);
  await submit();

  let release;
  hold = new Promise((resolve) => (release = resolve));
  await pasteTable(page, "orders_4");
  await live(version + 2);
  await until(() => held > 0, "上线后没读暂存");
  const theirs = structuredClone(code.resources.get(key).definition);
  theirs.name = "同事改的";
  code.bumpResource("model", ID, theirs);
  hold = null;
  release();
  await page.waitForTimeout(3000);
  await node(page, "orders_4").waitFor({ timeout: 5_000 });
  code.setCheck({});
  await applyButton(page).click();
  await dialog.getByTestId("apply-conflict").waitFor({ timeout: 20_000 });
  await context.close();
}



{
  const { context, code } = await setup();
  const page = await open(context);
  const key = `model/${ID}`;
  const dialog = page.getByTestId("apply-dialog");
  let broken = false;
  await context.route(
    (url) => url.pathname.endsWith(`/resources/model/${ID}`) && !url.searchParams.has("at"),
    (route) =>
      broken && route.request().method() === "GET"
        ? route.fulfill({ status: 503, json: { detail: { code: "UNAVAILABLE", message: "断网" } } })
        : route.fallback(),
  );
  await pasteTable(page, "orders_2");
  await until(
    () => code.stashes.get(key)?.definition.native.cubes.some((c) => c.name === "orders_2"),
    "改动没进暂存",
  );
  const version = code.resources.get(key)?.version ?? 0;
  code.setCheck({});
  await applyButton(page).click();
  await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 10_000 });
  await dialog.getByTestId("apply-submit").click();
  await dialog.waitFor({ state: "detached", timeout: 10_000 });
  broken = true;
  await until(() => code.resources.get(key)?.version === version + 1, "没有上线");
  await page.waitForTimeout(10_000);
  await node(page, "orders_2").waitFor({ timeout: 5_000 });
  await context.close();
}



{
  const { context, code } = await setup();
  const page = await open(context);
  const key = `model/${ID}`;
  const compiled = [];
  await context.route("**/api/v1/spaces/*/code/changes/*/preview/models/*", (route) => {
    compiled.push(route.request().url());
    return route.fulfill({ status: 503, json: { detail: { code: "UNAVAILABLE", message: "x" } } });
  });
  await pasteTable(page, "orders_2");
  await until(
    () => code.stashes.get(key)?.definition.native.cubes.some((c) => c.name === "orders_2"),
    "改动没进暂存",
  );
  await bar(page)
    .getByText(/已暂存/)
    .waitFor({ timeout: 10_000 });
  const theirs = structuredClone(code.stashes.get(key).definition);
  theirs.name = "别的标签页";
  code.bumpStash("model", ID, theirs);
  await page.getByRole("tab", { name: "试查询" }).click();
  await page.getByTestId("stash-conflict").waitFor({ timeout: 10_000 });
  assert.equal(compiled.length, 0, "撞了冲突就不预览");
  assert.equal(code.stashes.get(key).definition.name, "别的标签页", "不盖别的标签页的暂存");
  await context.close();
}


{
  const { context, code } = await setup();
  const page = await open(context);
  const compiled = [];
  await context.route("**/api/v1/spaces/*/code/changes/*/preview/models/*", (route) => {
    compiled.push(route.request().url());
    return route.fulfill({ status: 503, json: { detail: { code: "UNAVAILABLE", message: "x" } } });
  });
  await page.waitForTimeout(2000);
  const theirs = structuredClone(code.resources.get(`model/${ID}`).definition);
  theirs.name = "别的标签页";
  code.bumpStash("model", ID, theirs);
  await page.getByRole("tab", { name: "试查询" }).click();
  await page.getByTestId("stash-conflict").waitFor({ timeout: 10_000 });
  assert.equal(compiled.length, 0, "撞了冲突就不预览");
  await context.close();
}

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ model-apply-smoke 通过");
