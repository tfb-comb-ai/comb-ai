
















import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { createCodeFixture, reportIdOf } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const now = () => new Date().toISOString();
const SPACE = "visual-space";
const SID = "33333333-3333-4333-8333-333333333333";
const AID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const PAGE = `<!doctype html><html data-style="light"><body><main style="padding:24px">
<section data-card="trend" data-card-title="月度趋势" style="height:140px;border:1px solid #bbb;padding:8px">
<p id="t">趋势内容</p></section>
<section data-card="rank" data-card-title="区域排行" style="height:120px;border:1px solid #bbb;margin-top:16px;padding:8px">
<p>排行内容</p></section>
</main></body></html>`;

const OLD = `<!doctype html><html><body><h1 id="title" style="margin:40px">老报表标题</h1><p>正文</p></body></html>`;

const LONG = `<!doctype html><html><body><h1 id="title">超长报表</h1><!--${"x".repeat(100_050)}--></body></html>`;
const app = (name, html) => ({ name, kind: "dataapp", binding: null, config: { html } });

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);
const context = await browser.newContext({
  viewport: { width: 1500, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context, {
  code: createCodeFixture({
    spaceId: SPACE,
    dataapps: {
      ops_board: app("经营看板", PAGE),
      old_page: app("老报表", OLD),
      long_page: app("超长报表", LONG),
    },
  }),
});


const file = (code, name, html) => ({
  id: reportIdOf(SPACE, "dataapp", code),
  space_id: SPACE,
  parent_id: null,
  name,
  kind: "dataapp",
  path: `/${name}`,
  revision: 1,
  latest_version: 1,
  published_version: 1,
  created_by: "u",
  updated_by: "u",
  created_at: now(),
  updated_at: now(),
  deleted_at: null,
  expires_at: null,
  trash_root_id: null,
  source_file_id: null,
  document: { kind: "dataapp", binding: null, config: { html } },
});
const FILES = [
  file("ops_board", "经营看板", PAGE),
  file("old_page", "老报表", OLD),
  file("long_page", "超长报表", LONG),
];
await context.route("**/api/v1/spaces/*/files/**", (route) => {
  const id = new URL(route.request().url()).pathname.split("/").pop();
  const found = FILES.find((f) => f.id === id);

  return found ? route.fulfill({ json: found }) : route.fallback();
});

const session = {
  id: SID,
  title: "",
  title_source: "auto",
  space_id: SPACE,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
let created = 0;
let copy = null;
const imports = [];
const chats = [];
const sse = (events) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
await context.route("**/api/v1/assistant/**", (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const json = (body, status = 200) => route.fulfill({ status, json: body });
  if (path === "/options")
    return json({
      models: [
        {
          id: "1",
          label: "GPT X",
          is_default: true,
          context_window: 128000,
          max_output_tokens: 8192,
        },
      ],
      default_model: "1",
      examples: [],
      page_sources: [],
    });
  if (path === "/sessions" && request.method() === "GET") return json(created ? [session] : []);
  if (path === "/sessions" && request.method() === "POST") {
    created += 1;
    assert.equal(request.postDataJSON().space_id, SPACE, "新对话建在报表所在的空间里");
    return json(session, 201);
  }
  if (path === `/sessions/${SID}`) return json({ session, summary: null, messages: [] });
  if (path === `/sessions/${SID}/artifacts/import` && request.method() === "POST") {
    const body = request.postDataJSON();
    imports.push(body);

    copy ??= {
      id: AID,
      kind: "html",
      title: body.title,
      latest_version: 1,
      created_at: now(),
      updated_at: now(),
      origin: body.origin,
      versions: [
        {
          version: 1,
          content: body.html,
          created_at: now(),
          source: "import",
          message_id: null,
          note: `取自数据应用《${body.origin.name}》`,
          marked: false,
        },
      ],
    };
    return json(copy);
  }
  if (path === `/sessions/${SID}/artifacts`) return json(copy ? [copy] : []);
  if (path === `/sessions/${SID}/artifacts/${AID}`)
    return copy ? json(copy) : json({ error: { code: "NOT_FOUND", message: "产物不存在" } }, 404);
  if (path === `/sessions/${SID}/context`)
    return json({
      used_tokens: 1,
      window: 10000,
      compacted: false,
      summary: null,
      kept_from: null,
    });
  if (path === `/sessions/${SID}/attachments`) return json([]);
  if (path === "/chat" && request.method() === "POST") {
    chats.push(request.postDataJSON());
    return route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: sse([
        { type: "start" },
        { type: "start-step" },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "好的" },
        { type: "text-end", id: "t1" },
        { type: "finish-step" },
        { type: "finish" },
      ]),
    });
  }
  return json({ error: { code: "NOT_FOUND", message: path } }, 404);
});

const page = await context.newPage();
page.setDefaultTimeout(60_000);
const until = async (fn, what, ms = 20_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const got = await fn();
    if (got) return got;
    if (Date.now() > end) {
      if (shots) await page.screenshot({ path: join(shots, "live-fail.png") });
      throw new Error(
        `等不到：${what}（会话 ${created} 个、取副本 ${imports.length} 次、消息 ${chats.length} 条）`,
      );
    }
    await page.waitForTimeout(100);
  }
};
const lastText = () =>
  chats
    .at(-1)
    .messages.at(-1)
    .parts.filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("");

await page.goto(`${base}/reports?file=${reportIdOf(SPACE, "dataapp", "ops_board")}`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});
const live = page.locator('[data-slot="live-page"]');
const frame = live.frameLocator("iframe");
await frame.locator('[data-card="trend"]').waitFor({ timeout: 180_000 });
const pickTool = live.locator('[data-tool="pick"]');
const hint = live.locator('[data-slot="pick-hint"]');
const popover = page.locator('[data-slot="pick-popover"]');
const leftovers = () => frame.locator("[data-shuzi-pick]").count();


assert.match(await pickTool.innerText(), /请求修改/);
assert.equal(await pickTool.isDisabled(), false);
await pickTool.click();
await hint.waitFor();
assert.match(await hint.innerText(), /选中内容并提出修改要求/);
await frame.locator('[data-card="trend"]').hover();
await until(

  async () =>
    /highlight/.test(
      (await frame
        .locator('[data-shuzi-pick="layer"]')
        .getAttribute("data-shuzi-pick-state", { timeout: 2000 })
        .catch(() => "")) ?? "",
    ),
  "高亮框",
);
await frame.locator('[data-card="trend"]').click();
await popover.waitFor();
assert.match(await popover.locator('[data-slot="pick-label"]').innerText(), /月度趋势/);
if (shots) await page.screenshot({ path: join(shots, "live-pick-popover.png") });

assert.equal(created, 0);
assert.equal(imports.length, 0);


await popover.locator('[data-slot="pick-input"]').fill("改成柱状图");
await popover.locator('[data-slot="pick-send"]').click();
await until(() => chats.length === 1, "发出 /chat");
assert.equal(created, 1);
assert.equal(imports.length, 1);
assert.equal(imports[0].html, PAGE, "交上去的是仓库里那份页面，逐字");
assert.deepEqual(imports[0].origin, {
  space_id: SPACE,
  kind: "dataapp",
  code: "ops_board",
  name: "经营看板",
});
assert.equal(lastText(), "改成柱状图");
const elements = chats[0].context.filter((item) => item.kind === "element");
assert.equal(elements.length, 1, JSON.stringify(chats[0].context));
assert.equal(elements[0].element.artifact_id, AID, "元素线索指向副本，不是线上报表");
assert.equal(elements[0].element.version, 1);
assert.equal(elements[0].element.card, "trend");

await until(async () => (await leftovers()) === 0, "线上页面里没有残留");
assert.equal(await hint.count(), 0);


const pane = page.locator('[data-slot="artifact-pane"]');
const banner = pane.locator('[data-slot="copy-banner"]');
await banner.waitFor();
assert.match(await banner.innerText(), /数据应用《经营看板》的副本/);
if (shots) await page.screenshot({ path: join(shots, "live-copy-banner.png") });


await until(async () => (await pickTool.isEnabled()) && chats.length === 1, "按钮可点");
await pickTool.click();
await page.getByText("这个对话里已经有它的副本，在副本上改").first().waitFor();
assert.equal(await hint.count(), 0, "不进入拾取");
await page.waitForTimeout(500);
assert.equal(created, 1, "不新开对话");
assert.equal(chats.length, 1, "不发消息");
assert.ok(imports.length <= 2, "最多再问一次（返回已有的那份）");
await banner.waitFor();


const publish = pane.locator('[data-slot="copy-publish"]');
await until(() => publish.isEnabled(), "发布按钮可点");
await publish.click();
await until(() => chats.length === 2, "发布那句话发出");
assert.equal(lastText(), "把这份副本发布回数据应用《经营看板》");


await page.goto(`${base}/reports?file=${reportIdOf(SPACE, "dataapp", "old_page")}`, {
  waitUntil: "domcontentloaded",
});
await frame.locator("#title").waitFor({ timeout: 120_000 });
await pickTool.click();
await hint.waitFor();
await frame.locator("#title").click();
await popover.waitFor();
assert.match(await popover.locator('[data-slot="pick-label"]').innerText(), /h1/);
await page.keyboard.press("Escape");
await popover.waitFor({ state: "detached" });
await until(async () => (await leftovers()) === 0, "老页面里没有残留");
assert.equal(await pickTool.getAttribute("aria-pressed"), "false");


await page.goto(`${base}/reports?file=${reportIdOf(SPACE, "dataapp", "long_page")}`, {
  waitUntil: "domcontentloaded",
});
await frame.locator("#title").waitFor({ timeout: 120_000 });
const blocked = live.locator('[data-slot="pick-blocked"]');
await blocked.waitFor();
assert.match(await blocked.innerText(), /100,000/);
assert.equal(await pickTool.getAttribute("aria-disabled"), "true");

await pickTool.click({ force: true });
await page
  .locator("[data-sonner-toaster]")
  .getByText(/100,000/)
  .first()
  .waitFor();
assert.equal(await hint.count(), 0, "取不了副本的页面不进入拾取");
if (shots) await page.screenshot({ path: join(shots, "live-pick-blocked.png") });

await browser.close();
console.log("live page smoke: ok");
