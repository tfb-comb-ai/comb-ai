











import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const web = process.env.WEB || "http://localhost:5173";
const shotDir = process.env.SHOT_DIR || join(process.cwd(), "user-ref-shots");
mkdirSync(shotDir, { recursive: true });
const log = (...args) => console.log("·", ...args);

const ZHANG = "b31ed78e-36a4-4211-9ced-d12aaf64e9f6";
const people = {
  [ZHANG]: {
    id: ZHANG,
    kind: "user",
    display_name: "张三",
    code: "san.zhang",
    email: "san.zhang@corp.example",
    sources: ["Microsoft"],
    enabled: true,
  },
  scheduler: { id: "scheduler", kind: "system" },
};
const at = "2026-11-22T08:00:00Z";
const job = (id, actor, title) => ({
  id,
  kind: "dataset",
  title,
  status: "success",
  raw_status: "succeeded",
  actor_id: actor,
  queued_at: at,
  started_at: at,
  finished_at: at,
  note: "",
});

const browser = await chromium.launch({
  executablePath: process.env.SHOT_CHROME || "/opt/google/chrome/chrome",
  args: ["--no-sandbox"],
});
const errors = [];
const lookups = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1500, height: 900 },
    locale: "zh-CN",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await context.addInitScript(() => localStorage.setItem("shuzi.access_token", "fixture"));
  await installVisualFixtures(context);

  await context.route("**/api/v1/jobs?**", (route) =>
    route.fulfill({
      json: {
        items: [job("j1", ZHANG, "估值数据集"), job("j2", "scheduler", "租赁数据集")],
        active_count: 0,
        done_count: 2,
      },
    }),
  );
  await context.route("**/api/v1/admin/error-logs?**", (route) =>
    route.fulfill({
      json: [
        {
          id: "e1",
          occurred_at: at,
          last_seen_at: at,
          count: 1,
          source: "frontend",
          level: "error",
          event: "frontend_error",
          message: "boom",
          detail: { actor: ZHANG },
        },
      ],
    }),
  );
  await context.route("**/api/v1/users/lookup", (route) => {
    const ids = route.request().postDataJSON().ids;
    lookups.push(ids);
    return route.fulfill({ json: ids.map((id) => people[id] ?? { id, kind: "unknown" }) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name) => page.screenshot({ path: join(shotDir, `${name}.png`) });


  await page.goto(`${web}/admin/jobs`);
  const zhang = page.locator(`[data-user-ref="${ZHANG}"]`).first();
  await zhang.waitFor();
  await page.locator('[data-user-ref="scheduler"]').first().waitFor();
  assert.equal((await zhang.innerText()).trim(), "张三");
  assert.equal(
    (await page.locator('[data-user-ref="scheduler"]').first().innerText()).trim(),
    "调度器",
  );
  assert.equal(await page.getByText(ZHANG, { exact: true }).count(), 0, "表格里不该出现编号");
  assert.equal(lookups.length, 1, `一页应只认一次人，实际 ${lookups.length} 次`);
  assert.deepEqual([...lookups[0]].sort(), [ZHANG, "scheduler"].sort());
  log("作业页显示名字", lookups[0]);
  await shot("1-jobs");


  await zhang.click();
  const card = page.locator(`[data-user-ref-card="${ZHANG}"]`);
  await card.waitFor();
  const text = await card.innerText();
  for (const want of ["san.zhang@corp.example", "san.zhang", "Microsoft", ZHANG])
    assert.ok(text.includes(want), `卡片里没有 ${want}：${text}`);
  await card.getByRole("button", { name: "复制编号" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), ZHANG);
  assert.ok(await card.getByRole("link", { name: "在用户管理中查看" }).count());
  log("卡片有邮箱、登录方式、编号，复制成功");
  await shot("2-card");
  await page.keyboard.press("Escape");


  await page.goto(`${web}/settings?scope=platform&section=error-logs`);
  await page.getByTestId("error-log-row").first().click();
  const who = page.locator(`[data-user-ref="${ZHANG}"]`).first();
  await who.waitFor();
  assert.equal((await who.innerText()).trim(), "张三");
  log("报错日志展开后显示名字");
  await shot("3-error-log");

  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  console.log("✅ user-ref 冒烟通过");
} finally {
  await browser.close();
}
