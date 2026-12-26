






import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
const perms = ["members.manage", "groups.manage", "reports.view"];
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
const member = (user_id, display_name, is_owner) => ({
  user_id,
  display_name,
  is_owner,
  role_ids: [],
  group_ids: [],
  actions: is_owner ? perms : [],
  legacy_actions: [],
});
const finance = { id: "sg-fin", name: "财务部", provider_label: "公司 SSO", member_count: 12 };
let group = {
  id: "finance",
  name: "财务用户组",
  description: "",
  role_ids: [],
  member_ids: ["alice"],
  synced_member_ids: ["alice"],
  directory_group: finance,
  revision: 1,
};
const users = [
  {
    id: "alice",
    tenant_id: "default",
    code: "alice",
    email: "alice@example.com",
    display_name: "Alice Analyst",
    role: "viewer",
    enabled: true,
    identities: [],
    directory_groups: ["财务部"],
  },
];
const writes = [];
const directoryCalls = [];
const errors = [];

const browser = await chromium.launch({ args: ["--no-sandbox"] });
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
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
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    if (path.includes("/directory")) directoryCalls.push(`${request.method()} ${path}`);
    if (request.method() === "PUT" && path === "/spaces/team/groups/finance") {
      const body = request.postDataJSON();
      writes.push({ path, method: "PUT", body });

      group = {
        ...group,
        revision: 2,
        member_ids: [],
        synced_member_ids: [],
        directory_group: null,
      };
      return route.fulfill({ json: group });
    }
    if (request.method() !== "GET" && path !== "/users/lookup")
      writes.push({ path, method: request.method(), body: request.postDataJSON() });
    const data = {
      "/license": { edition: "community", state: "community", features: [] },
      "/users": users,
      "/users/me/preferences": { locale: "zh-CN" },

      "/users/directory/sources": [{ id: "entra", name: "公司 SSO" }],
      "/users/directory/provision-policy": { space_provision: true },
      "/spaces": [space],
      "/spaces/capabilities": { can_create_team: false },
      "/spaces/team/members": [
        member("owner", "Owner", true),
        member("alice", "Alice Analyst", false),
      ],
      "/spaces/team/people": [],
      "/spaces/team/roles": [],
      "/spaces/team/groups": [group],
      "/spaces/team/groups/finance": group,
      "/spaces/team/permission-catalog": { capabilities: [], resource_actions: {} },
      "/spaces/team/directory-groups": [finance],
      "/spaces/team/directory/sources": [{ id: "entra", name: "公司 SSO", kind: "entra" }],
    }[path];
    return data === undefined ? route.fallback() : route.fulfill({ json: data });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (e) => errors.push(e.message));
  const open = (url) =>
    page.goto(`${base}${url}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  const shot = (name) =>
    shots && page.screenshot({ path: `${shots}/community-${name}.png`, fullPage: true });
  const none = async (locator, what) => assert.equal(await locator.count(), 0, what);


  await open("/settings/users");
  await page.getByRole("button", { name: "新建用户" }).waitFor();
  await page.getByText("Alice Analyst").first().waitFor();
  await page.waitForTimeout(1000);
  for (const name of ["从目录导入", "按目录核对离职"])
    await none(page.getByRole("button", { name }), name);
  await none(page.locator("[data-space-provision-switch]"), "从目录开通账号的开关");
  await shot("users");


  await open("/settings?scope=spaces&section=members&targetSpace=team");
  await page.getByRole("button", { name: "添加成员" }).first().click();
  const adding = page.getByRole("dialog");
  await adding.locator("#space-people").waitFor();
  await adding.locator("#space-paste").waitFor();
  await page.waitForTimeout(1000);
  await none(adding.locator("[data-sso-group-picker]"), "按 SSO 组添加");
  await none(adding.getByText("SSO"), "加成员里提到 SSO");
  await shot("add-member");


  await open("/settings?scope=spaces&section=groups&targetSpace=team");
  const row = page.locator('[data-space-group="finance"]');
  await row.locator("[data-group-sso]").getByText("财务部").waitFor();
  await none(row.getByRole("button", { name: "立即同步" }), "立即同步");
  await shot("groups");
  await page.getByRole("button", { name: "创建用户组" }).click();
  await page.getByRole("dialog").locator("#group-name").waitFor();
  await none(page.getByRole("dialog").getByText("关联 SSO 组"), "新建用户组时的关联");
  await shot("group-create");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });


  await row.getByRole("button", { name: "编辑" }).click();
  const linked = page.locator("[data-group-sso-readonly]");
  await linked.getByText("财务部").waitFor();
  await none(page.locator("[data-sso-group-picker]"), "换一个 SSO 组");
  assert.equal(await linked.getByRole("button").count(), 1);
  await shot("group-linked");
  await linked.getByRole("button", { name: "取消关联 SSO 组" }).click();
  await linked.waitFor({ state: "detached" });
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await row.locator("[data-group-sso]").waitFor({ state: "detached" });
  await shot("group-unlinked");

  assert.equal(writes.length, 1);
  assert.equal(writes[0].body.directory_group_id, null);
  assert.deepEqual(directoryCalls, []);
  assert.deepEqual(errors, []);
  console.log("community-edition-smoke: PASS（三处没有目录入口、已关联的用户组只能看和取消）");
} finally {
  await browser.close();
}
