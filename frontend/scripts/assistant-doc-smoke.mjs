








import assert from "node:assert/strict";
import { chromium } from "playwright";

import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SPACE = "visual-space";
const SID = "77777777-7777-4777-8777-777777777777";
const PATH = "模型/AGENTS.md";
const now = () => new Date().toISOString();
const id = (n) => `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`;
const code = createCodeFixture({ spaceId: SPACE, files: { [PATH]: "毛利含税" } });
const blob = () =>
  code.handle("GET", `/spaces/${SPACE}/code/file`, undefined, new URLSearchParams({ path: PATH }))
    .body.blob;

const propose = (summary, oldText, newText, readBlob) => ({
  type: "tool-propose_edit",
  toolCallId: "call_1",
  state: "output-available",
  input: {
    summary,
    edits: [
      {
        kind: "doc",
        code: PATH,
        base: { [PATH]: readBlob },
        ops: [{ op: "replace_text", path: "/text", old: oldText, new: newText }],
      },
    ],
  },
  output: { proposed: true },
});

const sseHeaders = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };
const say = (text) =>
  [
    { type: "start" },
    { type: "start-step" },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
    { type: "finish-step" },
    { type: "finish" },
  ]
    .map((e) => `data: ${JSON.stringify(e)}\n\n`)
    .join("") + "data: [DONE]\n\n";

const summary = {
  id: SID,
  title: "改项目说明",
  title_source: "auto",
  space_id: SPACE,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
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
record("user", [{ type: "text", text: "把模型口径改成不含税" }]);
record("assistant", [propose("毛利改成不含税", "含税", "不含税", blob())]);

const chats = [];
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1300, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context, { code });
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();
  if (path === "/sessions" && method === "GET") return route.fulfill({ json: [summary] });
  if (path === `/sessions/${SID}` && method === "GET")
    return route.fulfill({ json: { session: summary, summary: null, messages } });
  if (path === `/sessions/${SID}/context`)
    return route.fulfill({
      json: { used_tokens: 0, window: 128000, compacted: false, summary: null, kept_from: null },
    });
  if (path.startsWith(`/sessions/${SID}/artifacts`)) return route.fulfill({ json: [] });
  if (path === "/chat" && method === "POST") {
    const body = request.postDataJSON();
    chats.push(body);
    record("user", body.messages[0].parts);
    record("assistant", [{ type: "text", text: "好的。" }]);
    return route.fulfill({ status: 200, headers: sseHeaders, body: say("好的。") });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
const viaHeaders = [];
page.on("request", (r) => {
  if (r.method() === "PUT" && r.url().includes("/files"))
    viaHeaders.push(r.headers()["x-shuzi-via"]);
});
const receiptOf = (chat) => {
  const text = chat.messages[0].parts[0].text;
  assert.ok(text.startsWith("[[edit-receipt]]"), `回执要以标记开头：${text}`);
  return JSON.parse(text.split("\n")[0].slice("[[edit-receipt]]".length));
};
const cards = page.locator('[data-slot="proposal-card"]');

await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await cards.first().waitFor({ timeout: 180_000 });


const first = cards.first();
assert.equal(await first.getAttribute("data-phase"), "pending");
const whole = first.locator('[data-slot="proposal-whole-diff"]');
await whole.waitFor({ timeout: 60_000 });
await whole.locator(".cm-content").waitFor({ timeout: 60_000 });
const diffText = await whole.innerText();
assert.match(diffText, /毛利不含税/);
assert.doesNotMatch(diffText, /^text:/m, "项目说明对比的是正文，不是定义的 YAML");
assert.equal(code.fileWrites.length, 0, "批准之前不写");


await first.getByRole("button", { name: "批准并写入" }).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 1,
  null,
  {
    timeout: 30_000,
  },
);
assert.deepEqual(
  code.fileWrites.map((w) => [w.path, w.content]),
  [[PATH, "毛利不含税"]],
);
assert.deepEqual(viaHeaders, ["assistant"]);
assert.deepEqual(
  receiptOf(chats[0]).items.map((i) => [i.kind, i.code, i.status]),
  [["doc", PATH, "applied"]],
);
await page
  .locator('[data-slot="edit-receipt"]')
  .getByText(/项目说明/)
  .first()
  .waitFor();


const stale = blob();
code.touchFile(PATH);
record("user", [{ type: "text", text: "再加一句" }]);
record("assistant", [propose("加一句运费另算", "不含税", "不含税，运费另算", stale)]);
await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded" });
const last = cards.last();
await last.waitFor({ timeout: 120_000 });
await last.getByRole("button", { name: "批准并写入" }).click();
await page.waitForFunction(
  () => document.querySelectorAll('[data-slot="edit-receipt"]').length >= 2,
  null,
  {
    timeout: 30_000,
  },
);
assert.equal(code.fileWrites.length, 1, "基线对不上：不写");
assert.equal(receiptOf(chats.at(-1)).items[0].status, "conflict");

if (process.env.SHOT_PNG) await page.screenshot({ path: process.env.SHOT_PNG, fullPage: false });
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-doc-smoke 通过");
