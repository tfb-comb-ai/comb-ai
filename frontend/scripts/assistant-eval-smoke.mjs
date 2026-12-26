







import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const MESSAGE = "f1111111-1111-1111-1111-111111111111";
const AMOUNT = "123456789012345678.129";
const now = () => new Date().toISOString();
const QUERY = {
  model_id: "after_sales",
  view: "refunds",
  query: { measures: ["refunds.amount"], dimensions: ["refunds.region"] },
};


const until = async (check, what, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};


const calls = [];
let cases = [];
let runs = [];
let runPolls = 0;
const relativeWarning = (q) =>
  /上个月|最近|今年/.test(q)
    ? [
        "题面里的“上个月”是相对说法，而查询里的日期是固定的，过了这个月期望值就对不上；建议改成具体月份",
      ]
    : [];
const makeCase = (body, extra = {}) => ({
  id: `case-${cases.length + 1}`,
  question: body.question,
  expects: body.expects,
  query: body.query ?? null,
  phrases: body.phrases ?? [],
  enabled: body.enabled ?? false,
  source_message_id: null,
  expected_preview: [],
  expected_at: null,
  expected_by: null,
  warnings: relativeWarning(body.question),
  created_at: now(),
  updated_at: now(),
  ...extra,
});

const makeContext = async (browser) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  await context.route("**/api/v1/admin/ai-providers", (route) => route.fulfill({ json: [] }));
  await context.route("**/api/v1/admin/ai-settings", (route) =>
    route.fulfill({ json: { default_model_id: null, daily_token_quota: null } }),
  );
  await context.route("**/api/v1/assistant/config/**", (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1/assistant/config", "");
    if (path === "/prompts/tenant")
      return route.fulfill({
        json: { version: 0, body: "", note: "", created_by: "", created_at: null, limit: 8000 },
      });
    if (path === "/prompts/builtin")
      return route.fulfill({ json: { version: "10", text: "内置提示词" } });
    if (path === "/skills" || path.startsWith("/skills?")) return route.fulfill({ json: [] });
    return route.fulfill({ json: [] });
  });
  await context.route("**/api/v1/assistant/admin/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1/assistant/admin", "");
    const method = request.method();
    if (path === "/feedback" && method === "GET")
      return route.fulfill({
        json: [
          {
            session_id: SID,
            message_id: MESSAGE,
            user_id: "u9",
            rating: "down",
            reason: "wrong_number",
            comment: "数不对",
            llm_model: "GPT X",
            prompt_version: "builtin-10.t3.u0.mask",
            question: "9 月各区域退款额",
            created_at: now(),
          },
        ],
      });
    if (path === `/feedback/${MESSAGE}/eval-case` && method === "POST") {
      calls.push(["POST draft", MESSAGE]);
      const made = makeCase(
        { question: "2026 年 9 月各区域退款额", expects: "answer", query: QUERY, enabled: false },
        {
          source_message_id: MESSAGE,
          expected_preview: [AMOUNT],
          expected_at: now(),
          expected_by: "visual-review",
        },
      );
      cases.push(made);
      return route.fulfill({ status: 201, json: made });
    }
    if (path === "/eval-cases" && method === "GET") return route.fulfill({ json: cases });
    if (path === "/eval-cases" && method === "POST") {
      const body = request.postDataJSON();
      calls.push(["POST case", body]);
      const made = makeCase(body);
      cases.push(made);
      return route.fulfill({ status: 201, json: made });
    }
    const one = path.match(/^\/eval-cases\/([^/]+)(\/recompute)?$/);
    if (one) {
      const found = cases.find((c) => c.id === one[1]);
      if (!found) return route.fulfill({ status: 404, json: { error: { message: "无此题" } } });
      if (one[2] && method === "POST") {
        calls.push(["POST recompute", found.id]);
        Object.assign(found, {
          expected_preview: ["88.50"],
          expected_at: now(),
          expected_by: "me",
        });
        return route.fulfill({ json: found });
      }
      if (method === "PUT") {
        const body = request.postDataJSON();
        calls.push(["PUT case", found.id, body]);
        Object.assign(found, body, { warnings: relativeWarning(body.question) });
        return route.fulfill({ json: found });
      }
      if (method === "DELETE") {
        calls.push(["DELETE case", found.id]);
        cases = cases.filter((c) => c !== found);
        return route.fulfill({ status: 204, body: "" });
      }
    }
    if (path === "/eval-runs" && method === "POST") {
      calls.push(["POST run", route.request().postDataJSON()]);
      runPolls = 0;
      const run = {
        id: "run-1",
        status: "running",
        started_by: "visual-review",
        started_at: now(),
        finished_at: null,
        prompt_version: "builtin-10.t3.u0.mask",
        total: 0,
        passed: 0,
        not_scored: 0,
        results: [],
        error: null,
      };
      runs = [run, ...runs];
      return route.fulfill({ status: 202, json: run });
    }
    if (path === "/eval-runs" && method === "GET") {
      const running = runs.find((r) => r.status === "running");
      if (running) {
        runPolls += 1;
        calls.push(["GET runs", runPolls]);
        if (runPolls >= 2) {
          const target = cases.find((c) => c.enabled);
          Object.assign(running, {
            status: "done",
            finished_at: now(),
            total: 1,
            passed: 0,
            not_scored: 1,
            results: [
              {
                case_id: target.id,
                outcome: "not_scored",
                failures: ["无法重算期望值：没有这个模型的使用权限"],
                expected: [],
              },
              {
                case_id: "gone-case",
                outcome: "failed",
                failures: [`exact_answers: 回答里没有逐字出现：${AMOUNT}`],
                expected: [AMOUNT],
              },
            ],
          });
        }
      }
      return route.fulfill({ json: runs });
    }
    if (path === "/sessions" && method === "GET") return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
  return context;
};

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];
const context = await makeContext(browser);
const page = await context.newPage();
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
await page.goto(`${base}/settings/ai-provider`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});


await page.getByRole("tab", { name: /^(评测|Evaluation)$/ }).click({ timeout: 120_000 });
await page.locator('[data-slot="eval-no-cases"]').waitFor();
assert.equal(await page.locator('[data-slot="eval-run"]').isDisabled(), true, "没有题时不能运行");


await page.getByRole("tab", { name: /对话审阅|Conversation review/ }).click();
await page.locator('[data-view="feedback"]').click();
await page.locator('[data-slot="feedback-row"]').first().waitFor();
await page.locator('[data-slot="feedback-to-eval"]').click();
await until(() => calls.find((c) => c[0] === "POST draft"), "转成评测题的请求");
assert.equal(calls.find((c) => c[0] === "POST draft")[1], MESSAGE);


await page.getByRole("tab", { name: /^(评测|Evaluation)$/ }).click();
const card = page.locator('[data-slot="eval-case"]').first();
await card.getByText("2026 年 9 月各区域退款额").waitFor();
await card.locator('[data-slot="eval-preview"]').getByText(AMOUNT).waitFor();
await card.getByText("refunds.amount").waitFor();
assert.equal(
  await page.locator('[data-slot="eval-run"]').isDisabled(),
  true,
  "草稿未启用，不能运行",
);
assert.equal(await page.locator('[data-slot="eval-warning"]').count(), 0);


await card.getByRole("switch").click();
const enabled = await until(() => calls.find((c) => c[0] === "PUT case"), "启用的保存请求");
assert.equal(enabled[2].enabled, true);
assert.deepEqual(enabled[2].query, QUERY);
assert.equal(enabled[2].expects, "answer");
await page.waitForFunction(
  () => !document.querySelector('[data-slot="eval-run"]')?.disabled,
  null,
  {
    timeout: 10_000,
  },
);


await card.getByRole("button", { name: /^(编辑|Edit)$/ }).click();
const dialog = page.getByRole("dialog");
await dialog.getByLabel(/^(查询（JSON）|Query \(JSON\))$/).fill("{不是 JSON");
await dialog.getByRole("button", { name: /^(保存|Save)$/ }).click();
await dialog.locator('[data-slot="eval-case-error"]').waitFor();
assert.equal(calls.filter((c) => c[0] === "PUT case").length, 1, "坏 JSON 不发请求");
await dialog.getByLabel(/^(查询（JSON）|Query \(JSON\))$/).fill(JSON.stringify(QUERY, null, 2));
await dialog.getByLabel(/^(题面|Question)$/).fill("上个月各区域退款额");
await dialog.getByRole("button", { name: /^(保存|Save)$/ }).click();
await page
  .locator('[data-slot="eval-warning"]')
  .getByText(/具体月份/)
  .waitFor();
await dialog.waitFor({ state: "hidden" });
const edited = calls.filter((c) => c[0] === "PUT case").at(-1);
assert.equal(edited[2].question, "上个月各区域退款额");


await card.getByRole("button", { name: /用我的权限重算|Recalculate with my permissions/ }).click();
await until(() => calls.find((c) => c[0] === "POST recompute"), "重算请求");
await card.locator('[data-slot="eval-preview"]').getByText("88.50").waitFor();


await page.getByRole("button", { name: /新建评测题|New evaluation question/ }).click();
const add = page.getByRole("dialog");
await add.getByLabel(/^(题面|Question)$/).fill("上个月的估值是多少");
await add.getByLabel(/^(期望|Expectation)$/).click();
await page.getByRole("option", { name: /应说查不到|Should say it can't be found/ }).click();
await add
  .getByLabel(/回答里应出现的话|Phrases the answer should contain/)
  .fill("查不到\n没有这个指标");
await add.getByRole("button", { name: /^(保存|Save)$/ }).click();
const created = await until(() => calls.find((c) => c[0] === "POST case"), "新建请求");
assert.equal(created[1].expects, "missing");
assert.equal(created[1].query, null);
assert.deepEqual(created[1].phrases, ["查不到", "没有这个指标"]);


await page.locator('[data-slot="eval-run"]').click();

await page
  .getByRole("alertdialog")
  .getByRole("button", { name: /^(运行评测|Run evaluation)$/ })
  .click();
const started = await until(() => calls.find((c) => c[0] === "POST run"), "启动运行的请求");
assert.deepEqual(started[1], { memory: true });
await page.locator('[data-slot="eval-run-row"][data-status="running"]').waitFor();
assert.equal(await page.locator('[data-slot="eval-run"]').isDisabled(), true, "运行中不能再点");
await page.locator('[data-slot="eval-run-row"][data-status="done"]').waitFor({ timeout: 20_000 });
assert.ok(calls.filter((c) => c[0] === "GET runs").length >= 2, "每 3 秒轮询直到结束");
const runRow = page.locator('[data-slot="eval-run-row"]').first();
await runRow.getByText(/通过 0\/1|Passed 0\/1/).waitFor();
await runRow
  .getByText(/未评分 1|Not scored 1/)
  .first()
  .waitFor();
await runRow.getByRole("button", { name: /查看每题结果|Show per-question results/ }).click();
const results = runRow.locator('[data-slot="eval-run-results"]');
await results.getByText(/没有这个模型的使用权限/).waitFor();
await results.getByText(/（这道题已删除）|\(this question was deleted\)/).waitFor();
await results.getByText(new RegExp(AMOUNT)).first().waitFor();
await page.waitForFunction(
  () => !document.querySelector('[data-slot="eval-run"]')?.disabled,
  null,
  {
    timeout: 10_000,
  },
);


for (const [tab, label] of [
  [/^(提示词|Prompts)$/, "提示词"],
  [/^(技能|Skills)$/, "技能"],
]) {
  await page.getByRole("tab", { name: tab }).click();
  const hint = page.locator('[data-slot="last-eval-hint"]');
  await hint.waitFor();
  const text = await hint.innerText();
  assert.match(text, /builtin-10\.t3\.u0\.mask/, `${label}页：带提示词版本`);
  assert.match(text, /0\/1/, `${label}页：带通过数`);
}


await page.getByRole("tab", { name: /^(评测|Evaluation)$/ }).click();
await page
  .locator('[data-slot="eval-case"]')
  .first()
  .getByRole("button", { name: /^(删除|Delete)$/ })
  .click();
await page
  .getByRole("alertdialog")
  .getByRole("button", { name: /^(删除|Delete)$/ })
  .click();
await until(() => calls.find((c) => c[0] === "DELETE case"), "删除请求");

await browser.close();
assert.deepEqual(problems, [], `页面上有错误：\n${problems.join("\n")}`);
console.log("assistant-eval-smoke 通过");
