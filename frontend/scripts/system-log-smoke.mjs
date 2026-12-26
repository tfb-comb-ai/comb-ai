











import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { loginRealStack, signInContext } from "./real-stack-auth.mjs";

const web = process.env.WEB || "http://localhost:5173";
const apiBase = process.env.API || "http://localhost:8000";
const shotDir = process.env.SHOT_DIR || join(process.cwd(), "system-log-shots");
mkdirSync(shotDir, { recursive: true });
const log = (...args) => console.log("·", ...args);

const { tokens, call } = await loginRealStack(apiBase);
const me = await call("GET", "/auth/me");
assert.equal(me.role, "admin", "要平台管理员的身份（SHUZI_TOKEN）");
const streams = await call("GET", "/admin/system-logs/streams");
assert.ok(streams.available, `日志目录不可用：${streams.reason}（后端要带 LOG_ROOT 启动）`);
assert.ok(
  streams.streams.some((s) => s.service === "api"),
  "流列表里没有 api",
);


const marker = `syslogsmoke${Date.now()}`;
const probe = await fetch(`${apiBase}/api/v1/spaces/${marker}/members`, {
  headers: { authorization: `Bearer ${tokens.access_token}` },
});
assert.equal(probe.status, 404);
log("特征请求", marker, probe.status, probe.headers.get("x-request-id"));

const browser = await chromium.launch({
  executablePath: process.env.SHOT_CHROME || "/opt/google/chrome/chrome",
  args: ["--no-sandbox"],
});
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    locale: "zh-CN",
  });
  await signInContext(context, tokens);
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name) => page.screenshot({ path: join(shotDir, `${name}.png`), fullPage: false });
  const rows = page.getByTestId("system-log-row");

  const searched = async (action) => {
    const response = page.waitForResponse(
      (r) => r.url().includes("/api/v1/admin/system-logs?") && r.request().method() === "GET",
      { timeout: 30_000 },
    );
    await action();
    const res = await response.catch(async (e) => {
      await shot("fail");
      throw e;
    });
    assert.ok(res.ok(), `查询失败：HTTP ${res.status()} ${await res.text()}`);
    await page.waitForTimeout(300);
    return res.json();
  };
  const attr = (name) => rows.evaluateAll((els, n) => els.map((e) => e.getAttribute(n)), name);


  const first = page.waitForResponse((r) => r.url().includes("/api/v1/admin/system-logs?"));
  await page.goto(`${web}/settings?scope=platform&section=system-logs`);
  const firstRes = await first;
  const firstUrl = new URL(firstRes.url());
  assert.ok(firstRes.ok(), `默认查询失败：HTTP ${firstRes.status()}`);
  const defaultStream = firstUrl.searchParams.get("stream");
  assert.match(defaultStream, /^(api\/)?api\.log$/, "默认要选 api 的日志");
  const span =
    Date.parse(firstUrl.searchParams.get("end")) - Date.parse(firstUrl.searchParams.get("start"));
  assert.ok(Math.abs(span - 3600_000) < 5000, `默认应是最近 1 小时，实际 ${span} ms`);
  const firstPage = await firstRes.json();
  await rows.first().waitFor();
  log(
    "默认查询",
    defaultStream,
    `${firstPage.lines.length} 条`,
    `扫描 ${firstPage.scanned_bytes} 字节`,
  );
  log("页脚", await page.getByTestId("system-log-footer").innerText());
  await page.getByTestId("system-log-stream").click();
  const option = page.getByRole("option", { name: defaultStream });
  await option.waitFor();
  await shot("1-stream-list");
  await page.keyboard.press("Escape");
  await shot("2-default");


  await page.getByPlaceholder("关键词").fill(marker);
  let data = await searched(() => page.getByTestId("system-log-search").click());
  assert.ok(
    data.lines.some((l) => l.path?.includes(marker) && l.user_id === me.actor_id),
    "没找到我发的特征请求",
  );
  const markerRow = rows
    .filter({ hasText: marker })
    .filter({ has: page.getByTestId("system-log-user") })
    .first();
  await markerRow.waitFor();
  log("找到特征请求", data.lines.length, "条命中");


  await page.getByPlaceholder("关键词").fill("");
  data = await searched(() => markerRow.getByTestId("system-log-user").click());
  assert.ok(data.lines.length > 0, "按我筛没有结果");
  const users = await attr("data-user-id");
  assert.ok(
    users.every((u) => u === me.actor_id),
    `按用户筛出了别人：${[...new Set(users)]}`,
  );
  log("按用户筛", users.length, "条，全是我");
  await shot("3-by-user");


  data = await searched(() => page.getByRole("button", { name: "清除用户筛选" }).click());
  await page.getByPlaceholder("关键词").fill(marker);
  data = await searched(() => page.getByTestId("system-log-search").click());
  const withRid = data.lines.find((l) => l.request_id);
  assert.ok(withRid, "特征请求的日志行都没有请求编号");
  await page.getByPlaceholder("关键词").fill("");
  data = await searched(() =>
    rows
      .filter({ has: page.getByTestId("system-log-request") })
      .first()
      .getByTestId("system-log-request")
      .click(),
  );
  const rid = await page.getByTestId("system-log-request-id").inputValue();
  assert.equal(rid, withRid.request_id);
  const rids = await attr("data-request-id");
  assert.ok(rids.length >= 2, `同一个请求应有访问日志和报错两行，实际 ${rids.length}`);
  assert.ok(
    rids.every((r) => r === rid),
    `按请求编号筛出了别的：${[...new Set(rids)]}`,
  );
  log("按请求编号筛", rid, rids.length, "条");
  await shot("4-by-request");


  await rows.first().click();
  const detail = page.getByTestId("system-log-detail");
  await detail.waitFor();
  const text = await detail.innerText();
  assert.ok(text.includes(rid) && text.includes("原文"), "展开的内容不全");
  assert.ok(await detail.getByRole("link", { name: "在报错日志里看" }).isVisible());
  await shot("5-detail");


  await page.getByTestId("system-log-request-id").fill("");
  data = await searched(() => page.getByTestId("system-log-problems").click());
  const levels = await attr("data-level");
  const statuses = await attr("data-status");
  assert.ok(levels.length > 0, "只看异常没有结果（应该至少有我那条 404）");
  levels.forEach((lv, i) => {
    const ok = ["warning", "error", "critical"].includes(lv) || Number(statuses[i]) >= 400;
    assert.ok(ok, `只看异常里混进了正常的一行：${lv} ${statuses[i]}`);
  });
  log("只看异常", levels.length, "条");
  await shot("6-problems");


  const more = page.getByRole("button", { name: /加载更早的|继续往前找/ });
  if (data.next_cursor && (await more.count())) {
    const before = await rows.count();
    await searched(() => more.first().click());
    const ids = await rows.evaluateAll((els) => els.length);
    assert.ok(ids > before, "加载更早的之后条数没变");
    log("加载更早的", before, "→", ids);
  }
  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  console.log("✓ 系统日志冒烟通过，截图在", shotDir);
} finally {
  await browser.close();
}
