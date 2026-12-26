






import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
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
let settings = {
  default_model_id: null,
  daily_token_quota: null,
  mcp_disabled_tools: [],
  mcp_people_info: false,
  content_guard: {
    enabled: false,
    secret_id: "AKIDold",
    secret_key_set: true,
    region: "ap-guangzhou",
    service_id: "",
    instance_id: "",
    inbound: true,
    outbound: true,
    on_error: "allow",
    timeout_seconds: 3,
  },
};

const handle = async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/admin", "");
  const method = request.method();
  const body = method === "GET" ? null : request.postDataJSON();
  if (path === "/ai-providers") return route.fulfill({ json: [] });
  if (path === "/ai-settings" && method === "GET") return route.fulfill({ json: settings });
  if (path === "/ai-settings" && method === "PUT") {
    calls.push(["PUT settings", body]);
    const { secret_key, ...rest } = body.content_guard;
    settings = {
      ...settings,
      content_guard: {
        ...rest,
        secret_key_set: settings.content_guard.secret_key_set || !!secret_key,
      },
    };
    return route.fulfill({ json: settings });
  }
  if (path === "/ai-settings/content-guard/test") {
    calls.push(["POST test", body]);
    return route.fulfill({
      json: [
        { sample: "normal", ok: true, action: "", rule_name: "", message: "" },
        { sample: "jailbreak", ok: true, action: "deny", rule_name: "提示词注入", message: "" },
      ],
    });
  }
  return route.fulfill({ json: [] });
};

const browser = await chromium.launch({
  executablePath: process.env.SHOT_CHROME,
  args: ["--no-sandbox"],
});
const problems = [];
const context = await browser.newContext({ viewport: { width: 1400, height: 1400 } });
await installVisualFixtures(context);
await context.route("**/api/v1/admin/ai-**", handle);
await context.route("**/api/v1/admin/mcp**", (route) => route.fulfill({ json: [] }));
const page = await context.newPage();
page.on("pageerror", (e) => problems.push(String(e)));
await page.goto(`${base}/settings/ai-provider`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});

const card = page.locator('[data-slot="content-guard"]');
await card.waitFor({ timeout: 120_000 });

const keyInput = card.locator("#guard-secret_key");
assert.equal(await keyInput.inputValue(), "");
assert.match((await keyInput.getAttribute("placeholder")) ?? "", /已设置|Set/);
assert.equal(await card.locator("#guard-secret_id").inputValue(), "AKIDold");

await card.locator("#guard-service_id").fill("9000073383");
await card.locator("#guard-instance_id").fill("waf_x");


await card.getByRole("button", { name: /^(测试|Test)$/ }).click();
const tested = await until(() => calls.find((c) => c[0] === "POST test"), "测试请求");
assert.equal(tested[1].secret_key, null);
assert.equal(tested[1].service_id, "9000073383");
await card.locator('[data-sample="jailbreak"][data-action="deny"]').waitFor();
assert.match(await card.locator('[data-sample="jailbreak"]').innerText(), /提示词注入/);


await card.locator("#guard-enabled").click();
await card.locator("#guard-timeout").fill("5");
await keyInput.fill("new-secret");
await card.getByRole("button", { name: /^(保存|Save)$/ }).click();
const saved = await until(() => calls.find((c) => c[0] === "PUT settings"), "保存");
assert.deepEqual(Object.keys(saved[1]), ["content_guard"], "只保存这一组");
const guard = saved[1].content_guard;
assert.equal(guard.enabled, true);
assert.equal(guard.secret_key, "new-secret");
assert.equal(guard.timeout_seconds, 5);

await page.waitForFunction(() => document.querySelector("#guard-secret_key")?.value === "", null, {
  timeout: 10_000,
});
if (process.env.SHOT_DIR)
  await card.screenshot({ path: `${process.env.SHOT_DIR}/content-guard.png` });

await browser.close();
assert.deepEqual(problems, [], `页面有报错:\n${problems.join("\n")}`);
console.log("✅ content-guard-smoke 通过");
