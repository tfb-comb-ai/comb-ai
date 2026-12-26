












import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture, selectChange } from "./code-fixtures.mjs";
import { installModelFixtures, sampleDraft } from "./semantic-model-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const IDENTITY = { tenant: "default", actorType: "user", actorId: "visual-review" };

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});

const decorations = (page) =>
  page.evaluate(() => ({
    changed: document.querySelectorAll(".cm-changedLine, .cm-insertedLine").length,
    deleted: document.querySelectorAll(".cm-deletedChunk").length,
  }));
const count = async (page) => (await page.locator('[data-slot="diff-count"]').innerText()).trim();
const waitForEditor = (page) => page.locator(".cm-content").first().waitFor({ timeout: 60_000 });

async function newContext() {
  const context = await browser.newContext({
    viewport: { width: 1500, height: 950 },
    locale: "zh-CN",
  });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  return { context, page, problems };
}


{
  const { context, page, problems } = await newContext();
  const code = createCodeFixture({ spaceId: SPACE });
  const change = code.openChange("改 YAML");
  const main = { "models/m.yaml": "a: 1\nb: 2\nc: 3\n" };
  const work = { "models/m.yaml": "a: 1\nb: 20\nc: 3\nd: 4\n", "models/new.yaml": "x: 1\n" };
  const versions = {};
  const blob = (path) => `blob-${path}-${versions[path] ?? 1}`;
  await installVisualFixtures(context, { code });
  await context.route("**/api/v1/spaces/*/code/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const rest = url.pathname.replace(/^.*\/code/, "");
    const reply = (json) => route.fulfill({ status: 200, json });
    const ref = url.searchParams.get("change");
    const path = url.searchParams.get("path") ?? "";
    if (rest === "/tree" && request.method() === "GET") {
      const files = ref ? work : main;
      return reply({
        commit: "a".repeat(40),
        files: Object.keys(files).map((p) => ({ path: p, blob: blob(p) })),
      });
    }
    if (rest === "/file" && request.method() === "GET") {
      const files = ref ? work : main;
      return reply({ path, blob: blob(path), content: files[path] ?? "" });
    }
    if (rest === `/changes/${change}/files` && request.method() === "PUT") {
      const body = request.postDataJSON();
      work[body.path] = body.content;
      versions[body.path] = (versions[body.path] ?? 1) + 1;
      return reply({ path: body.path, blob: blob(body.path), content: body.content });
    }
    if (rest === `/changes/${change}/diff/file`) {
      return reply({
        path,
        status: path in main ? "modified" : "added",
        original: main[path] ?? null,
        modified: work[path] ?? null,
      });
    }

    if (rest === "/history") return reply([]);
    if (rest === `/changes/${change}/impact`) return reply({ affected: [], changed: [] });
    if (rest === `/changes/${change}/check`) return reply({ issues: [] });
    return route.fallback();
  });
  await selectChange(context, { ...IDENTITY, spaceId: SPACE, changeId: change });

  await page.goto(`${base}/code?change=${change}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByRole("treeitem").getByRole("button", { name: "m.yaml", exact: true }).click();
  await waitForEditor(page);
  const bar = page.locator('[data-slot="diff-bar"]');
  await bar.waitFor({ timeout: 30_000 });
  assert.equal(await count(page), "2 处改动", "改了 b 一行、加了 d 一行，两处");
  let marks = await decorations(page);
  assert.ok(marks.changed >= 2, `变了的行有改动装饰：${JSON.stringify(marks)}`);
  assert.ok(marks.deleted >= 1, `被改掉的旧行以内联块显示：${JSON.stringify(marks)}`);
  assert.equal(
    await bar.locator('[data-mode="live"]').getAttribute("aria-pressed"),
    "true",
    "和线上不一样，默认对比线上版本",
  );


  await bar.getByRole("button", { name: "下一处改动" }).click();
  assert.match(await page.locator(".cm-activeLine").first().innerText(), /b: 20/);


  assert.match(await page.locator(".cm-content").first().innerText(), /b: 2\nb: 20/);
  await bar.locator('[data-mode="off"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".cm-deletedChunk").length === 0);
  marks = await decorations(page);
  assert.deepEqual(marks, { changed: 0, deleted: 0 });
  assert.equal(
    (await page.locator(".cm-content").first().innerText()).trimEnd(),
    "a: 1\nb: 20\nc: 3\nd: 4",
    "关掉后正文就是文件本身",
  );
  assert.equal(await page.locator('[data-slot="diff-count"]').count(), 0);

  assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.diff.v1")), "off");


  await bar.locator('[data-mode="live"]').click();
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("z: 0\n");
  await page.waitForFunction(
    () => document.querySelector('[data-slot="diff-count"]')?.textContent?.includes("3"),
    null,
    { timeout: 15_000 },
  );
  assert.equal(await count(page), "3 处改动");


  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => !document.querySelector('[aria-label="未保存"]'), null, {
    timeout: 15_000,
  });
  assert.equal(
    await bar.locator('[data-mode="saved"]').count(),
    0,
    "没有未保存的修改，不提供“已保存”",
  );


  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("y: 9\n");
  await bar.locator('[data-mode="saved"]').waitFor({ timeout: 15_000 });
  await bar.locator('[data-mode="saved"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-slot="diff-count"]')?.textContent?.includes("1"),
    null,
    { timeout: 15_000 },
  );
  assert.equal(await count(page), "1 处改动", "只看这一笔没保存的");


  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("treeitem").getByRole("button", { name: "m.yaml", exact: true }).click();
  await waitForEditor(page);
  await page.locator('[data-slot="diff-bar"]').waitFor({ timeout: 30_000 });
  assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.diff.v1")), "on");


  await page.getByRole("treeitem").getByRole("button", { name: "new.yaml", exact: true }).click();
  await page.locator('[data-slot="diff-new"]').waitFor({ timeout: 30_000 });
  assert.match(await page.locator('[data-slot="diff-new"]').innerText(), /新建（线上没有）/);
  assert.equal((await decorations(page)).changed, 0);


  await page.goto(`${base}/code`, { waitUntil: "domcontentloaded" });
  await page.getByRole("treeitem").getByRole("button", { name: "m.yaml", exact: true }).click();
  await waitForEditor(page);
  assert.equal(await page.locator('[data-slot="diff-bar"]').count(), 0);
  assert.deepEqual(problems, []);
  await context.close();
}


{
  const { context, page, problems } = await newContext();
  const id = "diff_model";
  const state = await installModelFixtures(context, id, {
    mutate: (draft) => {
      draft.space_id = SPACE;
    },
  });
  const code = state.code;

  const live = sampleDraft(id);
  live.space_id = SPACE;
  live.native.cubes[0].title = "订单（线上）";
  code.setLive("model", id, live);
  await selectChange(context, { ...IDENTITY, spaceId: SPACE, changeId: code.openChange("改模型") });

  await page.goto(`${base}/models/edit?id=${id}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByRole("tab", { name: "代码" }).click();
  await waitForEditor(page);
  const bar = page.locator('[data-slot="diff-bar"]');
  await bar.waitFor({ timeout: 30_000 });
  assert.equal(await count(page), "1 处改动", "只有订单表的标题变了");
  const marks = await decorations(page);
  assert.ok(marks.changed >= 1 && marks.deleted >= 1, JSON.stringify(marks));

  await page.getByRole("tab", { name: "JSON" }).click();
  await page.waitForFunction(
    () => document.querySelector('[data-slot="diff-count"]')?.textContent?.includes("1"),
    null,
    { timeout: 15_000 },
  );
  assert.equal(await count(page), "1 处改动");
  assert.deepEqual(problems, []);
  await context.close();
}


{
  const { context, page, problems } = await newContext();
  const entry = (sql) => ({
    id: "orders",
    name: "订单",
    source: { kind: "sql", sql },
    columns: [],
    grain: [],
    storage_mode: "materialized",
  });
  const draft = {
    id: "diff_prep",
    name: "销售数据准备",
    space_id: SPACE,
    tables: [entry("select 2 as id")],
  };
  const code = createCodeFixture({ spaceId: SPACE, datasets: { diff_prep: draft } });

  code.setLive("dataset", "diff_prep", { ...draft, tables: [entry("select 1 as id")] });
  await installVisualFixtures(context, { code });

  await context.route("**/api/v1/dataset-collections/diff_prep", (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: "NOT_FOUND", message: "数据集不存在", request_id: "v" } },
    }),
  );
  await selectChange(context, {
    ...IDENTITY,
    spaceId: SPACE,
    changeId: code.openChange("改数据集"),
  });

  await page.goto(`${base}/admin/collections/edit?id=diff_prep`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByRole("tab", { name: "代码", exact: true }).click();
  await waitForEditor(page);
  const bar = page.locator('[data-slot="diff-bar"]');
  await bar.waitFor({ timeout: 30_000 });
  assert.equal(await count(page), "1 处改动", "只有订单表的 SQL 变了");
  const marks = await decorations(page);
  assert.ok(marks.changed >= 1 && marks.deleted >= 1, JSON.stringify(marks));
  await bar.locator('[data-mode="off"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".cm-deletedChunk").length === 0);
  assert.deepEqual(await decorations(page), { changed: 0, deleted: 0 });
  assert.deepEqual(problems, []);
  await context.close();
}


{
  const { context, page, problems } = await newContext();
  const code = createCodeFixture({ spaceId: SPACE });
  const change = code.openChange("助手改文件");
  const main = { "models/m.yaml": "a: 1\n" };
  const work = { "models/m.yaml": "a: 1\n" };
  const versions = { "models/m.yaml": 1 };
  const blob = (path) => `blob-${path}-${versions[path]}`;
  await installVisualFixtures(context, { code });
  await context.route("**/api/v1/spaces/*/code/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const rest = url.pathname.replace(/^.*\/code/, "");
    const reply = (json) => route.fulfill({ status: 200, json });
    const ref = url.searchParams.get("change");
    const path = url.searchParams.get("path") ?? "";
    if (rest === "/tree" && request.method() === "GET")
      return reply({
        commit: "a".repeat(40),
        files: Object.keys(ref ? work : main).map((p) => ({ path: p, blob: blob(p) })),
      });
    if (rest === "/file" && request.method() === "GET")
      return reply({ path, blob: blob(path), content: (ref ? work : main)[path] ?? "" });
    if (rest === `/changes/${change}/diff/file`)
      return reply({
        path,
        status: "modified",
        original: main[path] ?? null,
        modified: work[path],
      });
    if (rest === "/history") return reply([]);
    if (rest === `/changes/${change}/impact`) return reply({ affected: [], changed: [] });
    if (rest === `/changes/${change}/check`) return reply({ issues: [] });
    return route.fallback();
  });
  await selectChange(context, { ...IDENTITY, spaceId: SPACE, changeId: change });

  const externalWrite = async (content) => {
    work["models/m.yaml"] = content;
    versions["models/m.yaml"] += 1;


    await page.locator("section div.ml-auto button:has(svg.lucide-refresh-cw)").first().click();
  };
  const text = async () => (await page.locator(".cm-content").first().innerText()).trimEnd();

  await page.goto(`${base}/code?change=${change}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByRole("treeitem").getByRole("button", { name: "m.yaml", exact: true }).click();
  await waitForEditor(page);
  assert.equal(await text(), "a: 1");


  await externalWrite("a: 1\nb: 2\n");
  await page.waitForFunction(
    () => document.querySelector(".cm-content")?.textContent?.includes("b: 2"),
    null,
    { timeout: 15_000 },
  );
  assert.equal(await page.locator('[data-slot="file-stale"]').count(), 0);


  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("mine: true\n");
  await externalWrite("a: 1\nb: 2\nc: 3\n");
  await page.locator('[data-slot="file-stale"]').waitFor({ timeout: 15_000 });
  assert.match(await text(), /mine: true/, "没保存的修改还在");
  assert.doesNotMatch(await text(), /c: 3/, "不悄悄覆盖成对方的版本");
  await page
    .locator('[data-slot="file-stale"]')
    .getByRole("button", { name: "重新读取最新的" })
    .click();
  await page.getByRole("alertdialog").getByRole("button").last().click();
  await page.waitForFunction(
    () => document.querySelector(".cm-content")?.textContent?.includes("c: 3"),
    null,
    { timeout: 15_000 },
  );
  assert.doesNotMatch(await text(), /mine: true/);
  assert.equal(await page.locator('[data-slot="file-stale"]').count(), 0, "读新的之后提示消失");
  assert.deepEqual(problems, []);
  await context.close();
}


{
  const { context, page, problems } = await newContext();
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const code = createCodeFixture({ spaceId: SPACE });
  const change = code.openChange("左右对比");
  const main = {
    "models/m.yaml": "a: 1\nb: 2\nc: 3\n",
    "docs/README.md": "# 说明\n\n> [!NOTE]\n> 见 [模型](../models/m.yaml#L2)。\n",
  };
  const work = { ...main, "models/m.yaml": "a: 1\nb: 20\nc: 3\nd: 4\n" };
  await installVisualFixtures(context, { code });
  await context.route("**/api/v1/spaces/*/code/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const rest = url.pathname.replace(/^.*\/code/, "");
    const reply = (json) => route.fulfill({ status: 200, json });
    const ref = url.searchParams.get("change");
    const path = url.searchParams.get("path") ?? "";
    const files = ref ? work : main;
    if (rest === "/tree" && request.method() === "GET")
      return reply({
        commit: "a".repeat(40),
        files: Object.keys(files).map((p) => ({ path: p, blob: `blob-${p}` })),
      });
    if (rest === "/file" && request.method() === "GET")
      return reply({ path, blob: `blob-${path}`, content: files[path] ?? "" });
    if (rest === `/changes/${change}/diff/file`)
      return reply({
        path,
        status: "modified",
        original: main[path] ?? null,
        modified: work[path] ?? null,
      });
    if (rest === "/history") return reply([]);
    if (rest === `/changes/${change}/impact`) return reply({ affected: [], changed: [] });
    if (rest === `/changes/${change}/check`) return reply({ issues: [] });
    return route.fallback();
  });
  await selectChange(context, { ...IDENTITY, spaceId: SPACE, changeId: change });

  await page.goto(`${base}/code?change=${change}&file=models%2Fm.yaml#L3`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await waitForEditor(page);
  await page.waitForFunction(() =>
    /c: 3/.test(document.querySelector(".cm-activeLine")?.textContent ?? ""),
  );

  await page
    .locator(".cm-content .cm-line", { hasText: "b: 20" })
    .first()
    .click({ button: "right" });
  await page.locator('[data-action="code-copy-line"]').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "models/m.yaml:2");

  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("F7");
  assert.match(await page.locator(".cm-activeLine").first().innerText(), /b: 20/, "F7 跳到第一处");

  await page.locator('[data-action="diff-layout"]').click();
  await page.locator('[data-slot="split-diff"] .cm-mergeView').waitFor();
  assert.equal(await page.locator('[data-slot="split-diff"] .cm-editor').count(), 2);
  assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.diff.layout.v1")), "split");
  await page.screenshot({ path: `${process.env.SHOT_DIR || "."}/code-split-diff.png` });
  await page.locator('[data-action="diff-layout"]').click();
  await page.locator('[data-slot="split-diff"]').waitFor({ state: "detached" });

  await page.getByRole("treeitem").getByRole("button", { name: "README.md", exact: true }).click();
  await page.locator('[data-mode-option="preview"]').click();
  await page.locator('[data-slot="code-markdown-preview"] [data-callout="note"]').waitFor();
  await page.screenshot({ path: `${process.env.SHOT_DIR || "."}/code-markdown-preview.png` });
  await page.locator('[data-repo-link="models/m.yaml"]').click();
  await page.waitForFunction(() =>
    /b: 20/.test(document.querySelector(".cm-activeLine")?.textContent ?? ""),
  );

  assert.match(
    (await page.locator('[data-action="open-in-workbench"]').getAttribute("href")) ?? "",
    /repofile%3Avisual-space%2Fmodels%2Fm\.yaml%40change%3A/,
  );
  assert.deepEqual(problems, []);
  await context.close();
}

await browser.close();
console.log("✅ code-diff-smoke 通过");
