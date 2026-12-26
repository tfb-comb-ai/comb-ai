
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5273";
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1366, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context);
await context.addInitScript(() => localStorage.setItem("shuzi.space", "work-a"));
const spaces = ["work-a", "target-b"].map((id) => ({
  id,
  code: id,
  name: id,
  kind: "team",
  role: "owner",
  owner_id: "visual-review",
  archived: false,
  tenant_id: "default",
  can_manage: true,
  permissions: [],
  member_count: 1,
  resource_count: 0,
}));

await context.route(/\/api\/v1\/spaces(\?.*)?$/, (route) => route.fulfill({ json: spaces }));
await context.route("**/api/v1/spaces/*/resources", (route) =>
  route.fulfill({ json: { items: [], counts: {} } }),
);
await context.route("**/api/v1/connections", (route) =>
  route.fulfill({
    json: ["work-a", "target-b", null].map((space_id) => ({
      spec: {
        id: `scope-${space_id ?? "platform"}`,
        name: `连接-${space_id ?? "platform"}`,
        space_id,
        kind: "postgresql",
        enabled: true,
        read_only: true,
        host: "localhost",
        port: 5432,
        database: "fixture",
      },
    })),
  }),
);
await context.route("**/api/v1/credentials", (route) =>
  route.fulfill({
    json: ["work-a", "target-b", null].map((space_id) => ({
      id: `scope-${space_id ?? "platform"}`,
      code: `scope-${space_id ?? "platform"}`,
      name: `凭据-${space_id ?? "platform"}`,
      space_id,
      kind: "token",
      enabled: true,
      created_at: "2026-10-05T00:00:00Z",
      updated_at: "2026-10-05T00:00:00Z",
      revision: 1,
      active: true,
      owner_id: "visual-review",
    })),
  }),
);
const page = await context.newPage();
page.setDefaultTimeout(60_000);
try {
  for (const prefix of ["/admin/connections?", "/settings?section=connections&"]) {
    await page.goto(`${base}${prefix}scope=spaces&targetSpace=target-b`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.locator('[data-slot="settings-content"] tbody tr').first().waitFor();
    const text = await page.locator('[data-slot="settings-content"]').innerText();
    assert.match(text, /连接-target-b/, "旧 URL 必须使用 targetSpace 而不是当前工作空间");
    assert.doesNotMatch(text, /连接-work-a|连接-platform/);
    assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.space")), "work-a");
  }
  for (const prefix of ["/admin/credentials?", "/settings?section=credentials&"]) {
    await page.goto(`${base}${prefix}scope=platform`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.locator('[data-slot="settings-content"] tbody tr').first().waitFor();
    const text = await page.locator('[data-slot="settings-content"]').innerText();
    assert.match(text, /凭据-platform/);
    assert.doesNotMatch(text, /凭据-work-a|凭据-target-b/);
  }
  await page.goto(`${base}/admin/connections`, { waitUntil: "domcontentloaded" });
  await page.waitForURL("**/settings?scope=spaces&section=connections&targetSpace=work-a");
  await page.getByText("连接-work-a", { exact: true }).waitFor();
  assert.doesNotMatch(
    await page.locator('[data-slot="settings-content"]').innerText(),
    /连接-target-b|连接-platform/,
  );
  await page.goto(`${base}/settings?scope=spaces`, { waitUntil: "domcontentloaded" });
  await page
    .locator('[data-slot="settings-content"] a[href*="targetSpace=target-b"]')
    .first()
    .waitFor();
  assert.equal(
    new URL(page.url()).searchParams.get("targetSpace"),
    null,
    "新的无目标空间设置保留目录",
  );
  await page.goto(`${base}/admin/connections?scope=spaces&targetSpace=inaccessible`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByText("空间不可访问", { exact: true }).waitFor();
  assert.doesNotMatch(
    await page.locator('[data-slot="settings-content"]').innerText(),
    /连接-work-a|连接-target-b|连接-platform/,
  );
  assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.space")), "work-a");
  console.log("新旧设置 URL 的连接 targetSpace、凭据 platform scope 与工作空间隔离通过。");
} finally {
  await browser.close();
}
