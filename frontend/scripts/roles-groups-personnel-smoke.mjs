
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
const normalPermissions = [
  "roles.manage",
  "groups.manage",
  "members.manage",
  "reports.view",
  "workflows.view",
  "workflows.edit",
];

async function setup({
  locale = "zh-CN",
  mobile = false,
  permissions = normalPermissions,
  kind = "team",
  archived = false,
} = {}) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    locale,
    reducedMotion: "reduce",
    isMobile: mobile,
    hasTouch: mobile,
  });
  await installVisualFixtures(context);
  await context.addInitScript(
    ({ locale }) => {
      localStorage.setItem("shuzi.space", "team");
      localStorage.setItem("shuzi.locale.guest", locale);
      localStorage.setItem("shuzi.design-theme", "minimal");
      localStorage.setItem("shuzi.color-mode", "light");
    },
    { locale },
  );
  const space = {
    id: "team",
    tenant_id: "default",
    name: "权限演示空间",
    owner_id: "owner",
    kind,
    archived,
    revision: 1,
    permissions,
    member_count: 3,
    resource_count: 0,
  };
  let roles = [
    {
      id: "reader",
      name: "Read only",
      description: "Shared role",
      actions: ["reports.view"],
      revision: 1,
    },
    {
      id: "protected",
      name: "Protected exporter",
      description: "Cannot grant export",
      actions: ["reports.export"],
      revision: 1,
    },
  ];
  let groups = [
    {
      id: "analysts",
      name: "Analysts",
      description: "Shared role assignments",
      role_ids: ["reader"],
      member_ids: ["alice", "bob"],
      revision: 1,
    },
  ];
  const members = [
    {
      user_id: "owner",
      display_name: "Owner",
      is_owner: true,
      role_ids: [],
      group_ids: [],
      actions: normalPermissions,
      legacy_actions: [],
    },
    {
      user_id: "alice",
      display_name: "Alice Analyst",
      is_owner: false,
      role_ids: ["reader"],
      group_ids: ["analysts"],
      actions: ["reports.view"],
      legacy_actions: [],
    },
    {
      user_id: "bob",
      display_name: "Bob Analyst",
      is_owner: false,
      role_ids: [],
      group_ids: ["analysts"],
      actions: ["reports.view"],
      legacy_actions: [],
    },
  ];
  const control = { conflict: false, rosterDenied: false, roleDenied: false };
  const calls = [];
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace("/api/v1", ""),
      method = request.method();
    const body = request.postData() ? request.postDataJSON() : undefined;
    calls.push({ path, method, body });
    const error = (status) =>
      route.fulfill({
        status,
        json: {
          error: {
            code: status === 409 ? "REVISION_CONFLICT" : "FORBIDDEN",
            message: `fixture ${status}`,
            request_id: "fixture",
          },
        },
      });
    let data;
    if (path === "/auth/me")
      data = {
        actor_type: "user",
        actor_id: "fixture-manager",
        tenant_id: "default",
        role: "viewer",
        display_name: "Fixture manager",
      };
    else if (path === "/users/me/preferences") data = { locale };
    else if (path === "/spaces") data = [space];
    else if (path === "/spaces/capabilities") data = { can_create_team: false };
    else if (path === "/spaces/team/members") {
      if (control.rosterDenied) return error(403);
      data = members;
    } else if (path === "/spaces/team/permission-catalog")
      data = {
        capabilities: [
          { id: "reports.view", module: "reports", platform_required: false },
          { id: "workflows.view", module: "workflows", platform_required: false },
          { id: "workflows.edit", module: "workflows", platform_required: false },
          { id: "reports.export", module: "reports", platform_required: false },
        ],
        resource_actions: {},
      };
    else if (path === "/spaces/team/roles") {
      if (control.roleDenied) return error(403);
      if (method === "POST") {
        assert.equal(body.expected_revision, 0);
        const row = { ...body, id: "new-role", revision: 1 };
        delete row.expected_revision;
        roles.push(row);
        data = row;
      } else data = roles;
    } else if (path.startsWith("/spaces/team/roles/")) {
      const id = path.split("/").at(-1),
        current = roles.find((role) => role.id === id);
      assert.ok(current);
      if (method === "PUT" && control.conflict) {
        current.revision++;
        control.conflict = false;
        return error(409);
      }
      if (method === "PUT") {
        assert.equal(body.expected_revision, current.revision);
        Object.assign(current, body, { revision: current.revision + 1 });
        delete current.expected_revision;
        data = current;
      } else if (method === "DELETE") {
        roles = roles.filter((role) => role.id !== id);
        return route.fulfill({ status: 204 });
      } else data = current;
    } else if (path === "/spaces/team/groups") {
      if (method === "POST") {
        assert.equal(body.expected_revision, 0);
        assert.ok(!body.member_ids.includes("owner"));
        const row = { ...body, id: "new-group", revision: 1 };
        delete row.expected_revision;
        groups.push(row);
        data = row;
      } else data = groups;
    } else if (path.startsWith("/spaces/team/groups/")) {
      const id = path.split("/").at(-1),
        current = groups.find((group) => group.id === id);
      assert.ok(current);
      if (method === "PUT") {
        assert.equal(body.expected_revision, current.revision);
        Object.assign(current, body, { revision: current.revision + 1 });
        delete current.expected_revision;
        data = current;
      } else if (method === "DELETE") {
        groups = groups.filter((group) => group.id !== id);
        return route.fulfill({ status: 204 });
      } else data = current;
    } else return route.fallback();
    return route.fulfill({ json: data });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => errors.push(error.message));
  const dictionary = dictionaries[locale],
    label = (key) => dictionary[`settings.${key}`];
  const content = page.locator('[data-slot="settings-content"]');
  const go = async (section) => {
    await page.goto(`${base}/settings?scope=spaces&section=${section}&targetSpace=team`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await content
      .getByRole("button", {
        name: label(section === "roles" ? "createRole" : "createGroup"),
        exact: true,
      })
      .waitFor();
  };
  return { context, page, content, dictionary, label, calls, control, go };
}

try {
  const app = await setup();
  const { page, content, dictionary, label, go, control, calls } = app;
  await go("roles");
  const reader = content.locator('[data-space-role="reader"]');
  await reader.locator('[data-role-person="alice"]').waitFor();
  assert.equal(await reader.locator('[data-role-person="alice"]').count(), 1);
  assert.equal(
    await reader.locator('[data-role-person="alice"] [data-role-assignment="direct"]').count(),
    1,
  );
  assert.equal(
    await reader.locator('[data-role-person="alice"] [data-role-assignment="group"]').count(),
    1,
  );
  assert.equal(
    await reader.locator('[data-role-person="bob"] [data-role-assignment="group"]').count(),
    1,
  );
  assert.equal(await reader.locator('[data-role-person="owner"]').count(), 0);
  assert.equal(
    await content
      .locator('[data-space-role="protected"]')
      .getByRole("button", { name: dictionary.edit, exact: true })
      .isDisabled(),
    true,
  );

  await content.getByRole("button", { name: label("createRole"), exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.locator("#role-name").fill("Created role");
  await dialog
    .locator("summary")
    .filter({ hasText: label("module.workflows") })
    .click();
  const viewCapability = label("permissionLabel")
    .replace("{{resource}}", label("kind.workflow"))
    .replace("{{action}}", label("action.view"));
  await dialog.getByRole("checkbox", { name: viewCapability, exact: true }).check();
  await dialog.getByRole("button", { name: dictionary.save, exact: true }).click();
  await content.getByText("Created role", { exact: true }).waitFor();
  assert.deepEqual(
    calls.find((call) => call.path === "/spaces/team/roles" && call.method === "POST").body.actions,
    ["workflows.view"],
  );

  await reader.getByRole("button", { name: dictionary.edit, exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.locator("#role-name").fill("Unsaved conflict draft");
  control.conflict = true;
  await dialog.getByRole("button", { name: dictionary.save, exact: true }).click();
  await dialog.getByText(label("governanceChanged"), { exact: true }).waitFor();
  assert.equal(await dialog.locator("#role-name").inputValue(), "Unsaved conflict draft");
  assert.equal(
    await dialog.getByRole("button", { name: dictionary.save, exact: true }).isDisabled(),
    true,
  );
  await dialog.getByRole("button", { name: label("reloadAccess"), exact: true }).click();
  await page.waitForFunction(() => document.querySelector("#role-name")?.value === "Read only");
  await dialog.getByRole("button", { name: dictionary.cancel, exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.textContent?.includes("编辑"));

  await go("groups");
  const analysts = content.locator('[data-space-group="analysts"]');
  await analysts.getByText("Alice Analyst", { exact: true }).waitFor();
  await analysts.getByText("Bob Analyst", { exact: true }).waitFor();
  await content.getByRole("button", { name: label("createGroup"), exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.locator("#group-name").fill("Created group");
  await dialog.getByRole("checkbox", { name: "Read only", exact: true }).check();
  await dialog.getByRole("checkbox", { name: "Bob Analyst", exact: true }).check();
  assert.equal(
    await dialog.getByRole("checkbox", { name: new RegExp("^Owner") }).isDisabled(),
    true,
  );
  await dialog.getByRole("button", { name: dictionary.save, exact: true }).click();
  const created = content.locator('[data-space-group="new-group"]');
  await created.getByText("Bob Analyst", { exact: true }).waitFor();
  assert.deepEqual(
    calls.find((call) => call.path === "/spaces/team/groups" && call.method === "POST").body
      .member_ids,
    ["bob"],
  );

  control.rosterDenied = true;
  await page.reload();
  await content.getByText(label("rosterRestricted"), { exact: true }).first().waitFor();
  assert.equal(
    await content.getByRole("button", { name: label("createGroup"), exact: true }).isDisabled(),
    true,
  );
  assert.equal(await content.locator('[data-group-person="alice"]').count(), 0);
  await app.context.close();

  for (const config of [
    { permissions: ["space.manage"], section: "roles", message: "rolesManageRequired" },
    { permissions: ["space.manage"], section: "groups", message: "groupsManageRequired" },
    { archived: true, section: "roles", message: "archivedHelp" },
    {
      kind: "personal",
      permissions: ["space.manage"],
      section: "groups",
      message: "groupsManageRequired",
    },
    {
      permissions: ["reports.view"],
      section: "roles",
      message: "rolesManageRequired",
      hiddenRoster: true,
    },
  ]) {
    const denied = await setup(config);
    await denied.go(config.section);
    const createKey = config.section === "roles" ? "createRole" : "createGroup";
    assert.equal(
      await denied.content
        .getByRole("button", { name: denied.label(createKey), exact: true })
        .isDisabled(),
      true,
    );
    await denied.content.getByText(denied.label(config.message), { exact: true }).waitFor();
    if (config.hiddenRoster) {
      assert.equal(
        denied.calls.some((call) => call.path === "/spaces/team/members"),
        false,
      );
      await denied.content
        .getByText(denied.label("rosterRestricted"), { exact: true })
        .first()
        .waitFor();
    }
    await denied.context.close();
  }

  for (const locale of locales) {
    const localized = await setup({ locale, mobile: true, kind: "personal" });
    for (const section of ["roles", "groups"]) {
      await localized.go(section);
      const createKey = section === "roles" ? "createRole" : "createGroup";
      const createButton = localized.content.getByRole("button", {
        name: localized.label(createKey),
        exact: true,
      });
      await createButton.click();
      const mobileDialog = localized.page.getByRole("dialog");
      await mobileDialog
        .getByRole("heading", { name: localized.label(createKey), exact: true })
        .waitFor();
      assert.equal(
        await localized.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
        `${locale} ${section} page overflow`,
      );
      const bounds = await mobileDialog.locator('[data-slot="dialog-footer"]').boundingBox();
      assert.ok(
        bounds && bounds.y >= 0 && bounds.y + bounds.height <= 844,
        `${locale} ${section} fixed footer visible`,
      );
      assert.equal(
        await mobileDialog.getByText(/common:settings\./).count(),
        0,
        `${locale} ${section} missing translation`,
      );
      await mobileDialog
        .getByRole("button", { name: localized.dictionary.cancel, exact: true })
        .click();
    }
    await localized.context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    "Roles/groups personnel fixture passed: direct/group sources, precise governance gates, owner protection, modal CRUD, revision conflicts, roster denial, eight locales and mobile footers.",
  );
} finally {
  await browser.close();
}
