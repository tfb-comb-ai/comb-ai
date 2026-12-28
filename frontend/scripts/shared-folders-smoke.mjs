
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
const capabilities = [
  "space.manage",
  "folders.manage",
  "folders.view",
  "folders.edit",
  "folders.create",
  "folders.delete",
  "tables.view",
  "tables.create",
  "tables.edit",
  "datasets.view",
  "models.view",
  "workflows.view",
  "workflows.create",
  "workflows.edit",
  "workflows.run",
  "workflows.delete",
  "workflows.publish",
  "workflows.schedule",
  "workflows.copy",
  "workflows.export",
  "workflows.manage",
  "reports.view",
  "reports.edit",
  "reports.publish",
  "access.manage",
  "roles.manage",
  "domains.manage",
];
const actions = [
  "view",
  "edit",
  "delete",
  "manage",
  "run",
  "schedule",
  "publish",
  "copy",
  "export",
];
const timestamp = "2026-10-05T00:00:00Z";
const browser = await chromium.launch();
const errors = [],
  screenshots = [];

async function setup({ locale = "zh-CN", mobile = false } = {}) {
  const context = await browser.newContext({
    locale,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  await installVisualFixtures(context);
  await context.addInitScript(
    ({ locale }) => {
      if (!localStorage.getItem("shuzi.space")) localStorage.setItem("shuzi.space", "team");
      localStorage.setItem("shuzi.locale.guest", locale);
      localStorage.setItem("shuzi.design-theme", "minimal");
      localStorage.setItem("shuzi.color-mode", "light");
    },
    { locale },
  );
  const spaces = [
    { id: "team", name: "协作团队", kind: "team" },
    { id: "personal", name: "我的独立空间", kind: "personal" },
  ].map((space) => ({
    ...space,
    tenant_id: "default",
    owner_id: "visual-review",
    archived: false,
    permissions: capabilities,
    member_count: 1,
    resource_count: 5,
  }));
  const makeFolder = (id, name, space_id, parent_id = null) => ({
    id,
    name,
    space_id,
    parent_id,
    kind: "folder",
    path: "/" + name,
    revision: 1,
    latest_version: 0,
    published_version: null,
    created_by: "visual-review",
    updated_by: "visual-review",
    created_at: timestamp,
    updated_at: timestamp,
    deleted_at: null,
    expires_at: null,
    trash_root_id: null,
  });
  const folders = [
    makeFolder("team-folder", "共享业务目录", "team"),
    makeFolder("team-destination", "目标目录", "team"),
    makeFolder("team-readonly", "只读目录", "team"),
    makeFolder("team-orphan", "独立可见子目录", "team", "hidden-folder"),
    makeFolder("personal-folder", "个人私有目录", "personal"),
  ];
  const flows = [
    { id: "team-flow", name: "团队工作流", space_id: "team", folder_id: "team-folder" },
    { id: "personal-flow", name: "个人工作流", space_id: "personal", folder_id: "personal-folder" },
    { id: "platform-flow", name: "平台专用工作流", space_id: null, folder_id: null },
    { id: "orphan-flow", name: "独立授权工作流", space_id: "team", folder_id: "hidden-folder" },
  ].map((flow) => ({
    ...flow,
    description: "目录验收",
    enabled: false,
    schedule: null,
    error_handlers: [],
    published_version: null,
    updated_at: timestamp,
  }));
  const table = {
    id: "team-table",
    name: "团队数据资源",
    space_id: "team",
    folder_id: "team-folder",
    columns: [{ column: "id", type: "string", nullable: false }],
    primary_key: ["id"],
  };
  const report = {
    ...makeFolder("team-report", "团队图表", "team", "team-folder"),
    kind: "graphic",
    latest_version: 1,
    published_version: 1,
    tool: "graphic",
  };
  const calls = [];
  const resources = (spaceId) => [
    ...folders
      .filter((folder) => folder.space_id === spaceId)
      .map((folder) => ({
        kind: "folder",
        id: folder.id,
        name: folder.name,
        space_id: spaceId,
        parent_id: folder.parent_id,
        parent_kind: folder.parent_id ? "folder" : null,
        inherit: true,
        shared: false,
        platform_required_actions: [],
        permissions:
          folder.id === "team-readonly" ? ["view"] : ["view", "edit", "delete", "manage"],
      })),
    ...flows
      .filter((flow) => flow.space_id === spaceId)
      .map((flow) => ({
        kind: "workflow",
        id: flow.id,
        name: flow.name,
        space_id: spaceId,
        parent_id: flow.folder_id,
        parent_kind: flow.folder_id ? "folder" : null,
        inherit: true,
        shared: false,
        platform_required_actions: ["run", "schedule", "publish"],
        permissions: actions,
      })),
    ...(spaceId === "team"
      ? [
          {
            kind: "table",
            id: table.id,
            name: table.name,
            space_id: spaceId,
            parent_id: table.folder_id,
            parent_kind: "folder",
            inherit: true,
            permissions: ["view", "edit", "delete", "manage"],
          },
          {
            kind: "report",
            id: report.id,
            name: report.name,
            space_id: spaceId,
            parent_id: report.parent_id,
            parent_kind: "folder",
            inherit: true,
            permissions: ["view", "edit", "delete", "manage"],
          },
        ]
      : []),
  ];
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace("/api/v1", "");
    const method = request.method();
    calls.push({ path, method, body: request.postData() });
    const reply = (json, status = 200) => route.fulfill({ json, status });
    if (path === "/spaces") return reply(spaces);
    if (path === "/spaces/capabilities") return reply({ can_create_team: true });
    if (path === "/users/me/preferences") return reply({ locale: null });
    const match = path.match(/^\/spaces\/(team|personal)(\/.*)?$/);
    if (match) {
      const [, spaceId, suffix = ""] = match;
      if (!suffix) return reply(spaces.find((space) => space.id === spaceId));
      if (suffix === "/resources") return reply({ items: resources(spaceId) });
      if (suffix === "/permission-catalog")
        return reply({
          capabilities: [],
          resource_actions: {
            workflow: actions,
            folder: ["view", "edit", "delete", "manage"],
            report: actions,
            table: actions,
            model: actions,
            collection: actions,
          },
        });
      const workflowAccess = suffix.match(/^\/resources\/workflow\/([^/]+)\/access$/);
      if (workflowAccess) {
        const resource = resources(spaceId).find(
          (item) => item.kind === "workflow" && item.id === decodeURIComponent(workflowAccess[1]),
        );
        if (!resource) return reply({ message: "Not found" }, 404);
        return reply({
          kind: "workflow",
          resource_id: resource.id,
          space_id: spaceId,
          inherit: true,
          grants: [],
          inherited_grants: [],
          allowed_actions: resource.permissions,
          grant_subjects: [{ subject_type: "user", subject_id: "visual-review", name: "设计验收" }],
          grantable_actions: actions,
          grantable_actions_by_scope: {
            self: actions,
            self_and_descendants: actions,
            descendants: actions,
          },
          platform_required_actions: [],
          revision: 1,
          explanation: [],
        });
      }
      const workflowPeople = suffix.match(/^\/resources\/workflow\/([^/]+)\/people$/);
      if (workflowPeople) {
        const id = decodeURIComponent(workflowPeople[1]);
        return reply({
          kind: "workflow",
          resource_id: id,
          space_id: spaceId,
          revision: 1,
          items: [
            {
              user_id: "visual-review",
              display_name: "设计验收",
              is_owner: true,
              allowed_actions: actions,
              explanation: [],
            },
          ],
          total: 1,
        });
      }
      if (["/domains", "/roles", "/groups", "/members"].includes(suffix)) return reply([]);
      if (suffix === "/files/folders")
        return reply(folders.filter((folder) => folder.space_id === spaceId));
      if (suffix === "/files" && method === "GET") {
        const parent = url.searchParams.get("parent_id"),
          search = url.searchParams.get("search");
        const items = [...folders, report].filter(
          (item) =>
            item.space_id === spaceId &&
            (search
              ? item.name.includes(search)
              : item.parent_id === parent || (!parent && item.parent_id === "hidden-folder")),
        );
        return reply({ items, total: items.length, offset: 0, limit: 50 });
      }
      if (suffix === "/files" && method === "POST") {
        const body = request.postDataJSON();
        const created = {
          ...makeFolder("new-folder", body.name, spaceId, body.parent_id),
          ...body,
        };
        folders.push(created);
        return reply({ ...created, document: null }, 201);
      }
    }
    if (path === "/flows" && method === "GET") return reply(flows);
    if (/^\/flows\/[^/]+\/draft$/.test(path))
      return reply({
        nodes: [
          { id: "start", kind: "start", label: "开始", config: {}, position: { x: 100, y: 80 } },
          { id: "end", kind: "end", label: "结束", config: {}, position: { x: 100, y: 340 } },
        ],
        edges: [],
      });
    if (path === "/flows/import" && method === "POST") {
      const body = request.postData();
      const field = (name) => body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]+)`))?.[1];
      const created = {
        ...flows[0],
        id: field("workflow_id"),
        name: field("name"),
        space_id: field("space_id") ?? null,
        folder_id: field("folder_id") ?? null,
      };
      flows.push(created);
      return reply(created, 201);
    }
    if (/^\/flows\/[^/]+$/.test(path)) {
      const id = path.split("/").at(-1);
      if (method === "PUT") {
        const previous = flows.find((flow) => flow.id === id);
        const saved = { ...flows[0], ...previous, ...request.postDataJSON(), id };
        if (previous) Object.assign(previous, saved);
        else flows.push(saved);
        return reply(saved);
      }
      if (method === "GET") return reply(flows.find((flow) => flow.id === id));
    }
    if (path === "/datasets") return reply([table]);
    if (path === "/data-factory/metadata") return reply([]);
    if (
      [
        "/dataset-collections",
        "/dataset-collections/status",
        "/dataset-collections/binding-candidates",
        "/semantic-models",
      ].includes(path)
    )
      return reply([]);
    return route.fallback();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on("pageerror", (error) => errors.push(error.message));
  return { context, page, folders, flows, calls };
}

try {
  const { context, page, flows, calls } = await setup();
  for (const [route, content] of [
    ["/workflows", "团队工作流"],
    ["/data-factory", "团队数据资源"],
    ["/reports", "团队图表"],
  ]) {
    await page.goto(`${base}${route}?folder=team-folder`);
    const tree = page.locator('nav[data-space-id="team"]');
    await tree.locator('[data-folder-id="team-folder"]').waitFor();
    await tree.locator('[data-folder-id="team-orphan"]').waitFor();
    assert.equal(await tree.locator('[data-folder-id="personal-folder"]').count(), 0);
    await page.getByText(content, { exact: true }).first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (route === "/workflows") {
      const screenshot = "/tmp/shared-folders-workflow-desktop.png";
      await page.screenshot({ path: screenshot, fullPage: true, animations: "disabled" });
      screenshots.push(screenshot);
    }
  }
  await page.goto(`${base}/settings?scope=spaces&section=folders-domains&targetSpace=team`);
  await page.locator('[data-folder-id="team-folder"]').click();
  await page.locator('[data-folder-child="team-flow"]').waitFor();
  await page.locator('[data-folder-child="team-table"]').waitFor();
  await page.locator('[data-folder-child="team-report"]').waitFor();
  await page
    .locator('[data-folder-child="team-flow"]')
    .getByRole("button", { name: dictionaries["zh-CN"]["settings.viewAccess"], exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("tab", { name: dictionaries["zh-CN"]["resourcePeople.advancedTab"], exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByText(dictionaries["zh-CN"]["settings.folderPermissions.directRules"], { exact: true })
    .waitFor();
  await page.keyboard.press("Escape");

  await page.goto(`${base}/workflows?folder=team-folder`);


  await page
    .locator('main tr[data-workflow-id="team-flow"] [data-resource-menu-kind="workflow"]')
    .click();
  await page.getByRole("menu").waitFor();
  assert.equal(
    await page
      .getByRole("menuitem", { name: dictionaries["zh-CN"]["workflowFolders.move"], exact: true })
      .count(),
    0,
  );
  await page.keyboard.press("Escape");



  await page.goto(`${base}/workflows?folder=team-readonly`);
  await assert.doesNotReject(() => page.locator('[data-folder-id="team-readonly"]').waitFor());

  await page.evaluate(() =>
    [localStorage, sessionStorage].forEach((s) => s.setItem("shuzi.space", "personal")),
  );
  await page.goto(`${base}/workflows?folder=personal-folder`);
  const personalTree = page.locator('nav[data-space-id="personal"]');
  await personalTree.locator('[data-folder-id="personal-folder"]').waitFor();
  await page.getByText("个人工作流", { exact: true }).first().waitFor();
  assert.equal(await page.getByText("团队工作流", { exact: true }).count(), 0);
  assert.equal(await page.getByText("平台专用工作流", { exact: true }).count(), 0);
  assert.equal(await personalTree.locator('[data-folder-id="team-folder"]').count(), 0);
  await page.goto(`${base}/workflows/edit?id=team-flow`);
  await page.locator('a[href="/workflows?space=team&folder=team-folder"]').click();
  await page.waitForURL("**/workflows?space=team&folder=team-folder");
  await page.locator('nav[data-space-id="team"]').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.space")), "team");
  await page.locator('[data-workflow-id="team-flow"]').waitFor();
  assert.ok(
    calls.filter((call) => call.method === "PUT").every((call) => call.path.startsWith("/flows/")),
  );
  await context.close();

  for (const locale of locales) {
    const { context, page } = await setup({ locale, mobile: true });
    await page.goto(`${base}/workflows?folder=team-folder`);
    await page.locator("[data-workflow-tree-toggle]").click();
    await page.locator('nav[data-space-id="team"] [data-folder-id="team-folder"]').waitFor();
    const workspace = page.locator('[data-slot="workflow-folders"]');
    await workspace.waitFor();
    const text = await workspace.innerText();
    assert.ok(!/workflowFolders\.|settings\.folderPermissions\./.test(text), locale);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      locale,
    );
    if (locale === "zh-CN") {
      await workspace.locator("[data-workflow-tree-toggle]").click();
      const screenshot = "/tmp/shared-folders-workflow-mobile-list.png";
      await page.screenshot({ path: screenshot, animations: "disabled" });
      screenshots.push(screenshot);
    }

    const menu = page
      .locator('[data-workflow-id="team-flow"] [data-resource-menu-kind="workflow"]')
      .first();
    const menuBounds = await menu.boundingBox();
    assert.ok(menuBounds && menuBounds.width >= 44 && menuBounds.height >= 44, locale);
    await menu.click();
    await page.getByRole("menu").waitFor();
    assert.equal(
      await page
        .getByRole("menuitem", { name: dictionaries[locale]["workflowFolders.move"], exact: true })
        .count(),
      0,
      locale,
    );
    await page.keyboard.press("Escape");
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({ passed: true, locales, screenshots, pageErrors: 0, realWrites: 0 }, null, 2),
  );
} finally {
  await browser.close();
}
