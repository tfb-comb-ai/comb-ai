









import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures, workflowCode } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];
const spec = {
  nodes: ["start", "fetch", "end"].map((id, i) => ({
    id,
    kind: id === "fetch" ? "http" : id,
    label: id,
    config: id === "fetch" ? { url: "https://example.com", method: "GET" } : {},
    position: { x: 100, y: 40 + i * 150 },
  })),
  edges: [
    { source: "start", target: "fetch" },
    { source: "fetch", target: "end" },
  ],
};

async function setup({ ready = true } = {}) {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 950 },
  });
  const code = workflowCode(spec);
  code.setApplyReady(ready);
  code.setModelApplyReady(ready);
  await installVisualFixtures(context, { code });
  await context.route("**/api/v1/flows/node-types", (r) =>
    r.fulfill({
      json: ["start", "http", "end"].map((kind) => ({
        kind,
        version: "1",
        latest: true,
        config_schema: {},
        default_config: {},
        repeatable: "never",
        local_vars: [],
        literal_fields: [],
      })),
    }),
  );
  const runs = [];
  await context.route("**/code/changes/*/workflows/*/runs", (r) => {
    runs.push(new URL(r.request().url()).pathname);
    return r.fulfill({
      status: 202,
      json: { id: "visual-run", status: "success", workflow_id: "visual", result: null },
    });
  });
  return { context, code, runs };
}

async function open(context) {
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto(`${base}/workflows/edit?id=visual`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.locator('.react-flow__node[data-id="fetch"]').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  return page;
}


async function pasteNode(page) {
  await page.locator('.react-flow__node[data-id="fetch"]').click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await page.locator(".react-flow__node").nth(3).waitFor();
}

const until = async (check, message) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(message);
};
const nodesOf = (definition) => definition?.spec?.nodes?.length ?? 0;


{
  const { context } = await setup({ ready: false });
  const page = await open(context);
  await page.getByRole("button", { name: "保存", exact: true }).waitFor();
  assert.equal(await page.getByTestId("workflow-apply").count(), 0, "不能直接应用时没有“应用”");
  await context.close();
}

const { context, code, runs } = await setup();
const page = await open(context);
const applyButton = page.getByTestId("workflow-apply");


assert.equal(await page.getByRole("button", { name: "保存", exact: true }).count(), 0);
assert.ok(await applyButton.isDisabled(), "没改动时不能应用");
await pasteNode(page);
await page
  .getByTestId("stash-bar")
  .getByText(/已暂存/)
  .waitFor({ timeout: 10_000 });
assert.equal(nodesOf(code.stashes.get("workflow/visual")?.definition), 4);
assert.equal(code.writes.filter((w) => w.kind === "draft").length, 0, "暂存不建草稿");
assert.equal(code.writes.filter((w) => w.method === "PUT" && w.kind === "workflow").length, 0);


await page.getByRole("button", { name: "试运行", exact: true }).click();
await until(() => runs.length > 0, "试运行没有发出去");
assert.match(runs[0], /\/changes\/stash\/workflows\/visual\/runs$/);


await page.reload({ waitUntil: "domcontentloaded" });
await page.locator('.react-flow__node[data-id="fetch"]').waitFor({ timeout: 120_000 });
const resume = page.getByTestId("stash-resume");
await resume.waitFor({ timeout: 20_000 });
assert.equal(await page.locator(".react-flow__node").count(), 3, "问之前显示线上的");
await resume.getByRole("button", { name: "继续编辑" }).click();
await until(
  async () => (await page.locator(".react-flow__node").count()) === 4,
  "继续之后没换成暂存",
);


await applyButton.click();
const dialog = page.getByTestId("apply-dialog");
await dialog.getByText("应用工作流「估值数据核对」").waitFor({ timeout: 10_000 });
await dialog.getByText(/检查通过/).waitFor({ timeout: 10_000 });
assert.equal(code.checks.at(-1).items[0].kind, "workflow");
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
await page
  .locator('[data-testid="apply-progress"][data-state="applied"]')
  .waitFor({ timeout: 20_000 });
assert.equal(code.stashes.has("workflow/visual"), false, "上线后服务端清掉了暂存");
assert.equal(nodesOf(code.resources.get("workflow/visual").definition), 4, "线上就是这份");
assert.equal(code.writes.filter((w) => w.kind === "draft").length, 0, "从头到尾没写草稿");



const go = (path) => page.evaluate((p) => window.next.router.push(p), path);
const nodeCount = () => page.locator(".react-flow__node").count();
const paste = async () => {
  const n = await nodeCount();

  await page.locator('.react-flow__node[data-id="fetch"]').click({ position: { x: 12, y: 12 } });
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await until(async () => (await nodeCount()) === n + 1, "没粘贴出节点");
};
const away = async () => {
  await go("/data-factory");
  await page.waitForTimeout(2000);
  await go("/workflows/edit?id=visual");
  await page.locator('.react-flow__node[data-id="fetch"]').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(2000);
};
await paste();
await away();
assert.equal(await resume.count(), 0, "切回来不问继续 / 放弃");
assert.equal(await nodeCount(), 5, "画布还是切走前的");
await until(
  () => nodesOf(code.stashes.get("workflow/visual")?.definition) === 5,
  "切走前的改动没写进暂存",
);


const other = structuredClone(code.stashes.get("workflow/visual").definition);
other.name = "别的窗口改的";
code.bumpStash("workflow", "visual", other);
await away();
await resume.waitFor({ timeout: 20_000 });
await resume.getByRole("button", { name: "继续编辑" }).click();
await resume.waitFor({ state: "detached" });


await paste();
await until(() => nodesOf(code.stashes.get("workflow/visual")?.definition) === 6, "改动没进暂存");
await applyButton.click();
await dialog.getByText(/检查通过/).waitFor({ timeout: 10_000 });
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
await paste();
await until(
  () => nodesOf(code.stashes.get("workflow/visual")?.definition) === 7,
  "构建期间的改动没进暂存",
);
await until(() => nodesOf(code.resources.get("workflow/visual").definition) === 6, "没有上线");
await page.waitForTimeout(4000);
assert.equal(await nodeCount(), 7, "上线后画布留着构建期间的修改");
await paste();
await until(
  () => nodesOf(code.stashes.get("workflow/visual")?.definition) === 8,
  "上线后接着写暂存",
);
assert.equal(await page.getByTestId("stash-conflict").count(), 0, "不报在别处改过");



let hold = null;
let held = 0;
await context.route("**/code/stash/workflow/visual", async (route) => {
  if (route.request().method() === "GET" && hold) {
    held += 1;
    await hold;
  }
  return route.fallback();
});
await applyButton.click();
await dialog.getByText(/检查通过/).waitFor({ timeout: 10_000 });
assert.equal(await dialog.getByTestId("apply-conflict").count(), 0, "不和自己上一次应用冲突");
let release;
hold = new Promise((resolve) => (release = resolve));
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached", timeout: 10_000 });
await paste();
await until(() => nodesOf(code.resources.get("workflow/visual").definition) === 8, "没有上线");
await until(() => held > 0, "上线后没读暂存");
const colleague = structuredClone(code.resources.get("workflow/visual").definition);
colleague.name = "同事改的";
code.bumpResource("workflow", "visual", colleague);
hold = null;
release();
await page.waitForTimeout(3000);
assert.equal(await nodeCount(), 9, "画布留着自己的修改");
await applyButton.click();
await dialog.getByTestId("apply-conflict").waitFor({ timeout: 20_000 });



{
  const { context: ctx, code: c } = await setup();
  const p = await open(ctx);
  let broken = false;
  await ctx.route(
    (url) => url.pathname.endsWith("/resources/workflow/visual") && !url.searchParams.has("at"),
    (route) =>
      broken && route.request().method() === "GET"
        ? route.fulfill({ status: 503, json: { detail: { code: "UNAVAILABLE", message: "断网" } } })
        : route.fallback(),
  );
  await pasteNode(p);
  await until(() => nodesOf(c.stashes.get("workflow/visual")?.definition) === 4, "改动没进暂存");
  const d = p.getByTestId("apply-dialog");
  await p.getByTestId("workflow-apply").click();
  await d.getByText(/检查通过/).waitFor({ timeout: 10_000 });
  await d.getByTestId("apply-submit").click();
  await d.waitFor({ state: "detached", timeout: 10_000 });
  broken = true;
  await until(() => nodesOf(c.resources.get("workflow/visual").definition) === 4, "没有上线");
  await p.waitForTimeout(10_000);
  assert.equal(await p.locator(".react-flow__node").count(), 4, "画布还是应用的那份");

  broken = false;
  await p.evaluate((path) => window.next.router.push(path), "/data-factory");
  await p.waitForURL(/\/data-factory/, { timeout: 60_000 });
  await p.locator('.react-flow__node[data-id="fetch"]').waitFor({ state: "detached" });
  await p.evaluate((path) => window.next.router.push(path), "/workflows/edit?id=visual");
  await p.locator('.react-flow__node[data-id="fetch"]').waitFor({ timeout: 60_000 });
  await p.waitForTimeout(4000);
  assert.ok(await p.getByTestId("workflow-apply").isDisabled(), "读失败之后回来还算未保存");
  await ctx.close();
}


{
  const { context: ctx, code: c } = await setup();
  const p = await open(ctx);
  let hold = null;
  await ctx.route("**/code/applies/*", async (route) => {
    if (route.request().method() === "GET" && hold) await hold;
    return route.fallback();
  });
  await pasteNode(p);
  await until(() => nodesOf(c.stashes.get("workflow/visual")?.definition) === 4, "改动没进暂存");
  const d = p.getByTestId("apply-dialog");
  await p.getByTestId("workflow-apply").click();
  await d.getByText(/检查通过/).waitFor({ timeout: 10_000 });
  let release;
  hold = new Promise((resolve) => (release = resolve));
  await d.getByTestId("apply-submit").click();
  await d.waitFor({ state: "detached", timeout: 10_000 });
  await pasteNode(p);
  await p.locator(".react-flow__node").nth(4).waitFor();
  await until(
    () => nodesOf(c.stashes.get("workflow/visual")?.definition) === 5,
    "构建期间的改动没进暂存",
  );
  await p.locator('.react-flow__node[data-id="fetch"]').click({ position: { x: 12, y: 12 } });
  await p.keyboard.press("ControlOrMeta+z");
  await p.locator(".react-flow__node").nth(4).waitFor({ state: "detached" });
  await until(
    () => nodesOf(c.stashes.get("workflow/visual")?.definition) === 4,
    "撤销后暂存还留着撤掉的节点",
  );
  hold = null;
  release();
  await ctx.close();
}



for (const ahead of [3, 1]) {
  const { context: ctx, code: c } = await setup();
  const p = await open(ctx);
  await pasteNode(p);
  await until(() => nodesOf(c.stashes.get("workflow/visual")?.definition) === 4, "改动没进暂存");
  const d = p.getByTestId("apply-dialog");
  await p.getByTestId("workflow-apply").click();
  await d.getByText(/检查通过/).waitFor({ timeout: 10_000 });
  await d.getByTestId("apply-submit").click();
  await d.waitFor({ state: "detached", timeout: 10_000 });
  const puts = () => c.writes.filter((w) => w.method === "PUT" && w.kind === "stash").length;
  const before = puts();
  await p.evaluate((path) => window.next.router.push(path), "/data-factory");
  await p.waitForURL(/\/data-factory/, { timeout: 60_000 });
  await p.locator('.react-flow__node[data-id="fetch"]').waitFor({ state: "detached" });

  for (let i = 0; i < ahead; i++) c.handle("GET", "/spaces/visual-space/code/applies/apply-1");
  await p.evaluate((path) => window.next.router.push(path), "/workflows/edit?id=visual");
  await p.locator('.react-flow__node[data-id="fetch"]').waitFor({ timeout: 60_000 });
  await p
    .locator('[data-testid="apply-progress"][data-state="applied"]')
    .waitFor({ timeout: 20_000 });
  assert.equal(nodesOf(c.resources.get("workflow/visual").definition), 4, "上线了");
  await p.waitForTimeout(4000);
  assert.equal(await p.locator(".react-flow__node").count(), 4, "画布还是应用的那份");
  assert.ok(await p.getByTestId("workflow-apply").isDisabled(), `没东西可应用（${ahead}）`);
  assert.equal(puts(), before, `回来后没再写一次暂存（${ahead}）`);
  assert.equal(c.stashes.has("workflow/visual"), false, `暂存在上线时清掉了（${ahead}）`);
  await ctx.close();
}

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ workflow-apply-smoke 通过");
