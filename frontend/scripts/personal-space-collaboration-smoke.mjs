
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
const sid = "personal-owner",
  owner = "owner",
  colleague = "colleague";
const permissions = [
  "space.manage",
  "members.manage",
  "roles.manage",
  "groups.manage",
  "access.manage",
  "reports.view",
  "reports.export",
  "reports.manage",
  "folders.view",
  "folders.manage",
];
const actions = ["view", "edit", "delete", "export", "manage"];

async function setup(locale) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  await installVisualFixtures(context);
  await context.addInitScript(
    ({ locale, sid }) => {
      localStorage.setItem("shuzi.locale.guest", locale);
      localStorage.setItem("shuzi.space", sid);
      localStorage.setItem("shuzi.design-theme", "minimal");
      localStorage.setItem("shuzi.color-mode", "light");
    },
    { locale, sid },
  );
  const calls = [];
  const state = {
    roles: [],
    groups: [],
    members: [
      {
        user_id: owner,
        display_name: "Personal owner",
        is_owner: true,
        actions: permissions,
        legacy_actions: [],
        role_ids: [],
        group_ids: [],
      },
    ],
    revision: 0,
    granted: false,
  };
  const space = () => ({
    id: sid,
    tenant_id: "default",
    name: "Personal collaboration space",
    kind: "personal",
    owner_id: owner,
    archived: false,
    revision: 1,
    permissions,
    member_count: state.members.length,
    resource_count: 2,
  });
  const resource = (kind, id, name, parentId = null) => ({
    kind,
    id,
    name,
    space_id: sid,
    parent_kind: parentId ? "folder" : null,
    parent_id: parentId,
    inherit: true,
    shared: false,
    can_manage: true,
    revision: kind === "report" ? state.revision : 0,
    direct_grants:
      kind === "report" && state.granted
        ? [
            {
              subject_type: "user",
              subject_id: colleague,
              effect: "allow",
              apply_to: "self",
              actions: ["export"],
            },
          ]
        : [],
    grantable_actions_by_scope: {
      self: kind === "folder" ? actions.filter((action) => action !== "export") : actions,
      self_and_descendants: actions,
      descendants: kind === "folder" ? actions : [],
    },
    permissions: state.granted && kind === "report" ? ["view", "export"] : ["view"],
    platform_required_actions: [],
    explanation: (kind === "folder"
      ? actions.filter((action) => action !== "export")
      : actions
    ).map((action) => ({
      action,
      allowed: action === "view" || (kind === "report" && state.granted && action === "export"),
      operation_allowed: true,
      resource_allowed:
        action === "view" || (kind === "report" && state.granted && action === "export"),
      platform_allowed: true,
      data_allowed: true,
      sources: [
        {
          kind: "inherited",
          id: sid,
          name: "Personal collaboration space",
          actions: [action],
          effect: "allow",
        },
      ],
    })),
  });
  const access = (uid) => ({
    user_id: uid,
    display_name: state.members.find((member) => member.user_id === uid)?.display_name ?? uid,
    actions: ["reports.view", "reports.export"],
    role_ids: state.members.find((member) => member.user_id === uid)?.role_ids ?? [],
    group_ids: state.members.find((member) => member.user_id === uid)?.group_ids ?? [],
    resources: [
      resource("folder", "folder", "Personal folder"),
      resource("report", "report", "Personal report", "folder"),
    ],
  });
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace("/api/v1", ""),
      method = request.method(),
      body = request.postData() ? request.postDataJSON() : undefined;
    calls.push({ path, method, body });
    let data;
    if (path === "/auth/me")
      data = {
        actor_type: "user",
        actor_id: owner,
        tenant_id: "default",
        role: "viewer",
        display_name: "Personal owner",
      };
    else if (path === "/users/me/preferences") data = { locale };
    else if (path === "/spaces") data = [space()];
    else if (path === "/spaces/capabilities") data = { can_create_team: false };
    else if (path === `/spaces/${sid}/permission-catalog`)
      data = {
        capabilities: permissions.map((id) => ({
          id,
          module: id.split(".")[0],
          platform_required: false,
        })),
        resource_actions: {
          folder: actions.filter((action) => action !== "export"),
          report: actions,
        },
      };
    else if (path === `/spaces/${sid}/members`) data = state.members;
    else if (path === `/spaces/${sid}/people`)
      data = [
        { user_id: owner, display_name: "Personal owner" },
        { user_id: colleague, display_name: "Invited colleague" },
      ];
    else if (path === `/spaces/${sid}/roles`) {
      if (method === "POST") {
        assert.equal(body.expected_revision, 0);
        data = {
          id: "reader-role",
          name: body.name,
          description: body.description,
          actions: body.actions,
          revision: 1,
        };
        state.roles.push(data);
      } else data = state.roles;
    } else if (path === `/spaces/${sid}/groups`) {
      if (method === "POST") {
        assert.equal(body.expected_revision, 0);
        assert.deepEqual(body.member_ids, [colleague]);
        data = {
          id: "collaboration-group",
          name: body.name,
          description: body.description,
          role_ids: body.role_ids,
          member_ids: body.member_ids,
          revision: 1,
        };
        state.groups.push(data);
        for (const member of state.members)
          if (body.member_ids.includes(member.user_id)) member.group_ids.push(data.id);
      } else data = state.groups;
    } else if (path === `/spaces/${sid}/members/${colleague}`) {
      if (method === "PUT") {
        assert.deepEqual(body.role_ids, ["reader-role"]);
        assert.deepEqual(body.actions, []);
        data = {
          user_id: colleague,
          display_name: "Invited colleague",
          is_owner: false,
          actions: ["reports.view", "reports.export"],
          legacy_actions: [],
          role_ids: body.role_ids,
          group_ids: [],
        };
        state.members.push(data);
      } else if (method === "DELETE") {
        state.members = state.members.filter((member) => member.user_id !== colleague);
        for (const group of state.groups)
          group.member_ids = group.member_ids.filter((id) => id !== colleague);
        state.granted = false;
        return route.fulfill({ status: 204 });
      } else assert.fail(`Unexpected method ${method} at ${path}`);
    } else if (path === `/spaces/${sid}/members/${colleague}/access`) {
      assert.ok(state.members.some((member) => member.user_id === colleague));
      data = access(colleague);
    } else if (path === `/spaces/${sid}/members/${colleague}/access/batch`) {
      assert.equal(method, "POST");
      assert.equal(body.items.length, 1);
      const change = body.items[0];
      assert.equal(change.kind, "report");
      assert.equal(change.resource_id, "report");
      assert.equal(change.expected_revision, state.revision);
      assert.equal(change.apply_to, "self");
      assert.deepEqual(change.patch, { export: "allow" });
      state.revision++;
      state.granted = true;
      data = access(colleague);
    } else return route.fallback();
    return route.fulfill({ json: data });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  const dictionary = dictionaries[locale],
    label = (id) => dictionary[`settings.${id}`],
    treeLabel = (id) => label(`memberTree.${id}`),
    content = page.locator('[data-slot="settings-content"]');
  const go = async (section) => {
    await page.goto(`${base}/settings?scope=spaces&section=${section}&targetSpace=${sid}`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await content
      .getByText(label(`section.${section}`), { exact: true })
      .first()
      .waitFor();
  };
  return { context, page, content, dictionary, label, treeLabel, state, calls, go };
}

try {
  for (const locale of locales) {
    const app = await setup(locale),
      { page, content, dictionary, label, treeLabel, state, calls, go } = app;
    await go("roles");
    await content.getByRole("button", { name: label("createRole"), exact: true }).click();
    let dialog = page.getByRole("dialog");
    await dialog.locator("#role-name").fill("Collaboration reviewer");
    await dialog
      .locator("summary")
      .filter({ hasText: label("module.reports") })
      .click();
    for (const action of ["view", "export"]) {
      const capability = label("permissionLabel")
        .replace("{{resource}}", label("kind.report"))
        .replace("{{action}}", label(`action.${action}`));
      await dialog.getByRole("checkbox", { name: capability, exact: true }).check();
    }
    await dialog.getByRole("button", { name: dictionary.save, exact: true }).click();
    await content.getByText("Collaboration reviewer", { exact: true }).waitFor();

    await go("members");
    assert.equal(
      await content
        .locator(`[data-space-member="${owner}"]`)
        .getByRole("button", { name: dictionary.edit, exact: true })
        .count(),
      0,
      `${locale} owner never editable as member`,
    );
    await content.getByRole("button", { name: label("addMember"), exact: true }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox", { name: label("selectPerson"), exact: true }).click();
    assert.equal(await page.getByRole("option", { name: /^Personal owner/ }).count(), 0);
    await page.getByRole("option", { name: "Invited colleague (colleague)", exact: true }).click();
    await dialog.getByRole("checkbox", { name: "Collaboration reviewer", exact: true }).check();
    await dialog.getByRole("button", { name: dictionary.save, exact: true }).click();
    await content.locator(`[data-space-member="${colleague}"]`).waitFor();
    assert.equal(state.members.length, 2);

    await go("groups");
    await content.getByRole("button", { name: label("createGroup"), exact: true }).click();
    dialog = page.getByRole("dialog");
    await dialog.locator("#group-name").fill("Personal collaboration group");
    await dialog.getByRole("checkbox", { name: "Collaboration reviewer", exact: true }).check();
    await dialog.getByRole("checkbox", { name: "Invited colleague", exact: true }).check();
    assert.equal(
      await dialog.getByRole("checkbox", { name: /^Personal owner/ }).isDisabled(),
      true,
    );
    await dialog.getByRole("button", { name: dictionary.save, exact: true }).click();
    await content
      .locator('[data-space-group="collaboration-group"] [data-group-person="colleague"]')
      .waitFor();

    await go("roles");
    const assigned = content.locator(
      '[data-space-role="reader-role"] [data-role-person="colleague"]',
    );
    await assigned.waitFor();
    assert.equal(await assigned.locator('[data-role-assignment="direct"]').count(), 1);
    assert.equal(await assigned.locator('[data-role-assignment="group"]').count(), 1);

    await go("members");
    await content
      .locator(`[data-space-member="${colleague}"]`)
      .getByRole("button", { name: label("viewAccess"), exact: true })
      .click();
    const tree = page.locator("[data-member-permission-dialog]");
    await tree.getByRole("button", { name: treeLabel("expandAll"), exact: true }).click();
    const report = tree
      .locator("tr[data-member-resource]")
      .filter({ has: page.getByRole("button", { name: "Personal report", exact: true }) });
    await report.waitFor();
    assert.equal(
      await report.locator('[data-member-action="export"]').getAttribute("data-allowed"),
      "false",
    );
    await report.getByRole("checkbox").check();
    await tree.getByRole("button", { name: treeLabel("adjust"), exact: true }).click();
    await tree.locator('[data-member-patch="export"]').click();
    await page.getByRole("option", { name: treeLabel("patch.allow"), exact: true }).click();
    await tree.locator("[data-member-batch-save]").click();
    await page.waitForFunction(() =>
      document.querySelector(
        'tr[data-member-resource] [data-member-action="export"][data-allowed="true"]',
      ),
    );
    assert.equal(state.granted, true);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      `${locale} personal collaboration mobile overflow`,
    );
    assert.equal(
      await tree.getByText(/common:settings\./).count(),
      0,
      `${locale} missing locale key`,
    );

    await tree.getByRole("button", { name: dictionary.close, exact: true }).first().click();

    await content
      .locator(`[data-space-member="${colleague}"]`)
      .getByRole("button", { name: dictionary.edit, exact: true })
      .click();
    dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: label("removeMember"), exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[data-space-member="colleague"]'));
    assert.deepEqual(
      state.members.map((member) => member.user_id),
      [owner],
    );
    assert.deepEqual(state.groups[0].member_ids, []);
    assert.equal(state.granted, false);
    assert.equal(
      calls.filter((call) => call.method !== "GET" && call.path.startsWith(`/spaces/${sid}/`))
        .length,
      5,
      `${locale} exact local role/member/group/batch/removal writes`,
    );
    assert.ok(
      calls
        .filter((call) => call.method !== "GET")
        .every((call) => !call.path.includes("/spaces/foreign")),
      "never mutate another personal space",
    );
    await app.context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    "Personal collaboration fixture passed in eight locales at 390px: create role, explicitly add member, group assignment, saved effective tree permission update, revoke membership/group/direct access; owners remain protected and no real API writes.",
  );
} finally {
  await browser.close();
}
