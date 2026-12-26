






import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const LIVE = "c".repeat(40);
const OLD = "d".repeat(40);
const NEW = "e".repeat(40);
const summary = (id, commit, status, extra = {}) => ({
  id,
  commit,
  kind: "deploy",
  status,
  phase: status === "succeeded" ? "done" : "compile",
  error: "",
  created_by: "zhang.san",
  created_at: "2026-10-18T01:00:00Z",
  started_at: null,
  finished_at: null,
  approved_by: null,
  ...extra,
});
let pending = summary("dep-pending", NEW, "pending");
const environment = () => ({
  id: "env-visual",
  name: "production",
  auto_deploy: true,
  connections: {},
  uploads: {},
  row_policies: {},
  deployed_commit: LIVE,
  deployment: summary("dep-live", LIVE, "succeeded"),
  active: null,
  refresh_cron: null,
  approvers: ["visual-review", "li.si"],
  separate_author: true,
  pending,
  revision: 3,
});
const posts = [];
const shots = process.env.SHOT_DIR;

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  await installVisualFixtures(context);
  const errors = [];
  await context.route(
    /\/api\/v1\/spaces\/[^/]+\/code\/(environments|deployments).*/,
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/^.*\/code/, "");
      if (request.method() === "PUT") {
        posts.push({ path, body: request.postDataJSON() });
        return route.fulfill({ json: environment() });
      }
      if (request.method() === "POST") {
        posts.push({ path, body: request.postDataJSON() });
        if (path.endsWith("/approve")) {
          pending = null;
          return route.fulfill({ json: { ...summary("dep-pending", NEW, "queued"), log: [] } });
        }
        return route.fulfill({
          status: 202,
          json: { ...summary("dep-rollback", OLD, "pending"), log: [] },
        });
      }
      if (path === "/environments") return route.fulfill({ json: [environment()] });
      if (path === "/environments/production/deployments")
        return route.fulfill({
          json: [summary("dep-live", LIVE, "succeeded"), summary("dep-old", OLD, "succeeded")],
        });
      if (path === "/deployments/dep-old")
        return route.fulfill({
          json: {
            ...summary("dep-old", OLD, "succeeded"),
            log: [{ at: "2026-10-18T01:00:00Z", message: "上线" }],
          },
        });
      return route.fulfill({
        json: { ...summary(path.split("/").at(-1), LIVE, "succeeded"), log: [] },
      });
    },
  );
  let repoSettings;
  await context.route(/\/api\/v1\/spaces\/[^/]+\/code\/settings$/, (route) => {
    repoSettings = route.request().postDataJSON();
    return route.fulfill({ json: repoSettings });
  });

  await context.route(/\/api\/v1\/license$/, (route) =>
    route.fulfill({ json: { edition: "enterprise", state: "missing", features: [] } }),
  );

  await context.route(/\/api\/v1\/spaces\/[^/]+\/code\/resources(\?.*)?$/, (route) =>
    route.fulfill({
      json: [
        { kind: "model", code: "fin", name: "财务", directory: "fin", errors: 0, warnings: 0 },
      ],
    }),
  );
  await context.route(/\/api\/v1\/spaces\/[^/]+\/code\/resources\/model\/fin(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        kind: "model",
        code: "fin",
        name: "财务",
        files: {},
        issues: [],
        definition: { native: { cubes: [{ name: "orders", dimensions: [{ name: "region" }] }] } },
      },
    }),
  );
  await context.route(/\/api\/v1\/row-policies(\?.*)?$/, (route) =>
    route.fulfill({
      json: [
        {
          id: "rp-region",
          name: "按区域",
          dataset_id: "d",
          space_id: null,
          revision: 1,
          updated_by: "x",
          used_by: [],
          user_column: "u",
          user_match: "username",
          value_column: "v",
        },
      ],
    }),
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/code`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "部署", exact: true }).click();
  await page.getByText(/zhang\.san 申请部署 eeeeeeee/).waitFor();

  await page.getByRole("button", { name: "批准部署", exact: true }).click();
  await page.getByText("已批准，部署进入队列").waitFor();
  assert.equal(posts.at(-1).path, "/environments/production/deployments/dep-pending/approve");


  await page.locator("li button").filter({ hasText: "dddddddd" }).click();
  const rollback = page.getByRole("button", { name: "回滚到这个提交（dddddddd）", exact: true });
  await rollback.click();

  await page.getByText("已提交，等审批人批准后开始部署").waitFor();
  assert.deepEqual(posts.at(-1), {
    path: "/environments/production/deployments",
    body: { kind: "deploy", commit: OLD },
  });


  await page.locator("li button").filter({ hasText: "cccccccc" }).click();
  await page.getByRole("dialog").waitFor();
  assert.equal(await page.getByRole("button", { name: /^回滚到这个提交/ }).count(), 0);
  await page.keyboard.press("Escape");


  await page.getByRole("button", { name: "模型的数据权限", exact: true }).click();
  const scope = page.getByRole("dialog");
  await scope.getByText("财务").waitFor();
  await scope.getByRole("combobox", { name: "选择方式" }).click();
  await page.getByRole("option", { name: "按规则", exact: true }).click();
  await scope.getByRole("combobox", { name: "规则" }).click();
  await page.getByRole("option", { name: "按区域", exact: true }).click();
  await scope.getByLabel("被筛成员").fill("orders.region");
  await scope.getByRole("button", { name: "保存", exact: true }).click();
  await scope.waitFor({ state: "detached" });
  const saved = posts.at(-1);
  assert.equal(saved.path, "/environments/production/row-policies");
  assert.deepEqual(saved.body, {
    row_policies: { fin: { policy_id: "rp-region", member: "orders.region" } },
    expected_revision: 3,
  });

  await page.getByRole("button", { name: "环境设置", exact: true }).click();
  assert.equal(await page.getByRole("region", { name: "行权限" }).count(), 0);
  await page.getByRole("dialog").locator("#code-approvers").waitFor();

  await page.getByRole("dialog").locator("#code-separate-author").click();
  if (shots) await page.screenshot({ path: `${shots}/approval-deploy-approvers.png` });
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const full = posts.at(-1);
  assert.equal(full.path, "/environments/production");
  assert.deepEqual(full.body.row_policies, {});
  assert.deepEqual(full.body.approvers, ["visual-review", "li.si"]);
  assert.equal(full.body.separate_author, false);

  const envSaved = page.getByText("环境设置已保存");
  await envSaved.last().waitFor();
  await page.waitForFunction(
    (text) => ![...document.querySelectorAll("[data-title]")].some((el) => el.textContent === text),
    "环境设置已保存",
    { timeout: 20_000 },
  );

  await page.getByRole("button", { name: "仓库设置", exact: true }).click();
  const repo = page.getByRole("dialog");
  await repo.locator("#code-approvals").fill("2");
  for (const id of ["code-owners", "code-self"])
    assert.equal(await repo.locator(`#${id}`).isEnabled(), true);
  if (shots) await page.screenshot({ path: `${shots}/approval-repo-settings.png` });
  await repo.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByText("仓库设置已保存").waitFor();
  await repo.waitFor({ state: "detached" });
  assert.equal(repoSettings.required_approvals, 2);
  if (shots) await page.screenshot({ path: `${shots}/approval-repo-saved.png` });
  assert.deepEqual(errors, []);
  console.log(
    "code-deploy-approval-smoke: PASS（审批人批准、回滚到旧提交、当前版本不给回滚、按模型选模型的数据权限、没有激活码也能设审批、能保存）",
  );
} finally {
  await browser.close();
}
