
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
const perms = ["members.manage", "groups.manage", "rowpolicy.manage", "reports.view"];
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
const member = (user_id, display_name, is_owner = false) => ({
  user_id,
  display_name,
  is_owner,
  role_ids: [],
  group_ids: [],
  actions: is_owner ? perms : [],
  legacy_actions: [],
});
const members = [member("owner", "Owner", true), member("alice", "Alice Analyst")];
const catalog = [
  {
    model: "lease",
    name: "租赁",
    view_access_enabled: true,
    views: [
      { view: "v_lease", title: "租约", fields: ["v_lease.area", "v_lease.id", "v_lease.rent"] },
    ],
  },
];
const group = {
  id: "dag_mgr",
  space_id: "team",
  name: "经理组",
  description: "",
  members: [{ kind: "user", id: "alice" }],
  views: [{ model: "lease", view: "v_lease", field_mode: "all", fields: [], masked: [] }],
  revision: 1,
  updated_by: "owner",
};
let override = null;
const effective = () => ({
  space_id: "team",
  user_id: "alice",
  model: "lease",
  has_override: !!override,
  synthetic_group: override ? "dag_u_0000000000000000" : null,
  view_access_enabled: true,
  views: [
    override
      ? {
          view: "v_lease",
          title: "租约",
          source: "override",
          accessible: true,
          readable_fields: ["v_lease.area", "v_lease.id"],
          masked_fields: [],
          hidden_fields: ["v_lease.rent"],
          groups: ["dag_mgr"],
          override_id: override.id,
        }
      : {
          view: "v_lease",
          title: "租约",
          source: "groups",
          accessible: true,
          readable_fields: ["v_lease.area", "v_lease.id", "v_lease.rent"],
          masked_fields: [],
          hidden_fields: [],
          groups: ["dag_mgr"],
          override_id: null,
        },
  ],
});

const browser = await chromium.launch({ args: ["--no-sandbox"] });
const errors = [];
const calls = [];
const context = await browser.newContext({
  viewport: { width: 1440, height: 1100 },
  locale: "zh-CN",
  reducedMotion: "reduce",
});
await installVisualFixtures(context);
await context.addInitScript(() => {
  localStorage.setItem("shuzi.space", "team");
  localStorage.setItem("shuzi.locale.guest", "zh-CN");
  localStorage.setItem("shuzi.color-mode", "light");
});
await context.route("**/api/v1/**", async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname.replace("/api/v1", "");
  const body = request.postData() ? request.postDataJSON() : undefined;
  calls.push({ path, method: request.method(), body, search: url.search });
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
  else if (path === "/spaces/team/members") data = members;
  else if (path === "/spaces/team/roles" || path === "/spaces/team/groups") data = [];
  else if (path === "/spaces/team/permission-catalog")
    data = { capabilities: [], resource_actions: {} };
  else if (path === "/data-access-groups") data = [group];
  else if (path === "/data-access-groups/catalog") data = catalog;
  else if (path === "/data-access-groups/overrides/person" && request.method() === "PUT") {
    const item = body.items[0];
    override = {
      id: "dao_1",
      space_id: "team",
      user_id: body.user_id,
      model: item.model,
      view: item.view,
      field_mode: item.field_mode,
      fields: item.fields,
      masked: item.masked,
      denied: item.action === "deny",
      revision: 1,
      updated_by: "owner",
    };
    data = { deployment_id: "dep_1", overrides: [override] };
  } else if (path === "/data-access-groups/overrides") {
    data = override ? [override] : [];
  } else if (path === "/data-access-groups/effective") data = effective();
  else if (path === "/row-policies/person")
    data = [{ policy_id: "rp_park", name: "园区权限", status: "values", values: ["BJ01", "SH03"] }];
  else if (path === "/row-policies") data = [];
  else return route.fallback();
  return route.fulfill({ json: data });
});
const page = await context.newPage();
page.setDefaultTimeout(60_000);
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.goto(
    `${base}/settings?scope=spaces&section=row-policy&targetSpace=team&tab=people&user=alice`,
    { waitUntil: "domcontentloaded", timeout: 120_000 },
  );
  const tab = page.locator("[data-person-access]");
  await tab.waitFor();

  await tab.locator('[data-person-row="rp_park"]').getByText("BJ01、SH03").waitFor();

  const model = tab.locator('[data-person-model="lease"]');
  await model.getByRole("button", { name: /租赁/ }).click();
  await model
    .locator('[data-view-source="groups"]')
    .getByText(/经理组/)
    .waitFor();
  assert.match(
    calls.find((c) => c.path === "/data-access-groups/effective").search,
    /user_id=alice.*model=lease|model=lease.*user_id=alice/,
  );
  if (shots) await page.screenshot({ path: `${shots}/10-person-before.png`, fullPage: true });


  await tab.locator("[data-person-adjust-open]").click();
  const sheet = page.locator("[data-person-adjust]");
  await sheet.getByRole("button", { name: /租赁/ }).click();
  await sheet.locator('[data-adjust-choice="v_lease"]').waitFor();
  await sheet.getByRole("button", { name: "租约" }).click();
  await sheet.locator('[data-access-field="v_lease.rent"]').getByRole("checkbox").click();
  await sheet
    .locator('[data-adjust-diff="v_lease"]')
    .getByText(/少 1 个/)
    .waitFor();
  await sheet.locator('[data-adjust-choice="v_lease"]').getByText("单独设置可用字段").waitFor();
  await sheet.locator("[data-adjust-save]").click();
  await sheet.waitFor({ state: "detached" });
  await model.locator('[data-view-source="override"]').waitFor();
  if (shots) await page.screenshot({ path: `${shots}/10-person-after.png`, fullPage: true });
  const saved = calls.filter((c) => c.path === "/data-access-groups/overrides/person");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].method, "PUT");
  assert.equal(saved[0].body.user_id, "alice");
  assert.deepEqual(saved[0].body.items, [
    {
      model: "lease",
      view: "v_lease",
      action: "set",
      field_mode: "include",
      fields: ["v_lease.area", "v_lease.id"],
      masked: [],
      expected_revision: 0,
    },
  ]);
  assert.deepEqual(errors, []);
  console.log("data-access-override smoke ok");
} finally {
  await browser.close();
}
