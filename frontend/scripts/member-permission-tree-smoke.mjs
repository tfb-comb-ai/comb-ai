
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
const actions = ["view", "use", "edit", "delete", "export", "manage"];
const folderActions = ["view", "edit", "delete", "manage"];
const space = {
  id: "tree-team",
  tenant_id: "default",
  name: "Permission tree team",
  owner_id: "owner",
  kind: "team",
  archived: false,
  revision: 1,
  permissions: [
    "space.manage",
    "members.manage",
    "folders.manage",
    "reports.edit",
    "roles.manage",
    "groups.manage",
  ],
  member_count: 2,
  resource_count: 8,
};
const item = (id, kind = "report", parent_id = null, overrides = {}) => ({
  kind,
  id,
  name: `${kind} ${id}`,
  space_id: space.id,
  inherit: true,
  parent_kind: parent_id ? "folder" : null,
  parent_id,
  permissions: ["view"],
  platform_required_actions: [],
  shared: false,
  can_manage: true,
  revision: 3,
  direct_grants: [],
  grantable_actions_by_scope:
    kind === "folder"
      ? { self: folderActions, self_and_descendants: actions, descendants: actions }
      : { self: actions, self_and_descendants: actions, descendants: [] },
  explanation: (kind === "folder" ? folderActions : actions).map((action) => ({
    action,
    allowed: action === "view",
    operation_allowed: true,
    resource_allowed: action === "view",
    platform_allowed: true,
    sources: [
      { kind: "inherited", id: "source", name: "Folder grant", actions: [action], effect: "allow" },
    ],
  })),
  ...overrides,
});

async function setup({
  locale = "zh-CN",
  mobile = false,
  owner = false,
  protectedRule = false,
} = {}) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  await installVisualFixtures(context);
  await context.addInitScript(
    ({ locale }) => {
      localStorage.setItem("shuzi.locale.guest", locale);
      localStorage.setItem("shuzi.space", "tree-team");
      localStorage.setItem("shuzi.design-theme", "minimal");
      localStorage.setItem("shuzi.color-mode", "light");
    },
    { locale },
  );
  const state = {
    conflict: false,
    denied: false,
    actor: "manager",
    calls: [],
    resources: [
      item("same", "folder"),
      item("nested", "folder", "same"),
      item("same", "report", "same"),
      item("dataset", "table", "same"),
      item("pipeline", "workflow", "nested"),
      item("hidden-child", "report", "hidden-parent-id"),
      item("locked", "report", null, { can_manage: false }),
      item("controlled", "report", null, {
        shared: true,
        source_space_id: "source-team",
        can_manage: false,
      }),
    ],
  };
  if (protectedRule)
    state.resources.find((r) => r.kind === "report" && r.id === "same").direct_grants = [
      {
        subject_type: "user",
        subject_id: "reader",
        effect: "allow",
        apply_to: "self",
        actions: ["view", "publish"],
      },
    ];
  const access = () => ({
    user_id: owner ? "owner" : "reader",
    display_name: owner ? "Owner" : "Tree Reader",
    actions: ["reports.view", "reports.export"],
    role_ids: [],
    group_ids: [],
    resources: state.resources,
  });
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace("/api/v1", ""),
      method = request.method();
    const body = request.postData() ? request.postDataJSON() : undefined;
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
        actor_id: state.actor,
        tenant_id: "default",
        role: "admin",
        display_name: "Tree manager",
      };
    else if (path === "/users/me/preferences") data = { locale };
    else if (path === "/spaces") data = [space];
    else if (path === "/spaces/capabilities") data = { can_create_team: false };
    else if (path === "/spaces/tree-team/members")
      data = [
        {
          user_id: "owner",
          display_name: "Owner",
          is_owner: true,
          role_ids: [],
          group_ids: [],
          legacy_actions: [],
          actions: [],
        },
        {
          user_id: "reader",
          display_name: "Tree Reader",
          is_owner: false,
          role_ids: [],
          group_ids: [],
          legacy_actions: [],
          actions: [],
        },
      ];
    else if (
      ["/spaces/tree-team/roles", "/spaces/tree-team/groups", "/spaces/tree-team/people"].includes(
        path,
      )
    )
      data = [];
    else if (path === "/spaces/tree-team/permission-catalog")
      data = { capabilities: [], resource_actions: {} };
    else if (/\/members\/(reader|owner)\/access$/.test(path)) {
      if (state.denied) return error(403);
      data = access();
    } else if (/\/members\/(reader|owner)\/access\/batch$/.test(path)) {
      assert.equal(method, "POST");
      state.calls.push(body);
      if (state.conflict) {
        state.resources.find(
          (r) => r.kind === body.items[0].kind && r.id === body.items[0].resource_id,
        ).revision++;
        state.conflict = false;
        return error(409);
      }
      for (const change of body.items) {
        const resource = state.resources.find(
          (r) => r.kind === change.kind && r.id === change.resource_id,
        );
        assert.ok(resource && resource.can_manage && !resource.shared);
        assert.equal(change.expected_revision, resource.revision);
        for (const [action, effect] of Object.entries(change.patch)) {
          if (effect === "allow" || effect === "deny") {
            const decision = resource.explanation.find((item) => item.action === action);
            if (decision) decision.allowed = effect === "allow";
          }
        }
        resource.revision++;
      }
      data = access();
    } else return route.fallback();
    await route.fulfill({ json: data });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => errors.push(error.message));
  const dictionary = dictionaries[locale],
    label = (id) => dictionary[`settings.memberTree.${id}`];
  await page.goto(`${base}/settings?scope=spaces&section=members&targetSpace=tree-team`, {
    waitUntil: "domcontentloaded",
  });
  const content = page.locator('[data-slot="settings-content"]');
  const trigger = content.getByRole("button", { name: dictionary["settings.inspectMember"] });


  const member = content.locator(`[data-space-member="${owner ? "owner" : "reader"}"]`).last();
  const openButton = member.getByRole("button").first();
  await openButton.click();
  const dialog = page.locator("[data-member-permission-dialog]");
  await dialog.waitFor();
  await dialog.locator('[role="treegrid"]').waitFor();
  const row = (kind, id) =>
    dialog
      .locator("tr[data-member-resource]")
      .filter({ has: page.locator(`button:text-is("${kind} ${id}")`) });
  const patch = async (action, value) => {
    await dialog.locator(`[data-member-patch="${action}"]`).click();
    await page.getByRole("option", { name: label(`patch.${value}`), exact: true }).click();
  };
  return { context, page, state, dialog, row, label, dictionary, patch, openButton };
}

try {
  const desktop = await setup();
  const { dialog, row, label, patch, state } = desktop;
  assert.equal(await row("report", "same").count(), 0, "children initially collapsed");
  await dialog.getByRole("button", { name: label("expandAll") }).click();
  assert.equal(await row("report", "same").count(), 1, "kind + ID does not collide");
  assert.equal(
    await row("folder", "same")
      .locator('[data-member-action="export"]')
      .getAttribute("data-allowed"),
    "unsupported",
  );
  await dialog.getByRole("textbox", { name: label("search") }).fill("pipeline");
  assert.equal(
    await dialog.locator("tr[data-member-resource]").count(),
    3,
    "search includes both ancestors",
  );
  await dialog.getByRole("textbox", { name: label("search") }).fill("");
  await row("folder", "same").getByRole("checkbox").check();
  await row("report", "same").getByRole("checkbox").check();
  await dialog.getByRole("button", { name: label("adjust") }).click();
  await dialog.locator("#member-folder-scope").click();
  await desktop.page
    .getByRole("option", {
      name: desktop.dictionary["settings.folderPermissions.scope.self_and_descendants"],
      exact: true,
    })
    .click();
  await patch("view", "deny");
  await patch("export", "allow");
  await dialog.locator("[data-member-batch-save]").click();
  await dialog.locator("[data-member-bulk-editor]").waitFor({ state: "hidden" });
  assert.equal(state.calls.length, 1);
  assert.deepEqual(
    state.calls[0].items.map((item) => [item.kind, item.apply_to]),
    [
      ["folder", "self_and_descendants"],
      ["report", "self"],
    ],
  );
  assert.equal(
    await row("report", "same").locator('[data-member-action="view"]').getAttribute("data-allowed"),
    "false",
  );
  assert.equal(
    await row("report", "same")
      .locator('[data-member-action="export"]')
      .getAttribute("data-allowed"),
    "true",
  );
  await row("report", "same").getByRole("checkbox").check();
  await dialog.getByRole("button", { name: label("adjust") }).click();
  await patch("view", "allow");
  state.conflict = true;
  await dialog.locator("[data-member-batch-save]").click();
  await dialog.getByText("fixture 409").waitFor();
  assert.equal(await dialog.locator("[data-member-batch-save]").isDisabled(), true);
  await dialog.getByRole("button", { name: desktop.dictionary["settings.retry"] }).click();
  await dialog.locator("[data-member-bulk-editor]").waitFor({ state: "hidden" });
  await desktop.page.screenshot({ path: "/tmp/shuzi-member-tree-desktop.png", fullPage: true });
  state.denied = true;
  await dialog.getByRole("button", { name: desktop.dictionary["settings.reloadAccess"] }).click();
  await dialog.getByText("fixture 403").waitFor();
  assert.equal(
    await dialog.locator("tr[data-member-resource]").count(),
    0,
    "revoked read hides stale snapshot",
  );
  await desktop.context.close();

  const protectedCase = await setup({ protectedRule: true });
  await protectedCase.dialog
    .getByRole("button", { name: protectedCase.label("expandAll") })
    .click();
  await protectedCase.row("report", "same").getByRole("checkbox").check();
  await protectedCase.dialog.getByRole("button", { name: protectedCase.label("adjust") }).click();
  await protectedCase.patch("view", "remove");
  assert.equal(await protectedCase.dialog.locator("[data-member-batch-save]").isDisabled(), true);
  assert.equal(protectedCase.state.calls.length, 0);
  await protectedCase.context.close();

  const ownerCase = await setup({ owner: true });
  assert.equal(
    (await ownerCase.dialog.getByRole("checkbox").filter({ visible: true }).count()) > 0,
    true,
  );
  assert.equal(
    await ownerCase.dialog
      .getByRole("checkbox")
      .evaluateAll((nodes) =>
        nodes.every((node) => node.disabled || node.getAttribute("data-disabled") !== null),
      ),
    true,
  );
  await ownerCase.context.close();

  for (const locale of locales) {
    const mobile = await setup({ locale, mobile: true });
    await mobile.dialog.getByRole("textbox", { name: mobile.label("search") }).fill("pipeline");
    await mobile.row("workflow", "pipeline").getByRole("checkbox").check();
    await mobile.dialog.getByRole("button", { name: mobile.label("adjust") }).click();
    await mobile.patch("export", "deny");
    await mobile.dialog.locator("[data-member-batch-save]").click();
    await mobile.dialog.locator("[data-member-bulk-editor]").waitFor({ state: "hidden" });
    assert.equal(mobile.state.calls.length, 1);
    assert.equal(
      await mobile.dialog.getByText(/common:settings\./).count(),
      0,
      `missing translations: ${locale}`,
    );
    const box = await mobile.dialog.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 391);
    if (locale === "zh-CN")
      await mobile.page.screenshot({ path: "/tmp/shuzi-member-tree-mobile.png", fullPage: true });
    await mobile.context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    "Member tree fixtures passed: shared hierarchy, actual action matrix, folder/file scopes, atomic batch request, conflict reload, revoked snapshot, protected grants, owner, eight languages and mobile.",
  );
} finally {
  await browser.close();
}
