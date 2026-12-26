








import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures, workflowCode } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 950 },
});
const code = workflowCode({
  nodes: [
    { id: "start", kind: "start", label: "start", config: {}, position: { x: 100, y: 40 } },
    { id: "end", kind: "end", label: "end", config: {}, position: { x: 100, y: 200 } },
  ],
  edges: [{ source: "start", target: "end" }],
});
code.setApplyReady(true);
code.setModelApplyReady(true);
await installVisualFixtures(context, { code });
await context.route("**/api/v1/flows/node-types", (r) =>
  r.fulfill({
    json: ["start", "end"].map((kind) => ({
      kind,
      version: "1",
      latest: true,
      config_schema: {},
      default_config: {},
      repeatable: "never",
      local_vars: [],
      literal_fields: [],
    })),
  }),
);

const listed = ["visual"];
await context.route("**/api/v1/spaces/visual-space/resources", (r) =>
  r.fulfill({
    json: {
      items: listed.map((id) => ({
        kind: "workflow",
        id,
        name: id,
        space_id: "visual-space",
        shared: false,
        permissions: ["view", "edit", "delete", "manage", "schedule", "run"],
      })),
    },
  }),
);
const page = await context.newPage();
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
const dialog = page.getByTestId("apply-dialog");
const until = async (check, message) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(message);
};
const drafts = () => code.writes.filter((w) => w.kind === "draft").length;


await page.goto(`${base}/workflows`, { waitUntil: "domcontentloaded", timeout: 180_000 });
await page.getByText("估值数据核对").first().waitFor({ timeout: 120_000 });
await page.waitForTimeout(3000);
await page.getByRole("button", { name: "新建工作流" }).first().click();
await page.locator("#wf-name").fill("新流程");
assert.equal(await page.locator("#wf-id").count(), 0, "编码不给填");
await page.getByRole("button", { name: "创建并进入画布" }).click();
await page.waitForURL(/\/workflows\/edit\?id=workflow_new_/, { timeout: 30_000 });
const fresh = new URL(page.url()).searchParams.get("id");
listed.push(fresh);
assert.equal(code.stashes.get(`workflow/${fresh}`)?.definition.name, "新流程", "新建写进暂存");
assert.equal(drafts(), 0, "新建不写草稿");
await page.locator('.react-flow__node[data-id="start"]').waitFor({ timeout: 60_000 });
await page.getByTestId("workflow-apply").click();
await dialog.getByText("应用工作流「新流程」").waitFor({ timeout: 15_000 });
const created = code.checks.at(-1).items[0];
assert.deepEqual(created.base, {}, "线上还没有：基线是空的");
assert.equal(created.directory, fresh);
await dialog.getByTestId("apply-submit").click();
await page
  .locator('[data-testid="apply-progress"][data-state="applied"]')
  .waitFor({ timeout: 20_000 });
assert.equal(code.resources.get(`workflow/${fresh}`).definition.name, "新流程");


await page.goto(`${base}/workflows`, { waitUntil: "domcontentloaded" });
const menu = page.getByRole("button", { name: /估值数据核对/ }).last();
await menu.waitFor({ timeout: 60_000 });
await page.waitForTimeout(2000);
await menu.click();
await page.getByRole("menuitem", { name: "重命名" }).click();
await page.locator("#wf-rename").fill("估值核对（改）");
await page.getByRole("button", { name: "保存", exact: true }).click();
await dialog.getByText("应用工作流「估值核对（改）」").waitFor({ timeout: 15_000 });
assert.equal(code.checks.at(-1).items[0].definition.name, "估值核对（改）");
assert.equal(code.checks.at(-1).items[0].op, "save");
await dialog.getByRole("button", { name: "取消" }).click();
await page.getByText("已取消").first().waitFor();
await page.getByRole("button", { name: "保存", exact: true }).click();
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached" });
assert.equal(
  code.writes.filter((w) => w.kind === "apply").at(-1).body.items[0].definition.name,
  "估值核对（改）",
);


await page.keyboard.press("Escape");
await menu.click();
await page.getByRole("menuitem", { name: "删除" }).click();
await page.getByRole("dialog").getByRole("button", { name: "删除", exact: true }).click();
await dialog.waitFor({ timeout: 15_000 });
assert.equal(code.checks.at(-1).items[0].op, "delete");
await dialog.getByTestId("apply-submit").click();
await dialog.waitFor({ state: "detached" });
assert.equal(code.writes.filter((w) => w.kind === "apply").at(-1).body.items[0].op, "delete");


await page.getByRole("button", { name: "新建工作流" }).first().click();
await page.locator("#wf-name").fill("临时流程");
await page.getByRole("button", { name: "创建并进入画布" }).click();
await page.waitForURL(/\/workflows\/edit\?id=workflow_new_/, { timeout: 30_000 });
const tmp = new URL(page.url()).searchParams.get("id");
listed.push(tmp);
await page.goto(`${base}/workflows`, { waitUntil: "domcontentloaded" });
const tmpMenu = page.getByRole("button", { name: /临时流程/ }).last();
await tmpMenu.waitFor({ timeout: 60_000 });
await page.waitForTimeout(2000);
const checksBefore = code.checks.length;
await tmpMenu.click();
await page.getByRole("menuitem", { name: "重命名" }).click();
await page.locator("#wf-rename").fill("临时流程（改）");
await page.getByRole("button", { name: "保存", exact: true }).click();
await page.locator("#wf-rename").waitFor({ state: "detached" });
assert.equal(code.stashes.get(`workflow/${tmp}`).definition.name, "临时流程（改）");
await page
  .getByRole("button", { name: /临时流程（改）/ })
  .last()
  .click();
await page.getByRole("menuitem", { name: "删除" }).click();
await page.getByRole("dialog").getByRole("button", { name: "删除", exact: true }).click();
await until(() => !code.stashes.has(`workflow/${tmp}`), "删除没有丢掉暂存");
assert.equal(code.checks.length, checksBefore, "暂存里的改名、删除不弹确认框、不检查");
assert.equal(drafts(), 0, "从头到尾没写草稿");

assert.deepEqual(problems, []);
await browser.close();
console.log("✅ workflow-library-apply-smoke 通过");
