import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 850 },
    permissions: ["clipboard-read", "clipboard-write"],

    locale: "zh-CN",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  const full = "X".repeat(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api/v1", "");
    const reply = (body) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/auth/me")
      return reply({
        actor_id: "admin",
        actor_type: "user",
        display_name: "Admin",
        role: "admin",
        tenant_id: "t",
      });
    if (path === "/jobs")
      return reply({
        items:
          url.searchParams.get("bucket") === "done"
            ? [
                {
                  id: "run-hidden",
                  kind: "workflow",
                  title: "每日同步",
                  workflow_id: "flow1",
                  version: 3,
                  trigger_type: "schedule",
                  rows_written: 42,
                  version_id: "output-1",
                  status: "success",
                  queued_at: "2026-09-23T10:00:00Z",
                  finished_at: "2026-09-23T10:00:01Z",
                  actor_id: "user-123",
                  detail_href: "/workflows/runs?run=run-hidden",
                },
                {
                  id: "run-old",
                  kind: "workflow",
                  title: "每日同步",
                  workflow_id: "flow1",
                  version: 2,
                  trigger_type: "manual",
                  rows_written: 5,
                  status: "failed",
                  queued_at: "2026-09-20T10:00:00Z",
                  finished_at: "2026-09-23T12:00:00Z",
                  actor_id: "user-123",
                },
                {
                  id: "run-other",
                  kind: "workflow",
                  title: "夜间校验",
                  workflow_id: "flow2",
                  version: 1,
                  trigger_type: "manual",
                  rows_written: 8,
                  status: "success",
                  queued_at: "2026-09-22T09:00:00Z",
                  finished_at: "2026-09-23T11:00:00Z",
                  actor_id: "user-456",
                },
                {
                  id: "export-1",
                  kind: "export",
                  title: "导出 csv",
                  status: "success",
                  queued_at: "2026-09-21T10:00:00Z",
                  finished_at: "2026-09-23T10:30:00Z",
                },
              ]
            : [],
        active_count: 0,
        done_count: 4,
      });
    if (path === "/flows/runs")
      return reply([
        {
          id: "run1",
          workflow_id: "flow1",
          version: 1,
          trigger_type: "manual",
          status: "success",
          started_at: "2026-09-23T10:00:00Z",
          finished_at: "2026-09-23T10:00:01Z",
          rows_written: 1,
        },
      ]);
    if (["/flows/runs/run1", "/flows/runs/run-hidden", "/flows/runs/run-old"].includes(path))
      return reply({
        id: path.split("/").at(-1),
        workflow_id: "flow1",
        version: 1,
        trigger_type: "manual",
        status: "success",
        actor_id: "user-123",
        actor_name: "张三",
        request_ip: "203.0.113.42",
        request_user_agent: "Mozilla/5.0 (Windows NT 10.0) Chrome/126.0",
        started_at: "2026-09-23T10:00:00Z",
        inputs: { variables: { big: full }, secrets: {} },
        nodes: [
          {
            node_id: "n1",
            kind: "http",
            label: "解析 JSON",
            status: "success",
            duration_ms: 407,
            note: full,
            sample: [{ data: full }],
          },
        ],
      });
    return reply([]);
  });
  const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
  await page.goto(base + "/admin/jobs");
  const group = page.getByRole("button", { name: "展开 每日同步 的运行记录" });
  await group.waitFor();
  assert.deepEqual(
    await page
      .locator("tbody > tr")
      .evaluateAll((rows) =>
        rows.map((row) => row.getAttribute("data-group-id") ?? row.getAttribute("data-job-id")),
      ),
    ["flow1", "flow2", "export-1"],
  );
  assert.ok((await page.locator('tr[data-group-id="flow1"]').innerText()).includes("工作流"));
  assert.ok((await page.locator('tr[data-group-id="flow1"]').innerText()).includes("flow1"));
  assert.equal(
    await page.getByRole("button", { name: /查看 每日同步 第.*版的运行日志/ }).count(),
    0,
  );
  await group.click();
  assert.deepEqual(
    await page
      .locator("tr[data-run-id]")
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-run-id"))),
    ["run-hidden", "run-old"],
  );
  assert.ok((await page.locator('tr[data-run-id="run-old"]').innerText()).includes("每日同步"));
  assert.ok((await page.locator('tr[data-run-id="run-old"]').innerText()).includes("run-old"));
  assert.equal(
    await page.getByRole("button", { name: /查看 每日同步 第.*版的运行日志/ }).count(),
    2,
  );
  await group.click();
  assert.equal(await page.locator("tr[data-run-id]").count(), 0);
  await group.click();
  assert.ok((await page.locator('tr[data-run-id="run-hidden"]').innerText()).includes("定时"));
  assert.ok((await page.locator('tr[data-run-id="run-hidden"]').innerText()).includes("42"));
  await page.getByRole("button", { name: "查看 每日同步 第 3 版的运行日志" }).click();
  assert.equal(new URL(page.url()).pathname, "/admin/jobs", "运行日志应在作业管理页打开");
  await page.getByRole("dialog", { name: "执行详情" }).getByText("张三").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "执行详情" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "展开全部运行" }).click();
  assert.equal(await page.locator("tr[data-group-id]").count(), 0, "逐条模式不应再按工作流合并");
  assert.deepEqual(
    await page
      .locator("tbody > tr")
      .evaluateAll((rows) =>
        rows.map((row) => row.getAttribute("data-run-id") ?? row.getAttribute("data-job-id")),
      ),
    ["run-hidden", "run-other", "export-1", "run-old"],
  );
  assert.ok((await page.locator('tr[data-run-id="run-hidden"]').innerText()).includes("每日同步"));
  await page.getByRole("button", { name: "查看 每日同步 第 3 版的运行日志" }).click();
  await page.getByRole("dialog", { name: "执行详情" }).getByText("张三").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "执行详情" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "按类型和归属汇总" }).click();
  assert.equal(await page.locator("tr[data-group-id]").count(), 2);
  await page.getByRole("button", { name: /队列中/ }).click();
  await page.getByText("队列是空的").waitFor();
  await page.getByRole("button", { name: "已完成" }).click();
  await page.getByRole("button", { name: "展开 每日同步 的运行记录" }).waitFor();
  await page.goto(base + "/workflows/runs");
  await page.getByRole("button", { name: /查看 .* 的执行详情/ }).click();
  const drawer = page.getByRole("dialog", { name: "执行详情" });
  await drawer.waitFor();
  assert.equal(await drawer.getAttribute("data-side"), "right");
  await drawer.getByText("张三").waitFor();
  assert.ok((await drawer.innerText()).includes("张三"));
  assert.ok((await drawer.innerText()).includes("203.0.113.42"));
  assert.ok((await drawer.innerText()).includes("Chrome/126.0"));
  const sample = drawer.locator("pre code");
  assert.ok((await sample.innerText()).includes(full), "JSON 代码块应显示完整样例");
  assert.ok(await drawer.evaluate((element) => element.scrollHeight > element.clientHeight));
  await drawer.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  assert.ok(await drawer.evaluate((element) => element.scrollTop > 0));
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    ),
  );
  await page.getByRole("button", { name: "复制 解析 JSON 的完整样例" }).click();
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())).includes(full));
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "detached" });
  assert.equal(await page.locator("tbody tr").count(), 1);
  assert.deepEqual(errors, []);
  console.log("作业表格汇总/逐条切换、倒序与右侧日志，运行记录页完整 JSON 复制通过");
} finally {
  await browser.close();
}
