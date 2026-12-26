









import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "99999999-9999-4999-8999-999999999996";
const NEW = "99999999-9999-4999-8999-999999999995";
const id = (n) => `dddddddd-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = () => new Date().toISOString();
const MARK = "[[carried-summary]]";
const session = (sid, title) => ({
  id: sid,
  title,
  title_source: "auto",
  space_id: "visual-space",
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
});
const row = (rid, parent, role, text, siblings = [rid]) => ({
  id: rid,
  parent_id: parent,
  role,
  parts: [{ type: "text", text }],
  status: "complete",
  created_at: now(),
  siblings,
});

const U2 = [id(3), id(5)];
const branchA = [
  row(id(1), null, "user", "问华东"),
  row(id(2), id(1), "assistant", "华东 100"),
  row(id(3), id(2), "user", "按月拆开", U2),
  row(id(4), id(3), "assistant", "1 月 30"),
];
const branchB = [
  ...branchA.slice(0, 2),
  row(id(5), id(2), "user", "换成华南", U2),
  row(id(6), id(5), "assistant", "华南 50"),
];
let current = branchA;
const carried = (title, text) =>
  `${MARK}${JSON.stringify({ session_id: SID, message_id: id(2), title })}\n${text}`;
const forked = [row(id(9), null, "user", carried("华东分析", "【摘要】用户在看华东，100"))];
const requests = [];

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1300, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context, {});
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();
  const json = (body, status = 200) => route.fulfill({ status, json: body });
  if (method !== "GET") requests.push({ path, body: request.postDataJSON() });
  if (path === "/sessions" && method === "GET")
    return json([
      session(SID, "华东分析"),
      ...(requests.some((r) => r.path.endsWith("/fork")) ? [session(NEW, "华东分析（另开）")] : []),
    ]);
  if (path === `/sessions/${SID}` && method === "GET")
    return json({ session: session(SID, "华东分析"), summary: null, messages: current });
  if (path === `/sessions/${NEW}` && method === "GET")
    return json({ session: session(NEW, "华东分析（另开）"), summary: null, messages: forked });
  if (path.endsWith("/context"))
    return json({
      used_tokens: 0,
      window: 128000,
      compacted: false,
      summary: null,
      kept_from: null,
    });
  if (path.includes("/artifacts")) return json([]);
  if (path === "/config/skills/menu") return json([]);
  if (path === `/sessions/${SID}/fork`) return json(session(NEW, "华东分析（另开）"), 201);
  if (path === `/sessions/${SID}/head`) {
    current = branchB;
    return json({ session: session(SID, "华东分析"), summary: null, messages: current });
  }
  if (path === `/sessions/${SID}/carry`) {
    current = [...branchB, row(id(7), id(6), "user", carried("", "【要点】按月拆开看过，1 月 30"))];
    return json({ session: session(SID, "华东分析"), summary: null, messages: current });
  }
  return json({ error: { code: "NOT_FOUND", message: path } }, 404);
});
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

await page.goto(`${base}/ai?session=${SID}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await page.getByText("1 月 30").waitFor({ timeout: 180_000 });


await page.getByRole("button", { name: "下一版" }).first().click();
await page.getByText("华南 50").waitFor();
const offer = page.locator('[data-slot="carry-offer"]');
await offer.waitFor();
await offer.getByRole("button", { name: "带上要点" }).click();
const card = page.locator('[data-slot="carried-summary"]');
await card.waitFor();
const carry = requests.find((r) => r.path.endsWith("/carry"));
assert.equal(carry.body.from_message_id, id(4), "离开的分支：界面上的最后一条");
assert.equal(carry.body.to_message_id, id(6), "切到的叶子");
await offer.waitFor({ state: "detached" });
await card.getByRole("button").click();
await card.getByText("【要点】按月拆开看过，1 月 30").waitFor();


await page
  .locator('[data-slot="message-actions"]')
  .getByRole("button", { name: "从这里另开会话" })
  .first()
  .click();
await page.getByText("带上了「华东分析」的要点").waitFor({ timeout: 60_000 });
const fork = requests.find((r) => r.path.endsWith("/fork"));
assert.equal(fork.body.message_id, id(2));
assert.equal(
  await page.getByRole("button", { name: "编辑" }).count(),
  0,
  "带来的摘要不能当发言编辑",
);

if (process.env.SHOT_PNG) await page.screenshot({ path: process.env.SHOT_PNG, fullPage: false });
assert.deepEqual(problems, []);
await browser.close();
console.log("✅ assistant-fork-smoke 通过");
