
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const locales = ["zh-CN", "en", "ja", "ko", "de", "fr", "es", "pt-BR"];
const dictionaries = Object.fromEntries(
  await Promise.all(
    locales.map(async (locale) => [
      locale,
      JSON.parse(
        await readFile(new URL(`../i18n/locales/${locale}/common.json`, import.meta.url), "utf8"),
      ),
    ]),
  ),
);
const browser = await chromium.launch();
const errors = [];
const screenshots = [];
const actions = [
  "view",
  "use",
  "preview",
  "edit",
  "delete",
  "publish",
  "share",
  "copy",
  "export",
  "manage",
  "run",
  "schedule",
];
const folderActions = ["view", "edit", "delete", "manage"];
const space = {
  id: "folder-space",
  name: "财务团队",
  owner_id: "visual-review",
  kind: "team",
  tenant_id: "default",
  archived: false,
  permissions: [
    "space.manage",
    "members.manage",
    "access.manage",
    "folders.manage",
    "domains.manage",
  ],
  member_count: 2,
  resource_count: 6,
};
const resource = (id, name, kind, parent_id = null) => ({
  id,
  name,
  kind,
  parent_id,
  parent_kind: parent_id ? "folder" : null,
  space_id: space.id,
  inherit: id !== "finance",
  shared: false,
  permissions: folderActions,
  platform_required_actions: [],
});
const resources = [
  resource("finance", "财务目录", "folder"),
  resource("budget", "预算目录", "folder", "finance"),
  resource("annual", "年度预算", "report", "budget"),
  resource("child", "季度预算", "folder", "budget"),
  resource("orphan", "独立可见目录", "folder", "hidden-folder"),
  resource("orphan-report", "单独授权报表", "report", "hidden-folder"),
];
const members = [
  {
    user_id: "visual-review",
    display_name: "空间所有者",
    is_owner: true,
    actions: space.permissions,
    role_ids: [],
    group_ids: [],
    legacy_actions: [],
  },
  {
    user_id: "reader",
    display_name: "预算分析师",
    actions: ["reports.edit"],
    role_ids: [],
    group_ids: [],
    legacy_actions: [],
  },
];
const inherited = [
  {
    subject_type: "user",
    subject_id: "reader",
    subject_name: "预算分析师",
    actions: ["view", "use", "preview"],
    effect: "allow",
    apply_to: "self_and_descendants",
    source_id: "finance",
    source_name: "财务目录",
  },
];

async function setup({ locale = "zh-CN", mobile = false, manager = true, conflict = false } = {}) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    locale,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  await installVisualFixtures(context);
  await context.addInitScript(
    ({ locale }) => {
      localStorage.setItem("shuzi.locale.guest", locale);
      localStorage.setItem("shuzi.space", "folder-space");
      localStorage.setItem("shuzi.design-theme", "minimal");
      localStorage.setItem("shuzi.color-mode", "light");
    },
    { locale },
  );
  const calls = [];
  const saved = new Map();
  const revisions = new Map();
  let conflictPending = conflict;
  const initial = (id) =>
    id === "budget"
      ? [
          {
            subject_type: "user",
            subject_id: "reader",
            actions: ["view", "edit"],
            effect: "allow",
            apply_to: "self",
          },
          {
            subject_type: "user",
            subject_id: "reader",
            actions: ["delete"],
            effect: "deny",
            apply_to: "descendants",
          },
        ]
      : [];
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1", "");
    const method = request.method();
    const body = request.postData() ? request.postDataJSON() : undefined;
    calls.push({ path, method, body });
    let data;
    if (path === "/auth/me")
      data = {
        actor_id: "visual-review",
        actor_type: "user",
        display_name: "空间所有者",
        role: "admin",
        tenant_id: "default",
      };
    else if (path === "/users/me/preferences") data = { locale };
    else if (path === "/spaces") data = [space];
    else if (path === "/spaces/capabilities") data = { can_create_team: true };
    else if (path.endsWith("/resources"))
      data = { items: resources, counts: { folder: 4, report: 2 } };
    else if (path.endsWith("/permission-catalog"))
      data = {
        capabilities: [],
        resource_actions: {
          folder: folderActions,
          report: ["view", "use", "edit", "delete", "publish", "share", "copy", "export", "manage"],
          table: ["view", "use", "preview", "edit", "delete", "export", "manage"],
          collection: actions.filter((action) => !["share", "copy"].includes(action)),
          model: actions.filter((action) => !["run", "schedule", "share"].includes(action)),
        },
      };
    else if (/\/resources\/(folder|report)\/[^/]+\/people$/.test(path)) {
      const id = path.split("/").at(-2);
      const item = resources.find((row) => row.id === id);
      const personActions = item.kind === "folder" ? folderActions : actions;
      data = {
        kind: item.kind,
        resource_id: id,
        space_id: space.id,
        revision: revisions.get(id) ?? 1,
        items: members.map((member) => ({
          user_id: member.user_id,
          display_name: member.display_name,
          is_owner: member.is_owner ?? false,
          allowed_actions: member.is_owner ? personActions : ["view", "edit"],
          explanation: personActions.map((action) => ({
            action,
            allowed: member.is_owner || ["view", "edit"].includes(action),
            operation_allowed: true,
            resource_allowed: member.is_owner || ["view", "edit"].includes(action),
            platform_allowed: true,
            data_allowed: true,
            sources: [],
          })),
        })),
        total: members.length,
      };
    } else if (path.endsWith("/members") || path.endsWith("/people")) data = members;
    else if (path.endsWith("/groups")) data = [];
    else if (path.endsWith("/domains")) data = [];
    else if (/\/resources\/(folder|report)\/[^/]+\/access$/.test(path)) {
      const id = path.split("/").at(-2);
      const item = resources.find((row) => row.id === id);
      let revision = revisions.get(id) ?? 1;
      if (method === "PUT") {
        if (conflictPending) {
          conflictPending = false;
          revisions.set(id, revision + 1);
          return route.fulfill({
            status: 409,
            json: {
              error: {
                code: "REVISION_CONFLICT",
                message: "Access changed",
                request_id: "folder-conflict",
              },
            },
          });
        }
        assert.equal(body.expected_revision, revision);
        saved.set(id, body);
        revisions.set(id, ++revision);
      }
      const inspecting = url.searchParams.get("user_id") === "reader";
      const allowed =
        inspecting || !manager
          ? id === "budget"
            ? ["view", "edit"]
            : ["view", "use", "preview"]
          : folderActions;
      data = {
        kind: item.kind,
        resource_id: id,
        space_id: space.id,
        inherit: saved.get(id)?.inherit ?? item.inherit,
        revision,
        grants: manager ? (saved.get(id)?.grants ?? initial(id)) : [],
        grant_subjects: manager
          ? members.map((member) => ({
              subject_type: "user",
              subject_id: member.user_id,
              name: member.display_name,
            }))
          : [],
        inherited_grants: manager && id !== "finance" ? inherited : [],
        grantable_actions: manager ? actions : [],
        grantable_actions_by_scope: manager
          ? { self: folderActions, self_and_descendants: actions, descendants: actions }
          : {},
        allowed_actions: allowed,
        platform_required_actions: [],
        explanation: folderActions.map((action) => ({
          action,
          allowed: allowed.includes(action),
          operation_allowed: true,
          resource_allowed: allowed.includes(action),
          platform_allowed: true,
          data_allowed: true,
          reason_key: action === "delete" && inspecting ? "explicit_deny" : null,
          sources: [
            {
              kind: "inherited",
              id: "finance",
              name: "财务目录",
              actions: [action],
              effect: action === "delete" && inspecting ? "deny" : "allow",
            },
          ],
        })),
      };
    } else {
      if (!["GET", "HEAD", "OPTIONS"].includes(method)) return route.abort();
      return route.fallback();
    }
    await route.fulfill({ json: data });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (error) => errors.push(error.message));
  const dictionary = dictionaries[locale];
  const f = (key) => dictionary[`settings.folderPermissions.${key}`];
  const s = (key) => dictionary[`settings.${key}`];
  const content = page.locator('[data-slot="settings-content"]');
  await page.goto(`${base}/settings?scope=spaces&section=folders-domains&targetSpace=${space.id}`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await content.getByText(f("title"), { exact: true }).first().waitFor();
  async function selectFolder(id) {
    const target = content.locator(`[data-folder-id="${id}"]`);
    const search = content.getByRole("textbox", { name: f("search"), exact: true });
    const reveal = !(await target.count());
    if (reveal) await search.fill(resources.find((row) => row.id === id).name);
    await target.click();
    if (reveal) await search.clear();
  }
  async function open(id = "budget") {
    await selectFolder(id);
    await content.getByRole("button", { name: f("openAccess"), exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("heading", { name: resources.find((row) => row.id === id).name, exact: true })
      .waitFor();
    if (manager)
      await dialog
        .getByRole("tab", { name: dictionary["resourcePeople.advancedTab"], exact: true })
        .click();
    return dialog;
  }
  async function choose(dialog, label, option) {
    await dialog.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  }
  async function capture(name) {
    const path = `/tmp/folder-permissions-${name}.png`;
    await page.screenshot({ path, animations: "disabled" });
    screenshots.push(path);
  }
  return {
    context,
    page,
    content,
    f,
    s,
    dictionary,
    open,
    selectFolder,
    choose,
    capture,
    calls,
    saved,
  };
}

try {
  const desktop = await setup();
  const { page, content, f, s, open, choose, calls } = desktop;
  await content
    .locator('[data-folder-child="orphan-report"]')
    .getByText("单独授权报表", { exact: true })
    .waitFor();
  await content.getByRole("textbox", { name: f("search"), exact: true }).fill("预算目录");
  await content.locator('[data-folder-id="finance"]').waitFor();
  await content.locator('[data-folder-id="budget"]').waitFor();
  await desktop.selectFolder("budget");
  await content.getByRole("textbox", { name: f("search"), exact: true }).clear();
  await content.locator("[data-folder-path]").getByText("财务目录", { exact: false }).waitFor();
  await content.getByText("年度预算", { exact: true }).waitFor();
  await desktop.capture("tree-desktop");
  let dialog = await open();
  await dialog.getByText(f("directRules"), { exact: true }).waitFor();
  await dialog.getByText(f("inheritedRules"), { exact: true }).waitFor();
  const inheritedRow = dialog.locator('[data-access-rule="inherited"]');
  assert.equal(
    await inheritedRow.locator("button:not([data-user-ref])").count(),
    0,
    "继承条目不能在子项直接编辑",
  );
  assert.ok((await inheritedRow.innerText()).includes("财务目录"));
  assert.ok(!(await dialog.innerText()).includes("{{name}}"));
  await choose(dialog, s("inspectMember"), "预算分析师");
  await dialog.getByText(f("explicitDeny"), { exact: false }).first().waitFor();
  await dialog.getByText(f("canEdit"), { exact: true }).first().waitFor();
  assert.equal(
    await dialog.getByText(f("canDelete"), { exact: true }).count(),
    0,
    "实际删除权限必须使用后端结果",
  );
  await desktop.capture("rules-desktop");
  await choose(dialog, s("selectSubject"), "预算分析师");
  await choose(dialog, f("scopeLabel"), f("scope.self_and_descendants"));
  await choose(dialog, f("presetLabel"), f("preset.readonly"));
  await dialog.getByRole("button", { name: s("applyGrant"), exact: true }).click();
  await dialog.getByRole("checkbox", { name: new RegExp(f("inheritParent")) }).uncheck();
  const saveResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().endsWith("/budget/access"),
  );
  await dialog.getByRole("button", { name: s("saveAccess"), exact: true }).click();
  assert.equal((await saveResponse).status(), 200);
  await page.waitForFunction(
    (label) =>
      [...document.querySelectorAll('[role="dialog"] button')].some(
        (button) => button.textContent === label && !button.disabled,
      ),
    s("saveAccess"),
  );
  const write = calls.filter((call) => call.method === "PUT").at(-1);
  assert.equal(write.body.inherit, false);
  assert.equal(write.body.grants.length, 3, "同主体的不同scope/effect互不覆盖");
  assert.ok(
    write.body.grants.some(
      (grant) =>
        grant.effect === "deny" &&
        grant.apply_to === "descendants" &&
        JSON.stringify(grant.actions) === '["delete"]',
    ),
  );
  assert.ok(
    write.body.grants.some(
      (grant) =>
        grant.effect === "allow" &&
        grant.apply_to === "self_and_descendants" &&
        grant.actions.includes("use") &&
        !grant.actions.includes("edit"),
    ),
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.textContent?.includes("管理权限"));
  dialog = await open("finance");
  await choose(dialog, s("selectSubject"), "预算分析师");
  await choose(dialog, f("effectLabel"), f("effect.deny"));
  await choose(dialog, f("scopeLabel"), f("scope.descendants"));
  await dialog.getByRole("checkbox", { name: s("action.edit"), exact: true }).check();
  await dialog.getByRole("button", { name: s("applyGrant"), exact: true }).click();
  const denyResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.url().endsWith("/finance/access"),
  );
  await dialog.getByRole("button", { name: s("saveAccess"), exact: true }).click();
  assert.equal((await denyResponse).status(), 200);
  const denyWrite = calls.filter((call) => call.method === "PUT").at(-1);
  assert.deepEqual(
    denyWrite.body.grants,
    [
      {
        subject_type: "user",
        subject_id: "reader",
        effect: "deny",
        apply_to: "descendants",
        actions: ["edit"],
      },
    ],
    "拒绝编辑不应顺带拒绝查看",
  );
  assert.equal(
    calls.filter((call) => /\/(members|groups)$/.test(call.path)).length,
    0,
    "资源管理只使用最小主体列表",
  );
  await desktop.context.close();

  const conflicted = await setup({ conflict: true });
  dialog = await conflicted.open();
  const inherit = dialog.getByRole("checkbox", { name: new RegExp(conflicted.f("inheritParent")) });
  await inherit.uncheck();
  await dialog.getByRole("button", { name: conflicted.s("saveAccess"), exact: true }).click();
  await dialog.getByText(conflicted.s("accessConflict"), { exact: true }).waitFor();
  assert.equal(await inherit.isChecked(), false);
  assert.equal(
    await dialog
      .getByRole("button", { name: conflicted.s("saveAccess"), exact: true })
      .isDisabled(),
    true,
  );
  await dialog.getByRole("button", { name: conflicted.s("reloadAccess"), exact: true }).click();
  await conflicted.page.waitForFunction(
    (label) =>
      [...document.querySelectorAll('[role="tab"]')].some(
        (tab) => tab.textContent === label && tab.getAttribute("data-state") === "active",
      ),
    conflicted.dictionary["resourcePeople.tab"],
  );
  await dialog
    .getByRole("tab", { name: conflicted.dictionary["resourcePeople.advancedTab"], exact: true })
    .click();
  await inherit.waitFor();
  assert.equal(await inherit.isChecked(), true, "显式重新载入应恢复最新继承设置");
  await conflicted.context.close();

  const reader = await setup({ manager: false });
  dialog = await reader.open();
  await dialog.getByText(reader.f("canEdit"), { exact: true }).waitFor();
  assert.equal(await dialog.getByRole("combobox").count(), 0);
  assert.equal(await dialog.locator('[data-access-rule="inherited"]').count(), 0);
  assert.equal(
    await dialog.getByRole("button", { name: reader.s("saveAccess"), exact: true }).count(),
    0,
  );
  await reader.context.close();

  for (const locale of locales) {
    const mobile = await setup({ locale, mobile: true });
    await mobile.content
      .getByRole("textbox", { name: mobile.f("search"), exact: true })
      .fill("预算目录");
    dialog = await mobile.open();
    await dialog.getByRole("combobox", { name: mobile.f("scopeLabel"), exact: true }).waitFor();
    const bounds = await dialog.boundingBox();
    assert.ok(
      bounds.x >= 0 && bounds.width <= 390 && bounds.y >= 0 && bounds.y + bounds.height <= 845,
      locale,
    );
    assert.ok(
      await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      locale,
    );
    assert.ok(!(await dialog.innerText()).includes("settings.folderPermissions."), locale);
    assert.ok(!(await dialog.innerText()).includes("{{name}}"), locale);
    const close = dialog.getByRole("button", { name: mobile.dictionary.close, exact: true }).last();
    assert.ok(await close.isVisible(), locale);
    const save = dialog.getByRole("button", { name: mobile.s("saveAccess"), exact: true });
    const saveBounds = await save.boundingBox();
    assert.ok(
      saveBounds && saveBounds.y >= 0 && saveBounds.y + saveBounds.height <= 844,
      `${locale}: 保存按钮应固定在可见底部`,
    );
    if (locale === "zh-CN") await mobile.capture("rules-mobile");
    await mobile.page.keyboard.press("Escape");
    await mobile.context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify(
      { passed: true, locales, screenshots, pageErrors: errors.length, realWrites: 0 },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
