
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";
import { captureDownloadUploads } from "./download-center-capture.mjs";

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
const actions = ["view", "use", "edit", "delete", "publish", "share", "copy", "export", "manage"];
const folderActions = ["view", "edit", "delete", "manage"];
const space = {
  id: "people-space",
  name: "人员权限团队",
  kind: "team",
  tenant_id: "default",
  owner_id: "owner",
  archived: false,
  permissions: ["reports.view", "folders.view", "space.manage"],
  member_count: 25,
  resource_count: 2,
};
const resource = {
  kind: "report",
  id: "people-report",
  name: "权限验收报表",
  space_id: space.id,
  parent_kind: "folder",
  parent_id: "hidden-parent",
  permissions: actions,
  platform_required_actions: [],
  shared: false,
  inherit: true,
};
const folder = {
  ...resource,
  kind: "folder",
  id: "people-folder",
  name: "权限验收目录",
  parent_id: null,
  parent_kind: null,
  permissions: folderActions,
};
const subjects = [
  { user_id: "owner", display_name: "空间所有者", is_owner: true },
  { user_id: "reader", display_name: "报表读者", is_owner: false },
  { user_id: "analyst", display_name: "=分析人员", is_owner: false },
  ...Array.from({ length: 22 }, (_, index) => ({
    user_id: `person-${index}`,
    display_name: `其他成员 ${index + 1}`,
    is_owner: false,
  })),
];
const initialGrants = [
  {
    subject_type: "user",
    subject_id: "reader",
    effect: "allow",
    apply_to: "self",
    actions: ["view", "export"],
  },
  {
    subject_type: "user",
    subject_id: "reader",
    effect: "deny",
    apply_to: "self_and_descendants",
    actions: ["delete"],
  },
  {
    subject_type: "group",
    subject_id: "analysts",
    effect: "allow",
    apply_to: "self_and_descendants",
    actions: ["edit"],
  },
];
const browser = await chromium.launch();
const errors = [],
  screenshots = [];

async function setup({
  locale = "zh-CN",
  mobile = false,
  conflict = false,
  deniedPeople = false,
  protectedRules = false,
} = {}) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    locale,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  await installVisualFixtures(context);
  await context.addInitScript(
    ({ locale }) => {
      localStorage.setItem("shuzi.locale.guest", locale);
      localStorage.setItem("shuzi.space", "people-space");
      localStorage.setItem("shuzi.design-theme", "minimal");
      localStorage.setItem("shuzi.color-mode", "light");
    },
    { locale },
  );
  const calls = [];
  const state = {
    grants: structuredClone(initialGrants),
    revision: 1,
    conflict,
    deniedPeople,
    freshExportDenied: false,
  };
  const source = (kind, id, name, action, effect = "allow") => ({
    kind,
    id,
    name,
    actions: [action],
    effect,
  });
  const effective = (person, kind) => {
    const supported = kind === "folder" ? folderActions : actions;
    const allowed = person.is_owner ? [...supported] : ["view"];
    if (!person.is_owner) {
      if (["reader", "analyst"].includes(person.user_id)) allowed.push("edit");
      for (const grant of state.grants.filter(
        (grant) => grant.subject_type === "user" && grant.subject_id === person.user_id,
      )) {
        for (const action of grant.actions)
          if (supported.includes(action) && grant.effect === "allow" && !allowed.includes(action))
            allowed.push(action);
      }
      for (const grant of state.grants.filter(
        (grant) =>
          grant.subject_type === "user" &&
          grant.subject_id === person.user_id &&
          grant.effect === "deny",
      )) {
        for (const action of grant.actions) {
          const at = allowed.indexOf(action);
          if (at >= 0) allowed.splice(at, 1);
        }
      }
      if (state.freshExportDenied) {
        const at = allowed.indexOf("export");
        if (at >= 0) allowed.splice(at, 1);
      }
    }
    return {
      ...person,
      allowed_actions: allowed,
      explanation: supported.map((action) => ({
        action,
        allowed: allowed.includes(action),
        operation_allowed: true,
        resource_allowed: allowed.includes(action),
        platform_allowed: true,
        data_allowed: true,
        reason_key:
          !allowed.includes(action) &&
          state.grants.some(
            (grant) =>
              grant.subject_id === person.user_id &&
              grant.effect === "deny" &&
              grant.actions.includes(action),
          )
            ? "explicit_deny"
            : null,
        sources: person.is_owner
          ? [source("owner", "owner", "", action)]
          : action === "edit" && ["reader", "analyst"].includes(person.user_id)
            ? [source("group", "analysts", "分析组", action)]
            : action === "view"
              ? [source("role", "reader-role", "阅读职责", action)]
              : [],
      })),
    };
  };
  const snapshot = (item, user) => ({
    kind: item.kind,
    resource_id: item.id,
    space_id: space.id,
    inherit: true,
    revision: state.revision,
    grants: state.grants,
    inherited_grants: [
      {
        subject_type: "group",
        subject_id: "analysts",
        subject_name: "分析组",
        effect: "allow",
        apply_to: "self_and_descendants",
        actions: ["view"],
        source_id: "hidden-parent",
        source_name: "",
      },
    ],
    grant_subjects: [
      ...subjects.map((person) => ({
        subject_type: "user",
        subject_id: person.user_id,
        name: person.display_name,
      })),
      { subject_type: "group", subject_id: "analysts", name: "分析组" },
    ],
    grantable_actions: protectedRules ? ["view"] : actions,
    grantable_actions_by_scope: {
      self: protectedRules ? ["view"] : item.kind === "folder" ? folderActions : actions,
      self_and_descendants: protectedRules ? ["view"] : actions,
      descendants: protectedRules ? [] : actions,
    },
    allowed_actions: user
      ? effective(subjects.find((person) => person.user_id === user) ?? subjects[1], item.kind)
          .allowed_actions
      : item.permissions,
    platform_required_actions: [],
    explanation: user
      ? effective(subjects.find((person) => person.user_id === user) ?? subjects[1], item.kind)
          .explanation
      : [],
  });
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace("/api/v1", ""),
      method = request.method();
    const body = request.postData() ? request.postDataJSON() : null;
    calls.push({ path, method, body });
    const reply = (json, status = 200) => route.fulfill({ json, status });
    if (path === "/auth/me")
      return reply({
        actor_id: "visual-review",
        actor_type: "user",
        display_name: "资源管理员",
        role: "builder",
        tenant_id: "default",
      });
    if (path === "/users/me/preferences") return reply({ locale });
    if (path === "/spaces") return reply([space]);
    if (path === "/spaces/capabilities") return reply({ can_create_team: false });
    if (path === `/spaces/${space.id}`) return reply(space);
    if (path.endsWith("/resources"))
      return reply({ items: [resource, folder], counts: { report: 1, folder: 1 } });
    if (path.endsWith("/permission-catalog"))
      return reply({
        capabilities: [],
        resource_actions: {
          report: actions,
          folder: folderActions,
          table: ["view", "edit", "delete", "export", "manage"],
          model: actions,
          collection: actions,
          workflow: actions,
        },
      });
    if (/\/resources\/(report|folder)\/[^/]+\/people$/.test(path)) {
      if (state.deniedPeople)
        return reply(
          {
            error: {
              code: "FORBIDDEN",
              message: "People access revoked",
              request_id: "people-denied",
            },
          },
          403,
        );
      const item = path.includes("/folder/") ? folder : resource;
      return reply({
        kind: item.kind,
        resource_id: item.id,
        space_id: space.id,
        revision: state.revision,
        items: subjects.map((person) => effective(person, item.kind)),
        total: subjects.length,
      });
    }
    if (/\/resources\/(report|folder)\/[^/]+\/access$/.test(path)) {
      const item = path.includes("/folder/") ? folder : resource;
      if (method === "PUT") {
        if (state.conflict) {
          state.conflict = false;
          state.revision++;
          return reply(
            {
              error: {
                code: "REVISION_CONFLICT",
                message: "Access changed",
                request_id: "people-conflict",
              },
            },
            409,
          );
        }
        assert.equal(body.expected_revision, state.revision);
        state.grants = body.grants;
        state.revision++;
      }
      return reply(snapshot(item, url.searchParams.get("user_id")));
    }
    if (/\/(members|groups)$/.test(path))
      throw new Error(`Unexpected full governance request: ${path}`);
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) return route.abort();
    return route.fallback();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message));
  const dictionary = dictionaries[locale];
  const p = (key) => dictionary[`resourcePeople.${key}`];
  const s = (key) => dictionary[`settings.${key}`];
  const f = (key) => dictionary[`settings.folderPermissions.${key}`];
  await page.goto(`${base}/settings?scope=spaces&section=resources&targetSpace=${space.id}`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  const content = page.locator('[data-slot="settings-content"]');
  async function open(item = resource) {
    const trigger = content
      .getByText(item.name, { exact: true })
      .locator("xpath=../..")
      .getByRole("button", { name: s("viewAccess"), exact: true });
    await trigger.click();
    const dialog = page
      .getByRole("dialog")
      .filter({ has: page.getByRole("heading", { name: item.name, exact: true }) });
    await dialog.getByRole("tab", { name: p("tab"), exact: true }).waitFor();
    if (!state.deniedPeople) await dialog.locator('[data-person-id="reader"]').waitFor();
    return { dialog, trigger };
  }
  async function choose(dialog, label, value) {
    await dialog.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: value, exact: true }).click();
  }
  async function adjust(dialog, ids = ["reader", "analyst"]) {
    for (const id of ids)
      await dialog.locator(`[data-person-id="${id}"]`).getByRole("checkbox").check();
    await dialog
      .getByRole("button", { name: p("adjust"), exact: true })
      .first()
      .click();
    const bulk = page
      .getByRole("dialog")
      .filter({ has: page.getByRole("heading", { name: p("bulkTitle"), exact: true }) });
    await bulk.waitFor();
    return bulk;
  }
  async function save(dialog) {
    const pending = page.waitForResponse(
      (response) => response.request().method() === "PUT" && response.url().endsWith("/access"),
    );
    await dialog.getByRole("button", { name: s("saveAccess"), exact: true }).click();
    return pending;
  }
  async function capture(name) {
    const path = `/tmp/resource-people-${name}.png`;
    await page.screenshot({ path, animations: "disabled" });
    screenshots.push(path);
  }
  return {
    context,
    page,
    content,
    state,
    calls,
    dictionary,
    p,
    s,
    f,
    open,
    choose,
    adjust,
    save,
    capture,
  };
}

try {
  const desktop = await setup();
  let { dialog, trigger } = await desktop.open();
  assert.equal(
    await dialog
      .getByRole("tab", { name: desktop.p("tab"), exact: true })
      .getAttribute("aria-selected"),
    "true",
  );
  assert.equal(
    await dialog.locator('[data-person-id="owner"]').getByRole("checkbox").isDisabled(),
    true,
  );
  assert.equal(
    await dialog
      .locator('[data-person-id="reader"] [data-person-action="view"]')
      .getAttribute("data-allowed"),
    "true",
  );
  assert.equal(
    await dialog
      .locator('[data-person-id="reader"] [data-person-action="export"]')
      .getAttribute("data-allowed"),
    "true",
  );
  assert.ok((await dialog.locator('[data-person-id="reader"]').innerText()).includes("分析组"));
  let bulk = await desktop.adjust(dialog);
  await desktop.choose(bulk, desktop.f("presetLabel"), desktop.p("editable"));
  assert.equal(
    await bulk.getByRole("combobox", { name: desktop.s("action.export"), exact: true }).innerText(),
    desktop.p("keep"),
  );
  await bulk.getByRole("button", { name: desktop.p("apply"), exact: true }).click();
  await dialog.locator('[data-draft-person-id="analyst"]').waitFor();
  assert.equal(
    desktop.calls.filter((call) => call.method === "PUT").length,
    0,
    "Apply only changes local draft",
  );
  assert.equal(
    await dialog
      .locator('[data-person-id="reader"] [data-person-action="export"]')
      .getAttribute("data-allowed"),
    "true",
    "Actual matrix stays saved until save",
  );
  desktop.state.freshExportDenied = true;
  const peopleReads = desktop.calls.filter((call) => call.path.endsWith("/people")).length;

  const nextUpload = await captureDownloadUploads(desktop.page.context());
  const uploaded = nextUpload();
  await dialog.getByRole("button", { name: desktop.p("exportCsv"), exact: true }).click();
  const csv = (await uploaded).text;
  assert.ok(
    desktop.calls.filter((call) => call.path.endsWith("/people")).length > peopleReads,
    "CSV performs fresh effective read",
  );
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("'=分析人员"), "CSV neutralizes formula-like names");
  const readerRow = csv.split("\r\n").find((line) => line.includes(",reader,"));
  assert.ok(readerRow, "CSV includes stable person ID");
  assert.equal(
    readerRow.split(",")[11],
    desktop.p("no"),
    "CSV export permission comes from fresh saved access, not draft",
  );
  assert.equal((await desktop.save(dialog)).status(), 200);
  await dialog.locator('[data-draft-person-id="analyst"]').waitFor({ state: "hidden" });
  assert.ok(
    desktop.state.grants.some(
      (grant) => grant.subject_type === "group" && grant.subject_id === "analysts",
    ),
    "Bulk keeps group grants",
  );
  assert.ok(
    desktop.state.grants
      .find((grant) => grant.subject_id === "reader" && grant.effect === "allow")
      .actions.includes("export"),
    "Editable preset retains independent existing export rule",
  );
  assert.ok(
    !desktop.state.grants
      .find((grant) => grant.subject_id === "analyst" && grant.effect === "allow")
      .actions.includes("export"),
    "Editable preset does not grant export",
  );
  await dialog.locator('[data-person-id="reader"]').getByRole("checkbox").check();
  await dialog.getByRole("button", { name: desktop.p("removeDirect"), exact: true }).click();
  const removing = desktop.page.getByRole("dialog").filter({
    has: desktop.page.getByRole("heading", { name: desktop.p("removeDirectTitle"), exact: true }),
  });
  await removing
    .getByRole("button", { name: desktop.p("removeDirectConfirm"), exact: true })
    .click();
  assert.equal((await desktop.save(dialog)).status(), 200);
  assert.ok(
    !desktop.state.grants.some(
      (grant) => grant.subject_type === "user" && grant.subject_id === "reader",
    ),
  );
  assert.ok(desktop.state.grants.some((grant) => grant.subject_type === "group"));
  await dialog
    .locator('[data-person-id="reader"] [data-person-action="view"][data-allowed="true"]')
    .waitFor();
  await desktop.capture("desktop");
  await desktop.page.keyboard.press("Escape");
  await desktop.page.waitForFunction(
    (element) => document.activeElement === element,
    await trigger.elementHandle(),
  );
  ({ dialog } = await desktop.open(folder));
  await dialog
    .locator('[data-person-id="reader"] [data-person-action="export"][data-allowed="unsupported"]')
    .waitFor();
  await desktop.page.keyboard.press("Escape");
  await desktop.context.close();

  const conflict = await setup({ conflict: true });
  ({ dialog } = await conflict.open());
  bulk = await conflict.adjust(dialog, ["reader"]);
  await conflict.choose(bulk, conflict.s("action.view"), conflict.p("deny"));
  await bulk.getByRole("button", { name: conflict.p("apply"), exact: true }).click();
  assert.equal((await conflict.save(dialog)).status(), 409);
  await dialog.getByText(conflict.s("accessConflict"), { exact: true }).waitFor();
  assert.equal(
    await dialog.locator('[data-person-id="reader"]').getByRole("checkbox").isChecked(),
    true,
  );
  await dialog.locator('[data-draft-person-id="reader"]').waitFor();
  assert.equal(
    await dialog.getByRole("button", { name: conflict.s("saveAccess"), exact: true }).isDisabled(),
    true,
  );
  assert.equal(
    conflict.calls.filter((call) => call.method === "PUT").length,
    1,
    "Conflict must not retry with a new revision",
  );
  await dialog.getByRole("button", { name: conflict.s("reloadAccess"), exact: true }).click();
  await dialog.locator('[data-draft-person-id="reader"]').waitFor({ state: "hidden" });
  await conflict.context.close();

  const protectedFixture = await setup({ protectedRules: true });
  ({ dialog } = await protectedFixture.open());
  bulk = await protectedFixture.adjust(dialog, ["reader"]);
  await protectedFixture.choose(
    bulk,
    protectedFixture.s("action.view"),
    protectedFixture.p("deny"),
  );
  await bulk.getByRole("button", { name: protectedFixture.p("apply"), exact: true }).click();
  await bulk.getByText(protectedFixture.p("protectedRules"), { exact: true }).waitFor();
  assert.equal(protectedFixture.calls.filter((call) => call.method === "PUT").length, 0);
  assert.equal(protectedFixture.state.grants.length, initialGrants.length);
  await protectedFixture.context.close();

  const denied = await setup({ deniedPeople: true });
  ({ dialog } = await denied.open());
  await dialog.getByText("People access revoked", { exact: false }).waitFor();
  assert.equal(await dialog.locator("[data-person-id]").count(), 0);
  assert.equal(
    await dialog.getByRole("button", { name: denied.s("saveAccess"), exact: true }).isDisabled(),
    true,
  );
  assert.equal(
    await dialog.getByRole("button", { name: denied.p("exportCsv"), exact: true }).isDisabled(),
    true,
  );
  assert.equal(denied.calls.filter((call) => /\/(members|groups)$/.test(call.path)).length, 0);
  await denied.context.close();

  for (const locale of locales) {
    const mobile = await setup({ locale, mobile: true });
    ({ dialog } = await mobile.open());
    const box = await dialog.boundingBox();
    assert.ok(
      box && box.x >= 0 && box.width <= 390 && box.y >= 0 && box.y + box.height <= 845,
      locale,
    );
    assert.ok(
      await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      locale,
    );
    const saveBox = await dialog
      .getByRole("button", { name: mobile.s("saveAccess"), exact: true })
      .boundingBox();
    assert.ok(
      saveBox && saveBox.y >= 0 && saveBox.y + saveBox.height <= 844,
      `${locale}: fixed Save is visible`,
    );
    assert.ok(!(await dialog.innerText()).includes("resourcePeople."), locale);
    const rowTrigger = dialog
      .locator('[data-person-id="reader"]')
      .getByRole("button", { name: mobile.p("adjust"), exact: true });
    await rowTrigger.click();
    bulk = mobile.page.getByRole("dialog").filter({
      has: mobile.page.getByRole("heading", { name: mobile.p("bulkTitle"), exact: true }),
    });
    const applyBox = await bulk
      .getByRole("button", { name: mobile.p("apply"), exact: true })
      .boundingBox();
    assert.ok(
      applyBox && applyBox.y >= 0 && applyBox.y + applyBox.height <= 844,
      `${locale}: fixed Apply is visible`,
    );
    assert.ok(!(await bulk.innerText()).includes("resourcePeople."), locale);
    await mobile.page.keyboard.press("Escape");
    await mobile.page.waitForFunction(
      (element) => document.activeElement === element,
      await rowTrigger.elementHandle(),
    );
    if (locale === "zh-CN") await mobile.capture("mobile");
    await dialog.getByRole("button", { name: mobile.p("next"), exact: true }).click();
    assert.equal(
      await dialog.locator("[data-person-id]").count(),
      5,
      "Client pagination keeps complete server list",
    );
    await dialog.getByRole("button", { name: mobile.p("previous"), exact: true }).click();
    await dialog.getByRole("textbox", { name: mobile.p("search"), exact: true }).fill("报表读者");
    assert.equal(
      await dialog.locator("[data-person-id]").count(),
      1,
      "Person search filters only the current resource people",
    );
    await mobile.context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({ passed: true, locales, screenshots, pageErrors: 0, realWrites: 0 }, null, 2),
  );
} finally {
  await browser.close();
}
