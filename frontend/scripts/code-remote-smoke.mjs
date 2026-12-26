








import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = process.env.API_BASE || "http://127.0.0.1:8000";
const spaces = await (await fetch(`${api}/api/v1/spaces`)).json();
const space = spaces.find((s) => s.kind === "personal");
assert.ok(space, "没有个人空间");

const binding = {
  mode: "upstream",
  url: "https://gitlab.example.com/data/repo.git",
  username: "oauth2",
  credential: "gitlab_token",
  enabled: true,
  pushed: {},
  pending: false,
  synced_at: null,
  error: "",
  next_attempt_at: null,
  hook_token: "hook-secret-123",
  fetched_sha: "a".repeat(40),
  broken_sha: "b".repeat(40),
  broken_issues: [{ path: "leak.sql", message: "疑似包含密钥", severity: "error" }],
};
const saved = [];

const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    locale: "zh-CN",
  });
  await context.addInitScript((id) => localStorage.setItem("shuzi.space", id), space.id);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.route("**/code/remote", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      saved.push(request.postDataJSON());
      Object.assign(binding, request.postDataJSON());
    }
    await route.fulfill({ json: binding });
  });

  await page.goto(`${base}/code`);
  await page.getByRole("button", { name: "仓库设置" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("外部 Git 同步").waitFor();

  await dialog.getByText("hook-secret-123").waitFor();
  await dialog.getByText(/\/api\/v1\/code\/hooks\//).waitFor();
  await dialog.getByText("leak.sql：疑似包含密钥").waitFor();

  await dialog
    .getByLabel("外部仓库地址（HTTPS）")
    .fill("https://gitlab.example.com/data/other.git");
  await dialog.getByRole("button", { name: "保存同步设置" }).click();
  await page.getByText("同步设置已保存").waitFor();
  assert.equal(saved.length, 1, "没有发出保存请求");
  assert.deepEqual(Object.keys(saved[0]).sort(), [
    "credential",
    "enabled",
    "mode",
    "url",
    "username",
  ]);
  assert.equal(saved[0].url, "https://gitlab.example.com/data/other.git");
  assert.equal(saved[0].mode, "upstream");
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  console.log("code-remote-smoke ok");
} finally {
  await browser.close();
}
