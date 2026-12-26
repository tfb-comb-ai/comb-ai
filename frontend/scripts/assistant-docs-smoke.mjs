






import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
await installVisualFixtures(context);
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));

const pages = [
  ["assistant/overview", /从哪里打开|Where to open it/, /使用 AI 助手|Using the assistant/],
  [
    "assistant/configure",
    /服务商与大模型|Providers and AI models/,
    /管理员配置|Admin configuration/,
  ],
  [
    "assistant/review",
    /谁能看，看到什么|Who can see what/,
    /对话审阅与隐私|Conversation review and privacy/,
  ],
];
for (const [slug, heading, title] of pages) {
  await page.goto(`${base}/docs?p=${slug}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.getByRole("heading", { name: heading }).first().waitFor({ timeout: 120_000 });
  await page.getByRole("heading", { name: title }).first().waitFor();
}

await page.goto(`${base}/docs?p=assistant/overview`, { waitUntil: "domcontentloaded" });
await page
  .getByRole("navigation", { name: /帮助文档|Help docs/ })
  .getByRole("link", { name: /管理员配置|Admin configuration/ })
  .click();
await page
  .getByRole("heading", { name: /服务商与大模型|Providers and AI models/ })
  .first()
  .waitFor({ timeout: 60_000 });
assert.match(page.url(), /p=assistant(%2F|\/)configure/);


await context.route("**/api/v1/auth/me", (route) =>
  route.fulfill({
    json: {
      actor_id: "visual-viewer",
      display_name: "查看人员",
      actor_type: "user",
      role: "viewer",
      tenant_id: "default",
    },
  }),
);
for (const slug of ["assistant/review", "assistant/configure"]) {
  await page.goto(`${base}/docs?p=${slug}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page
    .getByText(/没有找到这篇文档|Document not found/)
    .first()
    .waitFor({ timeout: 60_000 });
  const nav = await page.getByRole("navigation", { name: /帮助文档|Help docs/ }).innerText();
  assert.ok(!/管理员配置|Admin configuration/.test(nav), "查看人员的目录里不该有「管理员配置」");
  assert.ok(
    !/对话审阅与隐私|Conversation review and privacy/.test(nav),
    "查看人员的目录里不该有「对话审阅与隐私」",
  );
  assert.equal(
    await page.getByRole("heading", { name: /谁能看，看到什么|Who can see what/ }).count(),
    0,
  );
}
await page.goto(`${base}/docs?p=assistant/overview`, { waitUntil: "domcontentloaded" });
await page
  .getByRole("heading", { name: /从哪里打开|Where to open it/ })
  .first()
  .waitFor({ timeout: 120_000 });
assert.equal(
  await page.getByText(/管理员可以审阅|Administrators can review/).count(),
  0,
  "给所有人看的使用说明里不提管理员审阅",
);

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-docs-smoke 通过");
