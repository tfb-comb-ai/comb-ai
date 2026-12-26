






import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";

import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const OUT = process.env.SHOT_DIR;
if (OUT) mkdirSync(OUT, { recursive: true });
const shot = (page, name) => (OUT ? page.screenshot({ path: `${OUT}/${name}.png` }) : null);
const now = Date.now();
const iso = (m) => new Date(now + m * 60000).toISOString();
const schedule = (id, target, extra = {}) => ({
  id,
  space_id: "visual-space",
  kind: "dataset",
  target_id: target,
  cron: "0 2 * * *",
  timezone: "Asia/Shanghai",
  tables: [],
  enabled: true,
  next_fire_at: iso(600),
  retry_max: 2,
  retry_interval_seconds: 300,
  timeout_seconds: 21600,
  with_upstream: true,
  after: [],
  channel_ids: [],
  stale_after_hours: null,
  consecutive_skips: 0,
  created_by: "a",
  updated_by: "a",
  created_at: iso(-9000),
  updated_at: iso(-9000),
  last_run_id: "run-1",
  last_status: "failed",
  last_finished_at: iso(-50),
  ...extra,
});
const schedules = [
  schedule("s1", "sales_down", { cron: "0 6 * * 1" }),
  schedule("s2", "sales_up", {
    last_status: "succeeded",
    last_run_id: "run-2",
    cron: "30 */4 * * *",
  }),


  schedule("s3", "env-prod", {
    kind: "environment",
    cron: "0  3 * * *",
    timezone: "UTC",
    after: ["s2"],
    last_status: "succeeded",
    last_run_id: "run-2",
  }),
];
const run = (id, status, extra = {}) => ({
  id,
  schedule_id: "s1",
  space_id: "visual-space",
  kind: "dataset",
  target_id: "sales_down",
  scheduled_for: iso(-60),
  trigger: "schedule",
  status,
  reason: null,
  actor_id: "a",
  retry_of: null,
  cancel_requested: false,
  retry_max: 2,
  retry_interval_seconds: 300,
  timeout_seconds: 21600,
  created_at: iso(-60),
  started_at: iso(-60),
  finished_at: status === "running" ? null : iso(-50),
  ...extra,
});
const runs = [
  run("run-1", "failed"),
  run("run-2", "succeeded", { target_id: "sales_up", schedule_id: "s2" }),
  run("run-3", "running", { trigger: "manual" }),
];
const node = (key, kind, target, status, extra = {}) => ({
  key,
  kind,
  target_id: target,
  after: [],
  status,
  attempt: 1,
  job_id: null,
  next_attempt_at: null,
  started_at: iso(-60),
  finished_at: iso(-55),
  error: null,
  detail: {},
  ...extra,
});
const detail = {
  ...runs[0],
  reason: "模型没有切换，仍在用上一版；下一次成功执行（或一次普通刷新）后切换",
  plan: { nodes: [{ key: "dataset:sales_up" }, { key: "dataset:sales_down" }, { key: "models" }] },
  nodes: [
    node("models", "models", null, "blocked", { error: "上游没有成功，未执行" }),
    node("dataset:sales_up", "dataset", "sales_up", "succeeded", {
      detail: { rows: { orders: 1280 } },
    }),
    node("dataset:sales_down", "dataset", "sales_down", "failed", {
      attempt: 3,
      error: '构建失败：SQL 错误 column "amt" does not exist',
    }),
  ],
  events: [
    { id: 1, node_key: null, level: "info", message: "到点触发", detail: {}, created_at: iso(-60) },
    {
      id: 2,
      node_key: "dataset:sales_up",
      level: "info",
      message: "构建成功：第 12 版数据可用",
      detail: {},
      created_at: iso(-58),
    },
    {
      id: 3,
      node_key: "dataset:sales_down",
      level: "error",
      message: "构建失败：SQL 错误",
      detail: {},
      created_at: iso(-55),
    },
  ],
};
const collection = (id, name) => ({
  draft: {
    id,
    name,
    space_id: "visual-space",
    tables: [
      {
        id: "orders",
        name: "订单",
        storage_mode: "materialized",
        source: { kind: "sql", sql: "select 1" },
        columns: [],
      },
      {
        id: "items",
        name: "明细",
        storage_mode: "materialized",
        source: { kind: "sql", sql: "select 1" },
        columns: [],
      },
    ],
  },
  draft_revision: 1,
  published_revision: 1,
});

const channel = {
  id: "ch-1",
  scope: "space",
  space_id: "visual-space",
  kind: "feishu",
  name: "数据群",
  enabled: true,
  only_platform: false,
  url_configured: true,
  url_hint: "open.feishu.cn …ab12",
  secret_configured: true,
  recipients: [],
  created_by: "a",
  updated_by: "a",
  created_at: iso(-9000),
  updated_at: iso(-9000),
  last_status: "ok",
  last_sent_at: iso(-30),
};
const channels = {
  items: [channel],
  email_available: false,
  email_unavailable_reason: "没有配置发信服务：部署时设置环境变量 SMTP_HOST、SMTP_FROM",
  can_edit: true,
};
const deliveries = [
  {
    id: "d1",
    channel_id: "ch-1",
    channel_name: "数据群",
    event: "failure",
    title: "失败",
    status: "failed",
    attempt: 3,
    error: "对方返回 404",
    schedule_id: "s1",
    run_id: "run-1",
    created_at: iso(-30),
    sent_at: null,
  },
];

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1360, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context);
const errors = [];
await context.route("**/api/v1/**", async (route) => {
  const url = new URL(route.request().url());
  const path = url.pathname.replace("/api/v1", "");
  const json = (data) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
  if (path === "/dataset-collections")
    return json([collection("sales_up", "销售明细（上游）"), collection("sales_down", "销售汇总")]);
  if (path === "/dataset-collections/sales_down") return json(collection("sales_down", "销售汇总"));
  if (path.endsWith("/tasks/channels/deliveries")) return json(deliveries);
  if (path.endsWith("/tasks/channels/ch-1/test")) return json({ ok: true, error: null });
  if (path.endsWith("/tasks/channels") && route.request().method() === "POST")
    return json({ ...channel, id: "ch-2", name: "新群" });
  if (path.endsWith("/tasks/channels")) return json(channels);
  if (path.endsWith("/tasks/schedules")) return json(schedules);
  if (path.endsWith("/tasks/runs")) return json({ items: runs, next_cursor: null });
  if (/\/tasks\/runs\/run-\d$/.test(path)) return json(detail);
  if (route.request().method() === "PUT" && path.endsWith("/schedule")) return json(schedules[0]);
  if (path.endsWith("/tasks/preview"))
    return json({
      nodes: [
        { key: "dataset:sales_up", kind: "dataset", target_id: "sales_up", after: [] },
        {
          key: "dataset:sales_down",
          kind: "dataset",
          target_id: "sales_down",
          after: ["dataset:sales_up"],
        },
        { key: "models", kind: "models", target_id: null, after: [] },
      ],
      cycle: [],
      unchecked_upstreams: ["ext_dim"],
      notes: [],
    });
  return route.fallback();
});
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`${base}/tasks`, { waitUntil: "networkidle" });
await page.getByTestId("task-schedules").waitFor({ timeout: 60000 });
await shot(page, "1-schedules");
assert.ok(await page.getByText("每周一 06:00").isVisible(), "频率写成人话");
await page.getByRole("tab", { name: "执行记录" }).click();
await page.getByTestId("task-runs").waitFor();
await page.getByTestId("task-runs").getByText("销售汇总").first().click();
await page.getByTestId("task-run-nodes").waitFor();
await page.waitForTimeout(1000);
await shot(page, "2-run");
const steps = await page.getByTestId("task-run-nodes").locator("li").allInnerTexts();
assert.match(steps[0], /销售明细（上游）/, "步骤按执行图顺序：上游在前");
assert.match(steps[2], /切换模型/);
await page.keyboard.press("Escape");
await page.getByTestId("task-run-sheet").waitFor({ state: "detached" });
await page.getByTestId("task-center").getByRole("tab", { name: "定时任务" }).click();
await page.getByRole("button", { name: "编辑" }).first().click();
await page.getByTestId("schedule-preview").getByText("销售明细（上游）").waitFor();
await page.waitForTimeout(800);
await shot(page, "3-dialog");
assert.ok(
  await page.getByTestId("schedule-preview").getByText("ext_dim").isVisible(),
  "只检查的上游写出来",
);
const dialog = page.getByTestId("schedule-dialog");
await dialog.getByRole("combobox", { name: "星期" }).click();
await page.getByRole("option", { name: "周二" }).click();
await dialog.getByLabel("时间").fill("07:30");
const alertsBox = dialog.getByTestId("schedule-alerts");
await alertsBox.getByLabel("数据群").check();
await alertsBox.getByText("小时没有成功就告警").click();
await alertsBox.getByLabel("小时", { exact: true }).fill("6");
const put = page.waitForRequest(
  (r) => r.method() === "PUT" && r.url().includes("/tasks/datasets/sales_down/schedule"),
);
await dialog.getByRole("button", { name: "保存" }).click();
const sent = (await put).postDataJSON();
assert.equal(sent.cron, "30 7 * * 2", "按标准 crontab：2 = 周二");
assert.equal(sent.timezone, "Asia/Shanghai");
assert.deepEqual(sent.channel_ids, ["ch-1"], "选的告警渠道");
assert.equal(sent.stale_after_hours, 6);
await dialog.waitFor({ state: "detached" });

await page.getByRole("button", { name: "编辑" }).nth(2).click();
await dialog.waitFor();
assert.equal(await dialog.getByTestId("schedule-preview").count(), 0, "环境级没有执行图预览");
await dialog.getByTestId("schedule-alerts").getByLabel("数据群").check();
const envPut = page.waitForRequest(
  (r) => r.method() === "PUT" && r.url().includes("/tasks/environments/env-prod/schedule"),
);
await dialog.getByRole("button", { name: "保存" }).click();
const envSent = (await envPut).postDataJSON();
assert.equal(envSent.cron, "0  3 * * *", "频率没动过：存着的 cron 原样传回");
assert.equal(envSent.timezone, "UTC");
assert.deepEqual(envSent.channel_ids, ["ch-1"]);
assert.deepEqual(envSent.tables, []);
await dialog.waitFor({ state: "detached" });
await page.getByTestId("task-center").getByRole("tab", { name: "告警渠道" }).click();
const panel = page.getByTestId("alert-channels");
await panel.getByTestId("alert-channel-row").first().waitFor();
assert.ok(await panel.getByText("open.feishu.cn …ab12").isVisible(), "只显示主机和尾号");
assert.ok(await panel.getByTestId("email-unavailable").isVisible(), "没配发信服务时写明原因");
assert.ok(await panel.getByText("对方返回 404").isVisible(), "发送记录带失败原因");
const tested = page.waitForRequest((r) => r.url().includes("/tasks/channels/ch-1/test"));
await panel.getByRole("button", { name: "发送测试" }).click();
await tested;
await panel.getByRole("button", { name: "新建渠道" }).click();
const editor = page.getByTestId("alert-channel-dialog");
await editor.getByLabel("名称").fill("新群");
await editor.getByLabel("Webhook 地址").fill("https://open.feishu.cn/open-apis/bot/v2/hook/abc");
const created = page.waitForRequest(
  (r) => r.method() === "POST" && r.url().endsWith("/tasks/channels"),
);
await editor.getByRole("button", { name: "保存" }).click();
const posted = (await created).postDataJSON();
assert.equal(posted.kind, "feishu");
assert.equal(posted.secret, null, "不填签名密钥 = 不传");
await shot(page, "4-channels");
assert.deepEqual(errors, [], "页面没有报错");
console.log("task-center-smoke ok");
await browser.close();
