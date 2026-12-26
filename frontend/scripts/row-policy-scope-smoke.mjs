





import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
const perms = ["members.manage", "rowpolicy.manage", "reports.view"];
const space = {
  id: "team",
  tenant_id: "default",
  name: "权限演示空间",
  owner_id: "owner",
  kind: "team",
  archived: false,
  revision: 1,
  permissions: perms,
  member_count: 2,
  resource_count: 0,
};
const policy = {
  id: "rp_park",
  space_id: "team",
  name: "园区权限",
  dataset_id: "ta_old",
  user_column: "person",
  user_match: "code",
  value_column: "park",
  unrestricted_members: [],
  revision: 1,
  updated_by: "owner",
  used_by: ["lease"],
  used_by_detail: [{ id: "lease", name: "租赁", member: "lease.park", live: true }],
  dataset_name: "老权限表",
  owner_dataset_id: null,
  data_version: null,
};
const datasets = [
  { id: "ta_old", name: "老权限表", space_id: "team" },
  { id: "ta_new", name: "新权限表", space_id: "team" },
  { id: "ta_empty", name: "空权限表", space_id: "team" },
  { id: "ta_broken", name: "算不出来的表", space_id: "team" },
];
const scope = (patch) => ({
  user_match: "code",
  before_people: 3,
  after_people: 3,
  lost: 1,
  gained: 2,
  lost_names: [],
  gained_names: [],
  problem: null,
  scope: {
    people: [
      {
        id: "u_alice",
        name: "Alice Analyst",
        gained: ["SH03"],
        lost: ["BJ01"],
        gained_more: 0,
        lost_more: 0,
      },
      { id: "u_bob", name: "Bob Builder", gained: ["*"], lost: [], gained_more: 0, lost_more: 0 },
    ],
    changed: 4,
    more: 0,
    hidden: 2,
    models: ["租赁"],
    checked: 2000,
    truncated: true,
    before_problem: null,
    after_problem: null,
    ...patch,
  },
});
const calls = [];
const errors = [];
let slow = null;

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 1100 },
  locale: "zh-CN",
  reducedMotion: "reduce",
});

const code = createCodeFixture({
  spaceId: "team",
  datasets: {
    sales_prep: {
      id: "sales_prep",
      name: "销售数据准备",
      space_id: "team",
      tables: [
        {
          id: "orders",
          name: "订单",
          source: { kind: "date_table", start: "2026-01-01", end: "2026-01-31", grain: "day" },
          columns: [{ column: "date_key", type: "date", nullable: false }],
          grain: [],
          storage_mode: "materialized",
        },
      ],
    },
  },
});
await installVisualFixtures(context, { code });
await context.addInitScript(() => {
  localStorage.setItem("shuzi.space", "team");
  localStorage.setItem("shuzi.locale.guest", "zh-CN");
  localStorage.setItem("shuzi.color-mode", "light");
});
await context.route("**/api/v1/**", async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname.replace("/api/v1", "");
  calls.push({ path, method: request.method(), search: url.search, body: request.postData() });
  let data;
  if (path === "/auth/me")
    data = {
      actor_type: "user",
      actor_id: "owner",
      tenant_id: "default",
      role: "viewer",
      display_name: "Owner",
    };
  else if (path === "/users/me/preferences") data = { locale: "zh-CN" };
  else if (path === "/spaces") data = [space];
  else if (path === "/spaces/capabilities") data = { can_create_team: false };
  else if (path === "/spaces/team/members") data = [];
  else if (path === "/spaces/team/roles" || path === "/spaces/team/groups") data = [];
  else if (path === "/row-policies") data = [policy];
  else if (path === "/row-policies/identity-keys") data = [];
  else if (path === "/table-data/datasets") data = datasets;
  else if (path === "/row-policies/suggest-columns")
    data = { columns: ["person", "park", "region"], user: [] };
  else if (path === "/row-policies/rp_park/report")

    data = {
      version_id: "v2",
      rows: 3,
      effective_rows: 3,
      people: 3,
      unmatched: [],
      unmatched_total: 0,
      matched: [],
      unmatched_people: [],
      unmatched_people_total: 0,
      not_members: [],
      not_members_total: 0,
      problem: null,
    };
  else if (path === "/row-policies/rp_park" && request.method() === "PUT") {

    Object.assign(policy, { dataset_id: request.postDataJSON().dataset_id, revision: 2 });
    data = policy;
  } else if (path === "/row-policies/rp_park/scope-change") {
    const dataset = request.postDataJSON()?.dataset_id;
    if (dataset === "ta_new" && slow) await slow;
    if (dataset === policy.dataset_id)

      return route.fulfill({
        status: 400,
        json: { error: { code: "INVALID_REQUEST", message: "要比较的权限表或列至少换一项" } },
      });
    if (dataset === "ta_broken")
      return route.fulfill({
        status: 400,
        json: { error: { code: "INVALID_REQUEST", message: "权限表必须是规则所在空间里的数据集" } },
      });
    data =
      dataset === "ta_empty"
        ? scope({
            people: [
              {
                id: "u_alice",
                name: "Alice Analyst",
                gained: [],
                lost: ["BJ01"],
                gained_more: 0,
                lost_more: 0,
              },
            ],
            changed: 3,
            hidden: 2,
            truncated: false,
            checked: 3,
            after_problem: "新的权限表是空的",
          })
        : scope({});
  } else if (path === "/inbox")
    data = {
      items: [
        {
          kind: "row_policy_stale",
          id: "rp_park",
          space_id: "team",
          space_name: "权限演示空间",
          title: "园区权限",
          detail: "老权限表",
          stale: "failed",
          count: 1,
          resources: [],
          actor: "",
          actor_name: "",
          at: "2026-12-17T02:00:00Z",
        },
      ],
      notices: [],
    };
  else return route.fallback();
  return route.fulfill({ json: data });
});
const page = await context.newPage();
page.setDefaultTimeout(60_000);
page.on("pageerror", (e) => errors.push(e.message));
const pick = async (trigger, text) => {
  await trigger.click();
  await page.getByRole("option", { name: text, exact: true }).click();
};
try {
  await page.goto(`${base}/settings?scope=spaces&section=row-policy&targetSpace=team&tab=rules`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  const card = page.locator('[data-row-policy="园区权限"]');

  await card
    .locator("[data-row-policy-stale-scope]")
    .getByText(/铃铛空着不等于/)
    .waitFor();
  if (shots) await card.screenshot({ path: `${shots}/rp-card-stale-scope.png` });
  await card.getByRole("button", { name: "编辑", exact: true }).click();
  const editor = page.locator("[data-row-policy-editor]");
  await editor.waitFor();
  const save = editor.getByRole("button", { name: "保存", exact: true });


  let release;
  slow = new Promise((resolve) => (release = resolve));
  await pick(editor.getByRole("combobox").first(), "新权限表");
  const notice = editor.locator("[data-row-policy-scope-change]");
  await editor.getByText("正在比较换表前后每个人能看的数据…").waitFor();
  assert.equal(await save.isDisabled(), true, "差异出来前不能保存");
  release();
  await notice.waitFor();
  await notice.getByText("能看的数据有变化的人：4（比较的人数：2000）").waitFor();
  await notice.getByText(/少看到：BJ01/).waitFor();
  await notice.getByText(/多看到：全部/).waitFor();
  await notice.getByText("不是本空间成员的人（不显示名字）：2").waitFor();
  await notice.getByText(/只比较了前面这些人/).waitFor();
  await notice.getByText(/同一模型上的其他规则一起算：租赁/).waitFor();
  assert.equal(await save.isDisabled(), false);
  const asked = calls.find(
    (c) => c.path === "/row-policies/rp_park/scope-change" && c.body?.includes("ta_new"),
  );

  assert.equal(asked.method, "POST");
  assert.equal(asked.search, "");
  const sent = JSON.parse(asked.body);
  assert.equal(sent.user_column, "person");
  assert.equal(sent.value_column, "park");

  assert.deepEqual(sent.unrestricted_members, []);
  if (shots) await editor.screenshot({ path: `${shots}/rp-scope-change.png` });


  await pick(editor.getByRole("combobox").first(), "空权限表");
  await notice
    .getByText(/新的权限表有问题，保存后用这条规则的人都看不到数据：新的权限表是空的/)
    .waitFor();
  assert.equal(await notice.getByText(/没有人能看的数据有变化/).count(), 0);
  if (shots) await editor.screenshot({ path: `${shots}/rp-scope-empty.png` });


  await pick(editor.getByRole("combobox").first(), "算不出来的表");
  await editor
    .locator("[data-row-policy-scope-failed]")
    .getByText(/没能比较/)
    .waitFor();
  assert.equal(await notice.count(), 0);
  if (shots) await editor.screenshot({ path: `${shots}/rp-scope-compare-failed.png` });


  await pick(editor.getByRole("combobox").first(), "新权限表");
  await notice.waitFor();
  await page.evaluate(() => {
    window.__scopeFailedSeen = false;
    new MutationObserver(() => {
      if (document.querySelector("[data-row-policy-scope-failed]")) window.__scopeFailedSeen = true;
    }).observe(document.body, { subtree: true, childList: true });
  });
  await save.click();
  await editor.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.__scopeFailedSeen), false, "保存后闪了“没能比较”");


  await page.goto(`${base}/admin/collections/edit?id=sales_prep`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  const bell = page.getByTestId("inbox-button").filter({ visible: true });
  await bell.click();
  const panel = page.getByTestId("inbox-panel");
  const item = panel.locator('[data-kind="row_policy_stale"]');
  await item.getByText("权限表停更").waitFor();
  await item.getByText("园区权限").waitFor();
  await item.getByText("老权限表 · 最近一次刷新失败，权限的增减没有生效").waitFor();
  if (shots) await page.screenshot({ path: `${shots}/rp-stale-inbox.png` });
  await item.click();
  await page.waitForURL(/section=row-policy/);
  assert.match(page.url(), /targetSpace=team/);
  assert.equal(
    calls.filter(
      (c) =>
        c.method !== "GET" &&
        c.path.startsWith("/row-policies/rp_park") &&
        c.path !== "/row-policies/rp_park/scope-change",
    ).length,
    1,
    "看差异不改规则，只有点保存那一次 PUT",
  );
  assert.deepEqual(errors, []);
  console.log("row-policy-scope smoke ok");
} catch (error) {
  if (shots) await page.screenshot({ path: `${shots}/rp-scope-failed.png`, fullPage: true });
  console.log("PAGE ERRORS:", errors);
  throw error;
} finally {
  await browser.close();
}
