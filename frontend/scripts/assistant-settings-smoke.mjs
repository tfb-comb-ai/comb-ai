






import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const BUILTIN = "你是梳子的数据分析助手（内置提示词全文）。";
const TOOLS = [
  "cube_list_models",
  "cube_get_metadata",
  "cube_query",
  "make_chart",
  "write_artifact",
  "edit_artifact",
  "ask_user",
  "load_skill",
];
const now = () => new Date().toISOString();


const until = async (check, what) => {
  const end = Date.now() + 10_000;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};


const calls = [];
let versions = [];
let capabilities = TOOLS.map((key) => ({ kind: "tool", key, risk: "read", enabled: true }));
let settings = {
  max_tool_rounds: 6,
  retention_days: null,
  compliance_hold: false,
  auto_apply: true,
};
const state = () => {
  const v = versions[0];
  return {
    version: v?.version ?? 0,
    body: v?.body ?? "",
    note: v?.note ?? "",
    created_by: v?.created_by ?? "",
    created_at: v?.created_at ?? null,
    limit: 8000,
  };
};
const addVersion = (body, note) => {
  versions = [
    { version: versions.length + 1, body, note, created_by: "visual-review", created_at: now() },
    ...versions,
  ];
};

const makeContext = async (browser, role = "admin") => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  if (role !== "admin")
    await context.route("**/api/v1/auth/me", (route) =>
      route.fulfill({
        json: { actor_id: "u1", display_name: "张三", actor_type: "user", role },
      }),
    );

  await context.route("**/api/v1/admin/ai-providers", (route) => route.fulfill({ json: [] }));
  await context.route("**/api/v1/admin/ai-settings", (route) =>
    route.fulfill({ json: { default_model_id: null, daily_token_quota: null } }),
  );
  await context.route("**/api/v1/assistant/config/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/assistant/config", "");
    const method = request.method();
    if (path === "/prompts/tenant" && method === "GET") return route.fulfill({ json: state() });
    if (path === "/prompts/tenant" && method === "PUT") {
      const body = request.postDataJSON();
      calls.push(["PUT tenant", body]);
      if (!String(body.note ?? "").trim())
        return route.fulfill({
          status: 422,
          json: { error: { code: "INVALID_REQUEST", message: "请填写变更说明" } },
        });
      addVersion(body.body, body.note);
      return route.fulfill({ json: state() });
    }
    if (path === "/prompts/tenant/versions")
      return route.fulfill({ json: versions.map((v) => ({ ...v, limit: 8000 })) });
    if (path === "/prompts/tenant/rollback") {
      const body = request.postDataJSON();
      calls.push(["POST rollback", body]);
      const old = versions.find((v) => v.version === body.version);
      addVersion(old.body, body.note);
      return route.fulfill({ json: state() });
    }
    if (path === "/prompts/builtin")
      return route.fulfill({ json: { version: "4", text: BUILTIN } });
    if (path === "/prompts/preview")
      return route.fulfill({
        json: {
          text: `${BUILTIN}\n\n## 以下为附加说明\n### 管理员说明\n${versions[0]?.body ?? ""}\n\n## 当前环境`,
        },
      });
    if (path === "/capabilities") return route.fulfill({ json: capabilities });
    if (path.startsWith("/capabilities/tool/") && method === "PUT") {
      const key = path.split("/").pop();
      const body = request.postDataJSON();
      calls.push(["PUT capability", key, body]);
      capabilities = capabilities.map((c) => (c.key === key ? { ...c, enabled: body.enabled } : c));
      return route.fulfill({ json: capabilities.find((c) => c.key === key) });
    }
    if (path === "/settings" && method === "GET") return route.fulfill({ json: settings });
    if (path === "/settings" && method === "PUT") {
      const body = request.postDataJSON();
      calls.push(["PUT settings", body]);
      settings = { ...settings, ...body };
      return route.fulfill({ json: settings });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
  return context;
};

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];
const watch = (page) => {
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
};


{
  const context = await makeContext(browser, "viewer");
  const page = await context.newPage();
  watch(page);
  let touched = false;
  await context.route("**/api/v1/assistant/config/**", (route) => {
    touched = true;
    return route.fulfill({ status: 403, json: { error: { code: "FORBIDDEN", message: "x" } } });
  });
  await page.goto(`${base}/settings/ai-provider`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.locator('[role="alert"][data-slot="alert"]').first().waitFor({ timeout: 60_000 });
  assert.equal(
    await page.getByRole("tab", { name: /提示词|Prompts/ }).count(),
    0,
    "非管理员看不到配置标签页",
  );
  assert.equal(touched, false);
  await context.close();
}

const context = await makeContext(browser);
const page = await context.newPage();
watch(page);
await page.goto(`${base}/settings/ai-provider`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});


await page.getByRole("tab", { name: /提示词|Prompts/ }).waitFor({ timeout: 120_000 });


await page.getByRole("tab", { name: /提示词|Prompts/ }).click();
await page.getByText(/还没有保存过|Nothing saved yet/).waitFor();
await page.locator('[data-slot="builtin-prompt"]').count();
await page.getByText(/平台内置提示词|Built-in prompt/).click();
await page.getByText(BUILTIN).waitFor();
const editor = page.getByRole("textbox", { name: /租户提示词|Tenant prompt/ });
await editor.fill("回答要简短\n金额保留两位");
await page.locator('[data-slot="diff-view"] [data-kind="add"]').first().waitFor();
assert.equal(await page.locator('[data-slot="diff-view"] [data-kind="add"]').count(), 2);
const save = page.getByRole("button", { name: /保存为新版本|Save as new version/ });
assert.equal(await save.isDisabled(), true, "没写变更说明不能保存");
await page.getByPlaceholder(/这次改了什么|What changed/).fill("初版");
assert.equal(await save.isDisabled(), false);
await save.click();
await page
  .getByText(/第 1 版|Version 1/)
  .first()
  .waitFor({ timeout: 30_000 });
assert.deepEqual(calls.find((c) => c[0] === "PUT tenant")[1], {
  body: "回答要简短\n金额保留两位",
  note: "初版",
});
assert.equal(await page.locator('[data-slot="diff-view"]').count(), 0, "保存后没有未保存的改动");


await editor.fill("回答要详细");
await page.getByPlaceholder(/这次改了什么|What changed/).fill("改口径");
await save.click();
await page
  .getByText(/第 2 版|Version 2/)
  .first()
  .waitFor({ timeout: 30_000 });
const history = page.locator('[data-slot="prompt-versions"] li');
assert.equal(await history.count(), 2);
await history
  .nth(1)
  .getByRole("button", { name: /回滚到此版本|Roll back to this version/ })
  .click();
await page.getByRole("button", { name: /^(回滚|Roll back)$/ }).click();
await page
  .getByText(/第 3 版|Version 3/)
  .first()
  .waitFor({ timeout: 30_000 });
assert.deepEqual(calls.find((c) => c[0] === "POST rollback")[1].version, 1);
assert.equal(await editor.inputValue(), "回答要简短\n金额保留两位", "回滚后编辑器里是旧版正文");


await page.getByRole("button", { name: /查看有效提示词|View effective prompt/ }).click();
await page
  .locator('[data-slot="effective-prompt"]')
  .getByText(/回答要简短/)
  .waitFor();
await page.keyboard.press("Escape");
await page.locator('[data-slot="effective-prompt"]').waitFor({ state: "detached" });


await page.getByRole("tab", { name: /^(能力|Capabilit(y|ies))$/ }).click();
const chart = page.getByRole("switch", { name: /画图|Draw charts/ });
await chart.waitFor();
await chart.click();
await page.waitForFunction(
  () =>
    document.querySelector('[data-tool="make_chart"]')?.getAttribute("aria-checked") === "false",
);
assert.deepEqual(
  calls.find((c) => c[0] === "PUT capability"),
  ["PUT capability", "make_chart", { enabled: false }],
);
const rounds = page.getByLabel(/工具调用轮数上限|Tool-call round limit/);
await rounds.fill("0");
const saveSettings = page.getByRole("button", { name: /保存设置|Save settings/ });
assert.equal(await saveSettings.isDisabled(), true, "轮数 0 不合法");
await rounds.fill("3");
await page.getByLabel(/对话保留期|Conversation retention/).fill("90");
await page.getByRole("switch", { name: /合规保留|Compliance hold/ }).click();
await saveSettings.click();
assert.deepEqual((await until(() => calls.find((c) => c[0] === "PUT settings"), "保存设置"))[1], {
  max_tool_rounds: 3,
  retention_days: 90,
  compliance_hold: true,
  auto_apply: true,
});

await page
  .getByRole("switch", { name: /允许用户使用“自动执行”|Allow users to use auto-apply/ })
  .click();
await saveSettings.click();
await until(
  () => calls.filter((c) => c[0] === "PUT settings").at(-1)?.[1]?.auto_apply === false,
  "保存了关掉的自动执行",
);
assert.equal(await page.getByText(/管理员可以审阅对话内容|Administrators can review/).count(), 0);

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon|403/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-settings-smoke 通过");
