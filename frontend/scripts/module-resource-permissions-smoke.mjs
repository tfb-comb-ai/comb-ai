
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";
import { createCodeFixture, reportIdOf } from "./code-fixtures.mjs";
import { captureDownloadUploads } from "./download-center-capture.mjs";

const base = process.env.SHOT_BASE ?? "http://localhost:5173";
const dictionary = JSON.parse(
  await readFile(new URL("../i18n/locales/zh-CN/common.json", import.meta.url), "utf8"),
);
const host = JSON.parse(
  await readFile(new URL("../i18n/locales/zh-CN/host.json", import.meta.url), "utf8"),
);
const manage =
  dictionary["resourcePeople.managePermissions"] ??
  dictionary.resourcePeople?.managePermissions ??
  "resourcePeople.managePermissions";
const sharing =
  dictionary["resourcePeople.crossSpaceSharing"] ?? dictionary.resourcePeople?.crossSpaceSharing;
const timestamp = "2026-10-05T00:00:00Z";
const space = {
  id: "module-acl",
  name: "独立授权团队",
  tenant_id: "default",
  owner_id: "other-owner",
  kind: "team",
  archived: false,
  member_count: 2,
  resource_count: 8,
  permissions: ["reports.view", "tables.view", "workflows.view", "folders.view"],
};


const childReport = reportIdOf(space.id, "graphic", "visible-child-report");
const resource = (kind, id, permissions, parent_id = null) => ({
  kind,
  id,
  name: id,
  space_id: space.id,
  parent_id,
  parent_kind: parent_id ? "folder" : null,
  permissions,
  inherit: true,
  shared: false,
  platform_required_actions: [],
});
const resources = [
  resource("folder", "managed-folder", ["manage"]),
  resource("report", "managed-report", ["manage"], "invisible-parent"),
  resource("table", "managed-table", ["manage"], "invisible-parent"),
  resource("workflow", "managed-workflow", ["manage"], "invisible-parent"),
  resource("report", "draft-report", ["view", "manage"]),
  resource("report", "published-report", ["view", "share"]),
  resource("table", "export-table", ["view", "export"]),
  resource("folder", "visible-folder", ["view", "manage"]),
  resource("report", childReport, ["view", "edit"], "invisible-parent"),
  resource("table", "visible-child-table", ["view", "edit"], "invisible-parent"),
];
const library = (id, kind, parent_id = null, published_version = null) => ({
  id,
  kind,
  name: id,
  space_id: space.id,
  parent_id,
  path: "/" + id,
  revision: 1,
  latest_version: kind === "folder" ? 0 : 1,
  published_version,
  created_by: "someone",
  updated_by: "someone",
  created_at: timestamp,
  updated_at: timestamp,
  deleted_at: null,
  expires_at: null,
  trash_root_id: null,
});
const folders = [library("visible-folder", "folder")];
const reports = [
  library("draft-report", "graphic"),
  library("published-report", "graphic", null, 1),
  library(childReport, "graphic", "invisible-parent"),
];
const browser = await chromium.launch();
const errors = [];

async function setup(mobile = false, { denyExport = false } = {}) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  const code = createCodeFixture({ spaceId: space.id });
  code.resources.set("graphic/visible-child-report", {
    definition: {
      kind: "graphic",
      binding: { kind: "dataset", dataset_id: "visible-child-table", version: null },
      config: [],
    },
    name: "visible-child-report",
    version: 1,
  });
  await installVisualFixtures(context, { code });
  await context.addInitScript(() => {
    localStorage.setItem("shuzi.space", "module-acl");
    localStorage.setItem("shuzi.locale.guest", "zh-CN");
  });
  const calls = [];
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace("/api/v1", "");
    calls.push({
      path,
      method: request.method(),
      body: request.postData() ? request.postDataJSON() : null,
    });
    const reply = (json, status = 200) => route.fulfill({ json, status });
    if (path === "/auth/me")
      return reply({
        actor_id: "visual-review",
        actor_type: "user",
        role: "builder",
        tenant_id: "default",
        display_name: "资源管理员",
      });
    if (path === "/users/me/preferences") return reply({ locale: "zh-CN" });
    if (path === "/spaces") return reply([space]);
    if (path === "/spaces/capabilities") return reply({ can_create_team: false });
    if (path === `/spaces/${space.id}`) return reply(space);

    if (/^\/spaces\/[^/]+\/code(\/|$)/.test(path)) return route.fallback();
    if (path.endsWith("/resources")) return reply({ items: resources });
    if (path.endsWith("/permission-catalog"))
      return reply({
        capabilities: [],
        resource_actions: Object.fromEntries(
          ["folder", "report", "table", "model", "collection", "workflow"].map((kind) => [
            kind,
            ["view", "edit", "delete", "manage", "export", "share"],
          ]),
        ),
      });
    if (path.endsWith("/export-check"))
      return denyExport
        ? reply(
            { error: { code: "FORBIDDEN", message: "Export revoked", request_id: "fixture" } },
            403,
          )
        : route.fulfill({ status: 204 });
    if (path.endsWith("/people")) {
      const id = decodeURIComponent(path.split("/").at(-2)),
        item = resources.find((row) => row.id === id);
      assert(item, `Unknown people ACL target: ${path}`);
      return reply({
        kind: item.kind,
        resource_id: id,
        space_id: space.id,
        revision: 1,
        items: [],
        total: 0,
      });
    }
    if (path.endsWith("/access")) {
      const id = decodeURIComponent(path.split("/").at(-2)),
        item = resources.find((row) => row.id === id);
      assert(item, `Unknown ACL target: ${path}`);
      return reply({
        kind: item.kind,
        resource_id: id,
        space_id: space.id,
        inherit: true,
        grants: [],
        inherited_grants: [],
        allowed_actions: item.permissions,
        revision: 1,
        explanation: [],
        grant_subjects: [],
        grantable_actions: ["view"],
        grantable_actions_by_scope: { self: ["view"], self_and_descendants: [], descendants: [] },
      });
    }
    if (path.endsWith("/files/folders")) return reply(folders);
    if (path.endsWith("/files/name-check")) return reply({ conflict: false, suggested_name: null });
    if (path.endsWith("/files"))
      return reply({
        items: url.searchParams.get("parent_id") ? [] : [...folders, ...reports],
        total: 3,
        offset: 0,
        limit: 50,
      });
    if (
      path === "/flows" ||
      path === "/dataset-collections" ||
      path === "/dataset-collections/status" ||
      path === "/semantic-models" ||
      path === "/data-factory/metadata"
    )
      return reply([]);
    if (path === "/datasets")
      return reply([
        {
          id: "visible-child-table",
          name: "visible-child-table",
          space_id: space.id,
          folder_id: "invisible-parent",
          columns: [{ column: "id", type: "string", nullable: false }],
          primary_key: ["id"],
        },
        {
          id: "export-table",
          name: "export-table",
          space_id: space.id,
          columns: [{ column: "id", type: "string", nullable: false }],
          primary_key: ["id"],
        },
      ]);
    if (path === "/dataset-assets/visible-child-table")
      return reply({
        revision: 1,
        dataset: {
          id: "visible-child-table",
          name: "visible-child-table",
          space_id: space.id,
          folder_id: "invisible-parent",
          columns: [{ column: "id", type: "string", nullable: false }],
          primary_key: ["id"],
        },
      });
    if (path === "/dataset-assets/export-table")
      return reply({
        id: "export-table",
        name: "export-table",
        space_id: space.id,
        columns: [{ column: "id", type: "string", nullable: false }],
        primary_key: ["id"],
      });
    if (
      /\/(managed-(report|table|workflow)|invisible-parent)(\/|$)/.test(path) &&
      !path.endsWith("/access") &&
      !path.endsWith("/people")
    )
      throw new Error(`Managed-only resource content fetched: ${path}`);
    return route.fallback();
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  return { context, page, calls, code };
}

try {


  for (const [path, id, nameId, kind, resourceCode, check] of [
    [
      "/reports",
      childReport,
      "report-name",
      "graphic",
      "visible-child-report",
      (body) => assert.equal(body.name, "renamed-child"),
    ],
    [
      "/data-factory",
      "visible-child-table",
      "factory-name",
      "table",
      "visible-child-table",
      (body) => {
        assert.equal(body.definition.name, "renamed-child");
        assert.equal(
          body.definition.folder_id,
          "invisible-parent",
          "/data-factory rename must retain the actual hidden public parent",
        );
      },
    ],
  ]) {
    const { page, calls, context, code } = await setup();
    await page.goto(base + path, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.locator(`[data-resource-menu-id="${id}"]`).last().click();
    await page.getByRole("menuitem", { name: "重命名", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator(`#${nameId}`).fill("renamed-child");
    await dialog.locator('[data-slot="dialog-footer"] button').last().click();
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    const update = code.writes.find(
      (write) => write.method === "PUT" && write.kind === kind && write.code === resourceCode,
    );
    assert(update, `${path} should save the rename into the change`);
    check(update.body);
    assert(
      !calls.some(
        (call) => ["PATCH", "PUT"].includes(call.method) && !call.path.includes("/code/"),
      ),
      `${path} rename must not write outside the change`,
    );
    await context.close();
  }
  for (const [path, id] of [
    ["/reports", "managed-report"],
    ["/data-factory", "managed-table"],
    ["/workflows", "managed-workflow"],
  ]) {
    for (const mobile of [false, true]) {
      const { context, page, calls } = await setup(mobile);
      await page.goto(base + path, { waitUntil: "domcontentloaded", timeout: 60000 });
      const trigger = page.locator(`[data-resource-menu-id="${id}"]`).last();
      await trigger.waitFor({ timeout: 20000 });
      await trigger.click();
      const menu = page.getByRole("menu");
      await menu.getByRole("menuitem", { name: manage, exact: true }).click();
      await page.getByRole("dialog").waitFor();
      assert(
        calls.some(
          (call) =>
            call.path ===
            `/spaces/${space.id}/resources/${path === "/reports" ? "report" : path === "/data-factory" ? "table" : "workflow"}/${id}/access`,
        ),
      );
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.waitForFunction(
        (id) => document.activeElement?.getAttribute("data-resource-menu-id") === id,
        id,
      );
      assert(
        await trigger.evaluate((element) => document.activeElement === element),
        `${path} ACL close should restore menu trigger focus`,
      );
      await trigger.click();
      assert.equal(
        await menu
          .getByRole("menuitem", { name: "打开", exact: true })
          .getAttribute("aria-disabled"),
        "true",
        `${id} must not gain view from manage`,
      );
      await page.keyboard.press("Escape");
      assert(
        !calls.some(
          (call) =>
            /\/(managed-(report|table|workflow)|invisible-parent)(\/|$)/.test(call.path) &&
            !call.path.endsWith("/access") &&
            !call.path.endsWith("/people"),
        ),
      );
      if (mobile)
        await page
          .getByRole("button", {
            name: host[
              path === "/reports"
                ? "m_4c671f4d1253"
                : path === "/data-factory"
                  ? "m_52daa71ebc31"
                  : "m_a811d87393ee"
            ],
            exact: true,
          })
          .click();
      const treeTrigger = page.locator(
        `nav[data-space-id="${space.id}"] [data-resource-menu-id="visible-folder"]`,
      );
      await treeTrigger.click();
      await page.getByRole("menuitem", { name: manage, exact: true }).click();
      await page.getByRole("dialog").waitFor();
      assert(
        calls.some(
          (call) => call.path === `/spaces/${space.id}/resources/folder/visible-folder/access`,
        ),
        `${path} tree must target the actual public folder`,
      );
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.waitForFunction(
        () =>
          document.activeElement?.closest("nav[data-space-id]") !== null &&
          document.activeElement?.getAttribute("data-resource-menu-id") === "visible-folder",
      );
      assert(await treeTrigger.evaluate((element) => document.activeElement === element));
      await context.close();
    }
  }
  {
    const { page, context } = await setup();
    await page.goto(base + "/reports", { waitUntil: "domcontentloaded", timeout: 60000 });
    for (const layout of ["list", "grid"]) {
      if (layout === "grid")
        await page.getByRole("button", { name: host.m_7904ff565aaa, exact: true }).click();
      await page.locator('[data-resource-menu-id="draft-report"]').last().click();
      assert.notEqual(
        await page
          .getByRole("menuitem", { name: manage, exact: true })
          .getAttribute("aria-disabled"),
        "true",
        "Draft resource manage must not require publication or space.manage",
      );
      assert.equal(
        await page
          .getByRole("menuitem", { name: sharing, exact: true })
          .getAttribute("aria-disabled"),
        "true",
        "Draft cannot be shared across spaces",
      );
      await page.keyboard.press("Escape");
      await page.locator('[data-resource-menu-id="published-report"]').last().click();
      assert.notEqual(
        await page
          .getByRole("menuitem", { name: sharing, exact: true })
          .getAttribute("aria-disabled"),
        "true",
        "Actual report.share permits published sharing without space.manage",
      );
      assert.equal(
        await page
          .getByRole("menuitem", { name: manage, exact: true })
          .getAttribute("aria-disabled"),
        "true",
        "share must not imply manage",
      );
      await page.keyboard.press("Escape");
    }
    await context.close();
  }
  for (const denyExport of [false, true]) {
    const { page, calls, context } = await setup(false, { denyExport });
    await page.goto(base + "/data-factory", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page
      .getByRole("row")
      .filter({ has: page.getByRole("button", { name: "export-table", exact: true }) })
      .getByRole("checkbox")
      .click();
    const checked = page.waitForResponse((response) =>
      response.url().endsWith(`/spaces/${space.id}/resources/table/export-table/export-check`),
    );

    const downloaded = denyExport ? null : (await captureDownloadUploads(context))();
    await page.getByRole("button", { name: new RegExp(host.m_d2fcdde81f06) }).click();
    assert.equal((await checked).status(), denyExport ? 403 : 204);
    if (downloaded) await downloaded;
    else await page.getByText("Export revoked", { exact: false }).waitFor();
    const checkedIndex = calls.findIndex((call) => call.path.endsWith("/export-check"));
    const definitionIndex = calls.findIndex((call) => call.path === "/dataset-assets/export-table");
    assert(checkedIndex >= 0);
    assert(
      denyExport ? definitionIndex === -1 : definitionIndex > checkedIndex,
      "Revoked export cannot fetch definitions or create a JSON download",
    );
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    "Module permissions: manage-only metadata, draft/share separation, tree/list/cards/mobile focus, rename into the change (table keeps its hidden parent) and live JSON export authorization passed.",
  );
} finally {
  await browser.close();
}
