










import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
const SPACE = "picker-team";
const ZHANG = "6f1c2a90-0000-4000-8000-000000000001";
const people = [
  {
    user_id: ZHANG,
    display_name: "张三",
    code: "san.zhang",
    email: "san.zhang@corp.example",
    sources: ["Microsoft"],
    enabled: true,
  },
  {
    user_id: "6f1c2a90-0000-4000-8000-000000000002",
    display_name: "小张",
    code: "xsan.zhang",
    email: "xsan.zhang@corp.example",
    sources: [],
    enabled: true,
  },
  {
    user_id: "u-li",
    display_name: "李四",
    code: "lisi",
    email: "lisi@corp.example",
    sources: ["企业微信"],
    enabled: true,
  },
];
const space = {
  id: SPACE,
  tenant_id: "default",
  name: "选人验收",
  owner_id: "owner",
  owner_name: "Owner",
  kind: "team",
  archived: false,
  revision: 1,
  permissions: ["space.manage", "members.manage", "groups.manage", "roles.manage"],
  member_count: 3,
  resource_count: 0,
};
const member = (p) => ({
  ...p,
  actions: [],
  role_ids: [],
  group_ids: [],
  legacy_actions: [],
  is_owner: false,
});

const browser = await chromium.launch();
const errors = [];
const calls = { search: [], saved: [] };
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "reduce",
  });
  await installVisualFixtures(context);
  await context.addInitScript((sid) => {
    localStorage.setItem("shuzi.locale.guest", "zh-CN");
    localStorage.setItem("shuzi.space", sid);
    localStorage.setItem("shuzi.color-mode", "light");
  }, SPACE);
  let roster = [member({ ...people[2] })];
  const groups = [
    {
      id: "g1",
      name: "评审组",
      description: "",
      role_ids: [],
      member_ids: [ZHANG],
      revision: 1,
    },
  ];
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1", "");
    const method = request.method();
    const json = (data) => route.fulfill({ json: data });
    if (path === "/auth/me")
      return json({
        actor_type: "user",
        actor_id: "owner",
        tenant_id: "default",
        role: "admin",
        display_name: "Owner",
      });
    if (path === "/users/me/preferences") return json({ locale: "zh-CN" });
    if (path === "/spaces") return json([space]);
    if (path === "/spaces/capabilities") return json({ can_create_team: false });
    if (path === `/spaces/${SPACE}/people`) {

      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      calls.search.push(q);
      return json(
        people.filter((p) =>
          [p.display_name, p.code, p.email].some((v) => v.toLowerCase().includes(q)),
        ),
      );
    }
    if (path === `/spaces/${SPACE}/members`) {
      const owner = member({ user_id: "owner", display_name: "Owner", code: "owner" });
      return json([{ ...owner, is_owner: true }, ...roster]);
    }
    if (path === `/spaces/${SPACE}/groups` && method === "GET") return json(groups);
    if (path === `/spaces/${SPACE}/roles`) return json([]);
    if (path === `/spaces/${SPACE}/permission-catalog`)
      return json({ capabilities: [], resource_actions: {} });
    const put = path.match(new RegExp(`^/spaces/${SPACE}/members/([^/]+)$`));
    if (put && method === "PUT") {
      const id = decodeURIComponent(put[1]);
      calls.saved.push(id);
      roster = [...roster, member(people.find((p) => p.user_id === id))];
      return json(roster.at(-1));
    }
    const group = path.match(new RegExp(`^/spaces/${SPACE}/groups/(g1)$`));
    if (group && method === "PUT") {
      calls.group = request.postDataJSON();
      return json({ ...groups[0], ...calls.group, revision: 2 });
    }
    return route.fallback();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message));


  await page.goto(`${base}/settings?scope=spaces&section=members&targetSpace=${SPACE}`);
  await page.locator('[data-space-member="u-li"]').waitFor();

  const row = await page.locator('[data-space-member="u-li"]').innerText();
  assert.ok(row.includes("李四") && row.includes("lisi@corp.example"), row);
  assert.ok(!row.includes("u-li"), `名册里不该出现编号：${row}`);
  await page.getByRole("button", { name: "添加成员", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").click();
  await page.locator("[data-user-picker-input]").fill("san.zh");
  const option = page.locator(`[data-user-option="${ZHANG}"]`);
  await option.waitFor();
  const text = await option.innerText();
  assert.ok(text.includes("张三") && text.includes("san.zhang@corp.example"), text);
  assert.ok(text.includes("Microsoft"), text);
  assert.ok(!text.includes(ZHANG), `选项里不该出现编号：${text}`);
  assert.equal(await option.locator("mark").first().innerText(), "san.zh");
  assert.ok(calls.search.includes("san.zh"), `应按关键字去服务端搜：${calls.search}`);
  if (shots) await page.screenshot({ path: `${shots}/user-picker-search.png` });
  await page.keyboard.press("Enter");
  await page.locator("[data-user-picker-input]").waitFor({ state: "detached" });
  assert.ok((await page.locator("#space-person").innerText()).includes("san.zhang@corp.example"));
  if (shots) await page.screenshot({ path: `${shots}/user-picker-selected.png` });
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(calls.saved, [ZHANG]);


  await page.goto(`${base}/settings?scope=spaces&section=groups&targetSpace=${SPACE}`);
  await page.getByText("评审组", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: "编辑", exact: true }).first().click();
  const editor = page.getByRole("dialog", { name: "编辑用户组" });
  await editor.locator('[data-user-picker="multiple"] > button').click();
  await page.locator("[data-user-picker-input]").fill("lisi");
  const status = (id) =>
    page
      .locator(`[data-user-option="${id}"] [data-member-status]`)
      .getAttribute("data-member-status");
  assert.equal(await page.locator('[data-user-option="u-li"] [data-member-status]').count(), 0);
  await page.locator('[data-user-option="u-li"]').click();
  assert.equal(await status("u-li"), "joining");
  await page.locator("[data-user-picker-input]").fill("");
  assert.equal(await status(ZHANG), "member");
  assert.ok((await page.locator(`[data-user-option="${ZHANG}"]`).innerText()).includes("已在组内"));
  await page.locator(`[data-user-option="${ZHANG}"]`).click();
  assert.equal(await status(ZHANG), "leaving");
  if (shots) await page.screenshot({ path: `${shots}/user-picker-group-status.png` });
  await page.keyboard.press("Escape");
  await page.locator("[data-user-picker-input]").waitFor({ state: "detached" });
  const chip = editor.locator('[data-user-chip="u-li"]');
  assert.ok((await chip.innerText()).includes("李四"));
  if (shots) await page.screenshot({ path: `${shots}/user-picker-group.png` });
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  assert.deepEqual(calls.group?.member_ids, ["u-li"]);

  assert.deepEqual(errors, []);
  console.log("user-picker-smoke: ok");
} finally {
  await browser.close();
}
