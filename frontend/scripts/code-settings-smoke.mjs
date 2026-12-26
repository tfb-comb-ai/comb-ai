






import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = process.env.API_BASE || "http://127.0.0.1:8000";
const get = async (path) => {
  const res = await fetch(`${api}/api/v1${path}`);
  assert.ok(res.ok, `GET ${path} → HTTP ${res.status}`);
  return res.json();
};

const space = (await get("/spaces")).find((s) => s.kind === "personal");
assert.ok(space, "没有个人空间");
const usage = await get(`/spaces/${space.id}/code/usage`);
const key = await get("/admin/code-key");

const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
  });
  await context.addInitScript((id) => localStorage.setItem("shuzi.space", id), space.id);
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  page.on("pageerror", (error) => errors.push(String(error)));

  await page.goto(`${base}/code`);
  await page.getByRole("button", { name: "仓库设置", exact: true }).click();
  const quota = page.getByRole("region", { name: "用量与配额" });
  await quota.getByText(`${usage.files} / ${usage.max_files}`).waitFor();
  await quota.getByText(`${usage.open_changes} / ${usage.max_open_changes}`).waitFor();
  await page.keyboard.press("Escape");

  await page.goto(`${base}/admin/storage`);
  await page.getByText("代码仓库加密").waitFor();
  if (key.source) await page.getByRole("button", { name: "轮换数据密钥" }).waitFor();
  else await page.getByText(/没有开启加密/).waitFor();
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log(
    `code-settings-smoke: PASS（用量 ${usage.files} 个文件；加密 ${key.source ?? "未开启"}）`,
  );
} finally {
  await browser.close();
}
