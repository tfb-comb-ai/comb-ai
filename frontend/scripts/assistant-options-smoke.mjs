












import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const now = () => new Date().toISOString();
const until = async (check, what) => {
  const end = Date.now() + 15_000;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

const model = (id, label, isDefault = false) => ({
  id,
  label,
  provider: "公司网关",
  context_window: 128000,
  max_output_tokens: 8192,
  is_default: isDefault,
});
let options = {
  models: [
    model("1", "快模型", true),
    {
      ...model("2", "强模型"),
      thinking: [
        { id: "low", label: "低" },
        { id: "high", label: "高" },
      ],
      thinking_default: "low",
    },
  ],
  default_model: "1",
  examples: ["上个月各区域的营收是多少？", "写一份营收分析报告"],
};
const PUBLISHED = [
  {
    id: "valuation",
    name: "估值模型",
    members: [
      {
        name: "v",
        title: "视图",
        measures: [{ name: "v.amount", label: "金额" }],
        dimensions: [
          { name: "v.day", label: "日期", type: "time" },
          { name: "v.region", label: "区域", type: "string" },
        ],
      },
    ],
  },
];
const SID = "22222222-2222-2222-2222-222222222222";
const sse = (events) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
const STREAM = sse([
  { type: "start" },
  { type: "start-step" },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: "好的。" },
  { type: "text-end", id: "t1" },
  { type: "finish-step" },
  { type: "finish" },
]);

const launch = { args: [] };
if (process.env.SHOT_CHROME) {
  launch.executablePath = process.env.SHOT_CHROME;
  launch.args = ["--no-sandbox", "--disable-gpu"];
}
const browser = await chromium.launch(launch);
const context = await browser.newContext({ viewport: { width: 1300, height: 900 } });
await installVisualFixtures(context);
const problems = [];
const chats = [];
let sessions = [];
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();
  if (path === "/options") return route.fulfill({ json: options });
  if (path === "/sessions" && method === "GET") return route.fulfill({ json: sessions });
  if (path === "/sessions" && method === "POST") {
    sessions = [
      {
        id: SID,
        title: "",
        title_source: "auto",
        space_id: null,
        archived: false,
        created_at: now(),
        updated_at: now(),
        last_message_at: now(),
      },
    ];
    return route.fulfill({ status: 201, json: sessions[0] });
  }
  if (path === "/chat" && method === "POST") {
    chats.push(request.postDataJSON());
    return route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: STREAM,
    });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
await context.route("**/api/v1/semantic-models/published", (route) =>
  route.fulfill({ json: PUBLISHED }),
);

const open = async () => {
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
  await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.locator('[data-slot="composer-editor"]').first().waitFor({ timeout: 180_000 });
  return page;
};

const picker = (page) => page.locator('[data-slot="model-picker"]');

const closeMenu = async (page) => {
  await page.keyboard.press("Escape");
  await page.locator('[data-slot="thinking-levels"]').waitFor({ state: "detached" });
};
const chooseModel = async (page, id) => {
  await picker(page).click();
  await page.locator(`[data-model="${id}"]`).click();
};
const chooseLevel = async (page, id) => {
  await picker(page).click();
  await page.locator(`[data-level="${id}"]`).click();
  await closeMenu(page);
};

let page = await open();
const bar = page.locator('[data-slot="choice-bar"]');
await bar.waitFor({ timeout: 60_000 });


const examples = page.locator('[data-slot="examples"]');
await examples.getByRole("button", { name: "上个月各区域的营收是多少？" }).waitFor();
try {
  await examples
    .getByRole("button", { name: /估值模型.*金额|金额.*估值模型/ })
    .waitFor({ timeout: 15_000 });
} catch (error) {
  console.error("--- 示例区 ---\n" + (await examples.innerText()));
  console.error("--- 报错 ---\n" + problems.join("\n"));
  throw error;
}
await examples.getByRole("button", { name: /区域.*金额|金额.*区域/ }).waitFor();
assert.equal(await bar.getByRole("combobox").count(), 0, "输入框旁没有表单下拉（发送时会被重置）");


assert.match(await picker(page).innerText(), /自动|Auto/);
assert.match(await picker(page).getAttribute("title"), /快模型/);
await page.locator('[data-slot="composer-editor"]').first().fill("你好");
await page.locator('[data-slot="composer-editor"]').first().press("Enter");
await until(() => chats[0], "第一次聊天请求");
assert.equal("mode" in chats[0], false, "去掉模式之后请求不带 mode");
assert.equal("model" in chats[0], false, "没有明确选大模型就不带 model");
assert.equal("plan" in chats[0], false, "执行方式是自动时不带 plan");
await page.getByText("好的。").waitFor();
await page.locator('[data-slot="message-model"]').getByText("快模型").waitFor();


await chooseModel(page, "2");
await picker(page).click();
assert.equal(
  await page.locator('[data-level="default"]').getAttribute("aria-checked"),
  "true",
  "没选档位 = 这个大模型的缺省档",
);
await closeMenu(page);
await chooseLevel(page, "high");
await page.locator('[data-slot="composer-editor"]').first().fill("再问一次");
await page.locator('[data-slot="composer-editor"]').first().press("Enter");
await until(() => chats[1], "第二次聊天请求");
assert.equal("mode" in chats[1], false);
assert.equal(chats[1].model, "2");
assert.equal(chats[1].thinking, "high", "发送时表单重置不能把档位改回第一项");


await page.close();
page = await open();
const bar2 = page.locator('[data-slot="choice-bar"]');
await bar2.waitFor({ timeout: 60_000 });
assert.match(await picker(page).innerText(), /强模型/);
await page.close();
options = { ...options, models: [model("1", "快模型", true)], default_model: "1" };
page = await open();
const bar3 = page.locator('[data-slot="choice-bar"]');
await bar3.waitFor({ timeout: 60_000 });
assert.match(await picker(page).innerText(), /自动|Auto/);


await page
  .locator('[data-slot="examples"]')
  .getByRole("button", { name: "写一份营收分析报告" })
  .click();
const clicked = await until(() => chats[2], "点示例后的聊天请求");
assert.equal(clicked.messages[0].parts[0].text, "写一份营收分析报告");
assert.equal("mode" in clicked, false);
assert.equal("model" in clicked, false, "记住的大模型已下线，退回「跟随默认」，不带 model");
assert.equal("thinking" in clicked, false, "默认大模型没有档位：记住的档位也丢掉");

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon|403|404/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-options-smoke 通过");
