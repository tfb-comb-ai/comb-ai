












import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture, fulfillCode, selectChange } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const ID = "apply_ds";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];

async function setup({ ready, stashed, before }) {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 950 },
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  await installVisualFixtures(context);
  const code = createCodeFixture({
    datasets: {
      [ID]: {
        id: ID,
        name: "应用验收",
        space_id: "visual-space",
        tables: [
          {
            id: "orders",
            name: "订单",
            source: { kind: "sql", sql: "SELECT 1 AS id", inputs: [], query_context: {} },
            columns: [{ column: "id", type: "integer", nullable: true }],
            grain: [],
            storage_mode: "query_ref",
            readiness: "ready",
          },
        ],
      },
    },
  });
  if (stashed) code.bumpStash("dataset", ID, stashed(code));
  code.setApplyReady(ready);
  code.setModelApplyReady(ready);
  await selectChange(context, {
    tenant: undefined,
    actorType: "user",
    actorId: "visual-review",
    spaceId: "visual-space",
    changeId: code.openChange(),
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace("/api/v1", "");
    let body;
    try {
      body = req.postDataJSON();
    } catch {}
    const handled = code.handle(req.method(), path, body, new URL(req.url()).searchParams);
    if (handled) return fulfillCode(route, handled);
    if (path === `/dataset-collections/${ID}`)
      return route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND", message: "数据集不存在", request_id: "v" } },
      });
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.abort();
    return route.fallback();
  });
  await before?.(page);
  await page.goto(`${base}/admin/collections/edit?id=${ID}`);
  const list = page.getByRole("navigation", { name: "数据集表列表" });
  try {
    await list.getByText("订单", { exact: true }).waitFor({ timeout: 60_000 });
  } catch (error) {
    console.log("PAGE TEXT:", (await page.locator("body").innerText()).slice(0, 800));
    throw error;
  }
  await page.waitForTimeout(2000);
  return { context, page, code, list };
}


{
  const { context, page, list } = await setup({ ready: false });
  await list.getByText("订单", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await list.getByText("订单 2", { exact: true }).waitFor();
  assert.equal(await page.getByTestId("dataset-apply").count(), 0, "不能直接应用时没有“应用”");
  await context.close();
}


const { page, code, list } = await setup({ ready: true });
await list.getByText("订单", { exact: true }).click();
await page.keyboard.press("ControlOrMeta+c");
await page.keyboard.press("ControlOrMeta+v");
await list.getByText("订单 2", { exact: true }).waitFor();
const theirs = structuredClone(code.resources.get(`dataset/${ID}`).definition);
theirs.description = "张三改的说明";
code.bumpResource("dataset", ID, theirs);
await page.getByTestId("dataset-apply").click();
const dialog = page.getByTestId("apply-dialog");
await dialog.getByTestId("apply-conflict").waitFor({ timeout: 20_000 });
assert.equal(await dialog.getByTestId("apply-submit").count(), 0, "冲突时没有“应用”");
await dialog.getByTestId("apply-rebase").click();
try {
  await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 20_000 });
} catch (error) {
  console.log(
    "DIALOG:",
    await dialog.count(),
    (await page.locator("body").innerText()).slice(-600),
  );
  console.log("WRITES:", code.writes.map((w) => `${w.method} ${w.kind}`).join(", "));
  throw error;
}
const checked = code.checks.at(-1).items[0];
assert.equal(checked.kind, "dataset");
assert.ok(
  checked.definition.tables.some((t) => t.name === "订单 2"),
  "检查的是编辑器里的定义",
);
assert.ok(
  code.writes.some((w) => w.method === "PUT" && w.kind === "stash"),
  "改动写进编辑暂存",
);
assert.ok(!code.writes.some((w) => w.method === "PUT" && w.kind === "dataset"), "不再存进草稿");
assert.equal(
  await page.getByRole("button", { name: "保存", exact: true }).count(),
  0,
  "没有“保存”",
);
assert.equal(await page.getByTestId("draft-bar").count(), 0, "只有一个主按钮：没有草稿条的“发布”");
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
const sent = code.writes.filter((w) => w.kind === "apply").at(-1).body;
assert.ok(!sent.discard_draft, "不是从草稿里应用");
await page
  .locator('[data-testid="apply-progress"][data-state="applied"]')
  .waitFor({ timeout: 20_000 });
const draft = code.handle("GET", "/spaces/visual-space/code/draft").body;
assert.ok(!draft.items.some((i) => i.kind === "dataset" && i.code === ID), "上线后草稿里不再有它");


const header = page.getByRole("button", { name: /已保存|未保存修改/ });
await page.getByRole("button", { name: /已保存/ }).waitFor({ timeout: 10_000 });
assert.doesNotMatch(await header.innerText(), /未保存修改/, "应用生效后不再算未保存");
assert.ok(await page.getByTestId("dataset-apply").isDisabled(), "没东西可应用时禁用");
await list.getByText("订单", { exact: true }).click();
await page.keyboard.press("ControlOrMeta+c");
await page.keyboard.press("ControlOrMeta+v");
await list.getByText("订单 3", { exact: true }).waitFor();
await page.getByTestId("dataset-apply").click();
await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 20_000 });
assert.equal(await dialog.getByTestId("apply-conflict").count(), 0, "不和自己上一次应用冲突");
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
assert.equal(code.writes.filter((w) => w.kind === "apply").length, 2);

const copyOrders = async (name) => {
  await list.getByText("订单", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await list.getByText(name, { exact: true }).waitFor();
};
await copyOrders("订单 4");
await page
  .locator('[data-testid="apply-progress"][data-state="applied"]')
  .waitFor({ timeout: 20_000 });
const stashed = () => code.stashes.get(`dataset/${ID}`)?.definition?.tables?.map((t) => t.name);
const until = async (check, message) => {
  for (let i = 0; i < 40 && !check(); i++) await page.waitForTimeout(250);
  assert.ok(check(), message);
};
await until(() => stashed()?.includes("订单 4"), "构建期间的修改留在暂存里");
await copyOrders("订单 5");
await until(() => stashed()?.includes("订单 5"), "上线后接着写暂存，不撞成“在别处改过”");
assert.equal(await page.getByText("在另一个标签页里变了").count(), 0, "没有暂存冲突");



const theirs2 = structuredClone(code.resources.get(`dataset/${ID}`).definition);
theirs2.description = "张三又改了";
code.bumpResource("dataset", ID, theirs2);
const go = (path) => page.evaluate((p) => window.next.router.push(p), path);

await go("/data-factory");
await page.waitForURL(/\/data-factory/, { timeout: 60_000 });
await list.waitFor({ state: "hidden", timeout: 60_000 });
await go(`/admin/collections/edit?id=${ID}`);
await page.waitForURL(/\/admin\/collections\/edit/, { timeout: 60_000 });
await list.waitFor({ state: "visible", timeout: 60_000 });
await list.getByText("订单 5", { exact: true }).waitFor({ timeout: 20_000 });
await page.waitForTimeout(2000);
await page.getByTestId("dataset-apply").click();
await dialog.getByTestId("apply-conflict").waitFor({ timeout: 20_000 });


await dialog.getByTestId("apply-rebase").click();
await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 20_000 });
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
const other = code.stashes.get(`dataset/${ID}`);
code.stashes.set(`dataset/${ID}`, {
  ...other,
  definition: { ...other.definition, description: "另一个标签页" },
  revision: other.revision + 1,
  updated_at: new Date().toISOString(),
});
await copyOrders("订单 6");
await page
  .locator('[data-testid="apply-progress"][data-state="applied"]')
  .waitFor({ timeout: 20_000 });
await page.waitForTimeout(2000);
await copyOrders("订单 7");
await page.waitForTimeout(3000);
await page.getByText("在另一个标签页里变了").first().waitFor({ timeout: 10_000 });
assert.equal(
  code.stashes.get(`dataset/${ID}`).definition.description,
  "另一个标签页",
  "别的标签页写的暂存没被盖掉",
);



{
  const { context, page, code, list } = await setup({ ready: true });
  let hold = null;
  let held = 0;
  await page.route(`**/code/stash/dataset/${ID}`, async (route) => {
    if (route.request().method() === "GET" && hold) {
      held += 1;
      await hold;
    }
    return route.fallback();
  });
  const copy = async (name) => {
    await list.getByText("订单", { exact: true }).click();
    await page.keyboard.press("ControlOrMeta+c");
    await page.keyboard.press("ControlOrMeta+v");
    await list.getByText(name, { exact: true }).waitFor();
  };
  const dialog = page.getByTestId("apply-dialog");
  await copy("订单 2");
  await page.getByTestId("dataset-apply").click();
  await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 20_000 });
  let release;
  hold = new Promise((resolve) => (release = resolve));
  await dialog.getByTestId("apply-submit").click();
  await dialog.waitFor({ state: "detached", timeout: 10_000 });
  await copy("订单 3");
  for (let i = 0; i < 80 && !held; i++) await page.waitForTimeout(250);
  assert.ok(held, "上线后没读暂存");
  const theirs = structuredClone(code.resources.get(`dataset/${ID}`).definition);
  theirs.description = "同事改的";
  code.bumpResource("dataset", ID, theirs);
  hold = null;
  release();
  await page.waitForTimeout(3000);
  await page.getByTestId("dataset-apply").click();
  await dialog.getByTestId("apply-conflict").waitFor({ timeout: 20_000 });
  await context.close();
}


{
  const { context, page, code, list } = await setup({ ready: true });
  const tables = () => code.stashes.get(`dataset/${ID}`)?.definition?.tables?.map((t) => t.name);
  await list.getByText("订单", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await list.getByText("订单 2", { exact: true }).waitFor();
  for (let i = 0; i < 40 && !tables()?.includes("订单 2"); i++) await page.waitForTimeout(250);
  assert.ok(tables()?.includes("订单 2"), "改动没进暂存");
  await list.getByText("订单", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await list.getByText("订单 2", { exact: true }).waitFor({ state: "detached" });
  for (let i = 0; i < 40 && tables()?.includes("订单 2"); i++) await page.waitForTimeout(250);
  assert.deepEqual(tables(), ["订单"], "撤销后暂存还留着撤掉的表");
  await context.close();
}



{
  const { context, page, code, list } = await setup({ ready: true });
  let fail = false;
  let failed = 0;
  await page.route(`**/code/stash/dataset/${ID}`, async (route) => {
    if (route.request().method() === "GET" && fail) {
      fail = false;
      failed += 1;
      return route.fulfill({
        status: 503,
        json: { detail: { code: "UNAVAILABLE", message: "断网" } },
      });
    }
    return route.fallback();
  });
  const copy = async (name) => {
    await list.getByText("订单", { exact: true }).click();
    await page.keyboard.press("ControlOrMeta+c");
    await page.keyboard.press("ControlOrMeta+v");
    await list.getByText(name, { exact: true }).waitFor();
  };
  const tables = () => code.stashes.get(`dataset/${ID}`)?.definition?.tables?.map((t) => t.name);
  const dialog = page.getByTestId("apply-dialog");
  await copy("订单 2");
  await page.getByTestId("dataset-apply").click();
  await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 20_000 });
  fail = true;
  await dialog.getByTestId("apply-submit").click();
  await dialog.waitFor({ state: "detached", timeout: 10_000 });
  await copy("订单 3");
  await page
    .locator('[data-testid="apply-progress"][data-state="applied"]')
    .waitFor({ timeout: 20_000 });
  for (let i = 0; i < 40 && !failed; i++) await page.waitForTimeout(250);
  assert.ok(failed, "上线后没读暂存");
  await page.waitForTimeout(2000);
  await copy("订单 4");
  for (let i = 0; i < 40 && !tables()?.includes("订单 4"); i++) await page.waitForTimeout(250);
  assert.ok(tables()?.includes("订单 4"), "读暂存失败后接着写不进暂存");
  assert.equal(await page.getByText("在另一个标签页里变了").count(), 0, "读失败被当成没有暂存");
  await context.close();
}



{
  const { context, page, code, list } = await setup({
    ready: true,
    stashed: (code) => {
      const d = structuredClone(code.resources.get(`dataset/${ID}`).definition);
      d.tables.push({ ...d.tables[0], id: "orders_2", name: "订单 2" });
      return d;
    },
  });
  const tables = () => code.stashes.get(`dataset/${ID}`)?.definition?.tables?.map((t) => t.name);
  await list.getByText("订单 2", { exact: true }).waitFor({ timeout: 20_000 });
  await page.waitForTimeout(1000);
  assert.ok(
    !(await page.getByTestId("dataset-apply").isDisabled()),
    "续上和线上不同的暂存，不用再预览就能应用",
  );
  await list.getByText("订单", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await list.getByText("订单 2", { exact: true }).waitFor({ state: "detached" });
  for (let i = 0; i < 40 && tables()?.includes("订单 2"); i++) await page.waitForTimeout(250);
  assert.deepEqual(tables(), ["订单"], "撤销回线上后暂存还留着续上的修改");
  await context.close();
}


{
  const { context, page } = await setup({
    ready: true,
    stashed: (code) => structuredClone(code.resources.get(`dataset/${ID}`).definition),
  });
  await page.waitForTimeout(2000);
  await page.getByRole("button", { name: /已保存/ }).waitFor({ timeout: 10_000 });
  assert.ok(await page.getByTestId("dataset-apply").isDisabled(), "和线上一样却当成有修改");
  await context.close();
}



{
  const { context, page, code, list } = await setup({ ready: true });
  let hold = null;
  let held = 0;
  await page.route(`**/code/stash/dataset/${ID}`, async (route) => {
    if (route.request().method() === "GET" && hold) {
      held += 1;
      await hold;
    }
    return route.fallback();
  });
  const dialog = page.getByTestId("apply-dialog");
  await list.getByText("订单", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await list.getByText("订单 2", { exact: true }).waitFor();
  await page.getByTestId("dataset-apply").click();
  await dialog.getByText(/没有会坏的报表/).waitFor({ timeout: 20_000 });
  let release;
  hold = new Promise((resolve) => (release = resolve));
  await dialog.getByTestId("apply-submit").click();
  await dialog.waitFor({ state: "detached", timeout: 10_000 });
  for (let i = 0; i < 80 && !held; i++) await page.waitForTimeout(250);
  assert.ok(held, "上线后没读暂存");
  await page.waitForTimeout(5000);
  hold = null;
  release();
  await page.waitForTimeout(4000);
  const conflicts = code.writes.filter((w) => w.kind === "stash").length;
  assert.equal(await page.getByText("保存失败，请重试").count(), 0, "上线后预览写暂存撞了冲突");
  assert.equal(
    await page.getByText("在另一个标签页里变了").count(),
    0,
    `暂存冲突（写了 ${conflicts} 次）`,
  );
  await context.close();
}


{
  let release;
  let held = 0;
  const gate = new Promise((resolve) => (release = resolve));
  const pending = setup({
    ready: true,
    stashed: (code) => {
      const d = structuredClone(code.resources.get(`dataset/${ID}`).definition);
      d.tables.push({ ...d.tables[0], id: "orders_2", name: "订单 2" });
      return d;
    },
    before: (page) =>
      page.route(`**/code/stash/dataset/${ID}`, async (route) => {
        if (route.request().method() === "GET") {
          held += 1;
          await gate;
        }
        return route.fallback();
      }),
  });
  for (let i = 0; i < 120 && !held; i++) await new Promise((resolve) => setTimeout(resolve, 250));
  assert.ok(held, "页面没读暂存");
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const editable = await (
    await browser.contexts().at(-1).pages()
  )[0]
    .getByRole("navigation", { name: "数据集表列表" })
    .isVisible();
  release();
  const { context, list } = await pending;
  assert.equal(editable, false, "暂存读到之前表清单就能改");
  await list.getByText("订单 2", { exact: true }).waitFor({ timeout: 20_000 });
  await context.close();
}

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ dataset-apply-smoke 通过");
