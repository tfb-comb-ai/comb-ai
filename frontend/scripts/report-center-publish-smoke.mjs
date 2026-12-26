












import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { createCodeFixture, reportIdOf } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });
const SPACE = "visual-space";
const SID = "abababab-abab-4bab-8bab-abababababab";
const AID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CODE = "dataapp_new_0001";
const now = () => new Date().toISOString();
const PAGE = "<html><body><h1>Q4 大客户续租风险</h1><p>按查看者本人的权限取数</p></body></html>";

const code = createCodeFixture({ spaceId: SPACE });
code.setApplyReady(true);


const SECTION = "sec-ai";
const nodes = [
  {
    id: SECTION,
    space_id: SPACE,
    parent_id: null,
    kind: "section",
    position: 0,
    title: "AI 页面",
    own_title: "AI 页面",
    note: "",
    ref: null,
    audience: null,
    revision: 1,
    unreachable: 0,
    created_at: now(),
    report: null,
  },
];
const portalPosts = [];
const live = () => code.resources.has(`dataapp/${CODE}`);
const decorate = (n) => ({ ...n, favorite: false, pinned: false });
const tree = () => ({
  space_id: SPACE,
  space_name: "个人空间",
  can_maintain: true,
  nodes: nodes.map(decorate),
});

const id = (n) => `abababab-0000-4000-8000-${String(n).padStart(12, "0")}`;
const summary = {
  id: SID,
  title: "续租风险页面",
  title_source: "auto",
  space_id: SPACE,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
let deleted = false;
const messages = [];
let counter = 0;
const record = (role, parts) => {
  const messageId = id(++counter);
  messages.push({
    id: messageId,
    parent_id: messages.at(-1)?.id ?? null,
    role,
    parts,
    status: "complete",
    created_at: now(),
    siblings: [messageId],
  });
};
record("user", [{ type: "text", text: "做一个续租风险页面" }]);
record("assistant", [
  {
    type: "tool-write_artifact",
    toolCallId: "call_a1",
    state: "output-available",
    input: { kind: "html", title: "Q4 大客户续租风险", content: PAGE },
    output: { artifact_id: AID, version: 1, kind: "html", title: "Q4 大客户续租风险" },
  },
  { type: "text", text: "做好了。" },
]);
const artifact = {
  id: AID,
  kind: "html",
  title: "Q4 大客户续租风险",
  created_at: now(),
  updated_at: now(),
  latest_version: 1,
  versions: [{ version: 1, content: PAGE, created_at: now() }],
};
const sseHeaders = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };
const stream = (events) =>
  [
    { type: "start" },
    { type: "start-step" },
    ...events,
    { type: "finish-step" },
    { type: "finish" },
  ]
    .map((e) => `data: ${JSON.stringify(e)}\n\n`)
    .join("") + "data: [DONE]\n\n";
const chats = [];

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);
const context = await browser.newContext({
  viewport: { width: 1440, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code, permissions: ["portal.edit"] });

await context.route(/\/api\/v1\/(portal|spaces\/[^/]+\/portal)/, async (route) => {
  const req = route.request();
  const path = new URL(req.url()).pathname.replace("/api/v1", "");
  const json = (body, status = 200) => route.fulfill({ status, json: body });
  if (path === "/portal/tree") return json({ spaces: [tree()] });
  if (path === "/portal/home")
    return json({
      recent: [],
      favorites: [],
      pinned: [],
      new: [],
      mine: [],
      report_count: 0,
      space_count: 1,
    });
  if (path === "/portal/search") return json({ items: [], sections: [] });
  if (path === `/spaces/${SPACE}/portal`) return json(tree());
  if (path === `/spaces/${SPACE}/portal/nodes` && req.method() === "POST") {
    const body = req.postDataJSON();
    portalPosts.push(body);

    if (!live()) return json({ error: { code: "INVALID_REQUEST", message: "报表不存在" } }, 400);
    const node = {
      id: "item-ai",
      space_id: SPACE,
      parent_id: body.parent_id,
      kind: "item",
      position: 0,
      title: body.title,
      own_title: body.title,
      note: "",
      ref: {
        type: "report",
        file_id: reportIdOf(SPACE, "dataapp", body.ref.code),
        origin: body.ref.origin,
      },
      audience: null,
      revision: 1,
      unreachable: 0,
      created_at: now(),
      report: {
        file_id: reportIdOf(SPACE, "dataapp", body.ref.code),
        kind: "dataapp",
        name: body.title,
        owner_id: "visual-review",
        owner_name: "设计验收",
        updated_at: now(),
        live: true,
        shared: false,
      },
    };
    nodes.push(node);
    return json(decorate(node));
  }
  return json({ error: { code: "NOT_FOUND", message: path } }, 404);
});

await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();
  const json = (body, status = 200) => route.fulfill({ status, json: body });
  if (path === "/sessions" && method === "GET") return json(deleted ? [] : [summary]);
  if (path === `/sessions/${SID}` && method === "DELETE") {
    deleted = true;
    return route.fulfill({ status: 204, body: "" });
  }
  if (path === `/sessions/${SID}` && method === "GET")
    return deleted
      ? json({ error: { code: "NOT_FOUND", message: "会话不存在" } }, 404)
      : json({ session: summary, summary: null, messages });
  if (path === `/sessions/${SID}/context`)
    return json({
      used_tokens: 0,
      window: 128000,
      compacted: false,
      summary: null,
      kept_from: null,
    });
  if (path === `/sessions/${SID}/artifacts`) return json([{ ...artifact, versions: undefined }]);
  if (path === `/sessions/${SID}/artifacts/${AID}`) return json(artifact);
  if (path === "/chat" && method === "POST") {
    const body = request.postDataJSON();
    chats.push(body);
    record("user", body.messages[0].parts);
    if (chats.length === 1) {

      const input = {
        summary: "把这个页面存成数据应用",
        edits: [{ kind: "dataapp", code: CODE, name: "Q4 大客户续租风险", artifact_id: AID }],
      };
      record("assistant", [
        {
          type: "tool-propose_edit",
          toolCallId: "call_p",
          state: "output-available",
          input,
          output: { proposed: true },
        },
      ]);
      return route.fulfill({
        status: 200,
        headers: sseHeaders,
        body: stream([
          { type: "tool-input-available", toolCallId: "call_p", toolName: "propose_edit", input },
          { type: "tool-output-available", toolCallId: "call_p", output: { proposed: true } },
        ]),
      });
    }
    record("assistant", [{ type: "text", text: "好的，已经上线。" }]);
    return route.fulfill({
      status: 200,
      headers: sseHeaders,
      body: stream([
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: "好的，已经上线。" },
        { type: "text-end", id: "t" },
      ]),
    });
  }
  return json([], 200);
});

const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));


await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await page.locator('[data-slot="artifact-card"]').first().click({ timeout: 180_000 });
const pane = page.locator('[data-slot="artifact-pane"]');
await pane.locator('[data-tool="more"]').click({ timeout: 60_000 });
await page.locator('[data-action="publish-to-center"]').click();
const wizard = page.locator("[data-portal-publish]");
await wizard.waitFor();
assert.equal(await wizard.locator("#portal-publish-code").count(), 0, "编码不给填");
await wizard.getByRole("combobox", { name: "栏目" }).click();
await page.getByRole("option", { name: "AI 页面" }).click();
await shot(page, "report-center-publish-wizard");
await wizard.locator('[data-slot="portal-publish-confirm"]').click();
await wizard.waitFor({ state: "detached" });


const asked = chats[0].messages[0].parts.map((p) => p.text ?? "").join("");
assert.match(asked, new RegExp(CODE));
assert.equal(code.writes.filter((w) => w.kind === "apply").length, 0);
assert.equal(portalPosts.length, 0);


const card = page.locator('[data-slot="proposal-card"]').last();
await card.getByRole("button", { name: "批准并应用" }).click({ timeout: 60_000 });
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 1,
  null,
  {
    timeout: 60_000,
  },
);
const applied = code.writes.filter((w) => w.kind === "apply");
assert.deepEqual(
  applied.map((w) => [w.body.items[0].kind, w.body.items[0].code]),
  [["dataapp", CODE]],
);
assert.ok(live(), "数据应用已经上线");


for (let i = 0; i < 50 && !nodes.some((n) => n.id === "item-ai"); i++)
  await page.waitForTimeout(100);
assert.equal(portalPosts.length, 1);
assert.deepEqual(portalPosts[0].ref, {
  type: "report",
  kind: "dataapp",
  code: CODE,
  origin: "assistant",
});
assert.equal(portalPosts[0].parent_id, SECTION);


const del = await page.evaluate(async (sid) => {
  const token = localStorage.getItem("shuzi.access") ?? sessionStorage.getItem("shuzi.access");
  const r = await fetch(`/api/v1/assistant/sessions/${sid}`, {
    method: "DELETE",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return r.status;
}, SID);
assert.equal(del, 204);
assert.ok(deleted && live(), "对话删了，数据应用还在");
await page.goto(`${base}/reports`);
await page.locator(`[data-portal-tree-section="${SECTION}"]`).click({ timeout: 120_000 });
const card2 = page.locator('[data-portal-item="item-ai"]');
await card2.waitFor();
await card2.locator('[data-slot="portal-from-ai"]').waitFor();
await shot(page, "report-center-published");

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("report-center-publish-smoke ok");
