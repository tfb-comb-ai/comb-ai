
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const dictionaries = Object.fromEntries(
  await Promise.all(
    ["zh-CN", "en", "ja", "ko", "de", "fr", "es", "pt-BR"].map(async (locale) => [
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
const permissions = [
  "space.manage",
  "members.manage",
  "roles.manage",
  "groups.manage",
  "access.manage",
  "connections.create",
  "connections.use",
  "connections.share",
];
const spaces = ["work-a", "target-b", "source-c"].map((id) => ({
  id,
  name: id,
  kind: "team",
  owner_id: "visual-review",
  archived: false,
  role: "owner",
  can_manage: true,
  tenant_id: "default",
  permissions,
  member_count: 2,
  resource_count: 2,
}));
const resource = {
  id: "flow-a",
  kind: "workflow",
  name: "年度估值流程",
  space_id: "target-b",
  inherit: true,
  shared: false,
  permissions: ["view", "edit", "manage"],
  platform_required_actions: [],
};
const connectionResource = {
  ...resource,
  id: "warehouse-a",
  kind: "connection",
  name: "估值数据仓库",
  permissions: ["view", "use", "preview", "edit", "delete", "share", "manage"],
};
const explanation = ["view", "edit", "manage"].map((action) => ({
  action,
  allowed: true,
  platform_allowed: true,
  operation_allowed: true,
  data_allowed: true,
  sources: [{ kind: "owner" }],
}));
const members = [
  {
    user_id: "visual-review",
    display_name: "设计验收",
    is_owner: true,
    actions: permissions,
    role_ids: [],
    group_ids: [],
    legacy_actions: [],
  },
  {
    user_id: "reader",
    display_name: "分析师",
    actions: ["workflows.view"],
    role_ids: [],
    group_ids: [],
    legacy_actions: [],
  },
];
const references = [
  {
    id: "local-ref",
    connection_id: "warehouse-a",
    name: "估值数据仓库",
    kind: "postgresql",
    shared: false,
    source_space_id: "target-b",
    tables: [{ name: "valuations", schema_name: "public", preview: true }],
  },
  {
    id: "shared-ref",
    connection_id: "remote-warehouse",
    name: "共享分析仓库",
    kind: "postgresql",
    shared: true,
    source_space_id: "source-c",
    tables: [{ name: "totals", schema_name: "public", preview: true }],
  },
];

async function setup({
  locale = "zh-CN",
  mobile = false,
  role = "admin",
  theme = "minimal",
  mode = "light",
} = {}) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    locale,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  await installVisualFixtures(context);
  await context.addInitScript(
    ({ locale, theme, mode }) => {
      localStorage.setItem("shuzi.space", "work-a");
      localStorage.setItem("shuzi.locale.guest", locale);
      localStorage.setItem("shuzi.design-theme", theme);
      localStorage.setItem("shuzi.color-mode", mode);
    },
    { locale, theme, mode },
  );
  const calls = [];
  let revision = 1;
  let conflicts = 0;
  const access = () => ({
    allowed_actions: ["view", "edit", "manage"],
    explanation,
    grants: [],
    inherit: true,
    kind: "workflow",
    resource_id: "flow-a",
    revision,
    space_id: "target-b",
    platform_required_actions: [],
  });
  const group = {
    id: "variables-a",
    name: "估值运行参数",
    description: "用于年度资产估值的默认参数。",
    scope: "space",
    space_id: "target-b",
    editable: true,
  };
  let variables = [
    {
      id: "variable-a",
      name: "curr_scenario",
      label_zh: "当前场景",
      label_en: "Current scenario",
      type: "text",
      value: "Forecast",
      group_id: group.id,
      scope: "space",
      space_id: "target-b",
    },
  ];
  await context.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace("/api/v1", "");
    const method = req.method();
    const body = req.postData() ? req.postDataJSON() : undefined;
    calls.push({ path, method, body });
    let data;
    if (path === "/auth/me")
      data = {
        actor_id: "visual-review",
        display_name: "设计验收",
        actor_type: "user",
        role,
        tenant_id: "default",
      };
    else if (path === "/users/me/preferences") data = { locale };
    else if (path === "/spaces") data = spaces;
    else if (path === "/spaces/capabilities") data = { can_create_team: true };
    else if (path === "/spaces/target-b/resources/workflow/flow-a/access") {
      if (method === "PUT" && conflicts++ === 0) {
        revision++;
        return route.fulfill({
          status: 409,
          json: {
            error: {
              code: "REVISION_CONFLICT",
              message: "Access changed",
              request_id: "fixture-conflict",
            },
          },
        });
      }
      if (method === "PUT") revision++;
      data = access();
    } else if (path.endsWith("/permission-catalog"))
      data = {
        capabilities: [],
        resource_actions: {
          workflow: ["view", "edit", "manage"],
          connection: ["view", "use", "preview", "edit", "delete", "share", "manage"],
        },
      };
    else if (path.endsWith("/resources"))
      data = { counts: { workflow: 1, connection: 1 }, items: [resource, connectionResource] };
    else if (
      path.endsWith("/members/reader/access") ||
      path.endsWith("/members/visual-review/access")
    )
      data = {
        user_id: "reader",
        display_name: "分析师",
        actions: ["workflows.view"],
        role_ids: [],
        group_ids: [],
        resources: [{ ...resource, explanation }],
      };
    else if (path.endsWith("/members")) data = members;
    else if (path.endsWith("/people")) data = members;
    else if (path.endsWith("/roles") || (path.endsWith("/groups") && path.startsWith("/spaces/")))
      data = [];
    else if (path === "/spaces/target-b/connections") data = references;
    else if (path.endsWith("/preview"))
      data = {
        table: { name: "valuations", schema_name: "public", kind: "table" },
        columns: [{ name: "amount", type: "decimal" }],
        sample: [{ amount: "1234567890.12" }],
        total_rows: 1,
        truncated: false,
      };
    else if (path === "/connections")
      data = [
        {
          spec: {
            id: "warehouse-a",
            name: "估值数据仓库",
            kind: "postgresql",
            enabled: true,
            read_only: true,
            space_id: "target-b",
            host: "fixture",
            port: 5432,
            database: "valuations",
          },
        },
      ];
    else if (path.endsWith("/check"))
      data = {
        ok: true,
        message: "Fixture connection healthy",
        elapsed_ms: 12,
        server_version: "fixture",
      };
    else if (path === "/connections/warehouse-a/tables")
      data = [{ name: "valuations", schema_name: "public", kind: "table" }];
    else if (path === "/variables/groups") data = [group];
    else if (path === "/variables") data = variables;
    else if (path.startsWith("/variables/groups/variables-a/items/") && method === "PUT") {
      variables = [{ ...variables[0], ...body }];
      data = variables[0];
    } else return route.fallback();
    await route.fulfill({ json: data });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message));
  const content = page.locator('[data-slot="settings-content"]');
  const go = async (section) => {
    await page.goto(`${base}/settings?scope=spaces&section=${section}&targetSpace=target-b`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await content.locator('h1, h2, [data-slot="card-title"]').first().waitFor();
  };
  const capture = async (name) => {
    const path = `/tmp/settings-refinement-${name}.png`;
    await page.screenshot({ path, animations: "disabled" });
    screenshots.push(path);
  };
  return { context, page, content, go, capture, calls };
}

try {
  const zh = dictionaries["zh-CN"];
  const s = (key) => zh[`settings.${key}`];
  const desktop = await setup();
  const { page, content, go, capture, calls } = desktop;
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "外观", exact: true }).first().waitFor();
  await page.locator('[data-testid="language-switcher"]').first().waitFor();
  await page.goto(base + "/settings?scope=spaces");
  await content.getByRole("heading", { name: s("mySpaces"), exact: true }).waitFor();
  const navigationSearch = page.getByRole("textbox", { name: s("searchSettings"), exact: true });
  await navigationSearch.fill(s("mySpaces"));
  await page.locator('[data-settings-section="overview"]').waitFor();
  await navigationSearch.clear();
  assert.equal(
    await page
      .locator('[data-settings-section="appearance"], [data-settings-section="language"]')
      .count(),
    0,
  );
  await capture("overview-desktop");
  await go("resources");
  const trigger = content
    .getByRole("button", { name: s("viewAccess"), exact: true, includeHidden: true })
    .first();
  const before = await trigger.boundingBox();
  await trigger.click();
  let dialog = page.getByRole("dialog");

  await dialog.getByRole("tab", { name: zh["resourcePeople.advancedTab"] }).click();
  await dialog
    .getByRole("checkbox", { name: new RegExp(s("folderPermissions.inheritParent")) })
    .waitFor();
  const after = await trigger.boundingBox();
  assert.equal(Math.round(before.y), Math.round(after.y), "打开访问详情不应下移资源列表");
  await capture("access-desktop");
  const inheritance = dialog.getByRole("checkbox", {
    name: new RegExp(s("folderPermissions.inheritParent")),
  });
  await inheritance.uncheck();
  await dialog.getByRole("button", { name: s("saveAccess"), exact: true }).click();
  await dialog.getByText(s("accessConflict"), { exact: true }).waitFor();
  assert.equal(await inheritance.isChecked(), false, "冲突保留未保存草稿");
  assert.equal(
    await dialog.getByRole("button", { name: s("saveAccess"), exact: true }).isDisabled(),
    true,
  );
  await dialog.getByRole("button", { name: s("reloadAccess"), exact: true }).click();

  await page.waitForFunction(
    (label) =>
      [...document.querySelectorAll('[role="dialog"] [role="checkbox"]')]
        .find((box) => box.closest("label")?.textContent?.includes(label))
        ?.getAttribute("aria-checked") === "true",
    s("folderPermissions.inheritParent"),
  );
  await dialog.getByRole("button", { name: s("saveAccess"), exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[role="dialog"] [data-slot="alert"]'));
  assert.equal(
    calls.filter((call) => call.method === "PUT" && call.path.endsWith("/access")).at(-1).body
      .expected_revision,
    2,
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.textContent?.includes("查看访问权限"));
  await go("members");
  await content
    .getByRole("button", { name: s("viewAccess"), exact: true })
    .last()
    .click();
  await page.getByRole("dialog").getByText("年度估值流程", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await content.getByRole("button", { name: zh.edit, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: zh.save, exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await go("variables");
  await content.getByText("Forecast", { exact: true }).waitFor();
  await content.getByRole("button", { name: "编辑", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.locator("#v-value").fill("Actual");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await content.getByText("Actual", { exact: true }).waitFor();
  await content
    .getByRole("textbox", { name: s("searchVariables"), exact: true })
    .fill("absent-name");
  await content.getByText(s("noMatchingVariables"), { exact: true }).waitFor();
  await content.getByRole("textbox", { name: s("searchVariables"), exact: true }).clear();
  await capture("variables-desktop");
  await go("connections");
  await content.getByText("估值数据仓库", { exact: true }).waitFor();
  await content.getByText("共享分析仓库", { exact: true }).waitFor();
  assert.equal(await content.getByText("批准连接", { exact: true }).count(), 0);
  assert.equal(await content.locator("table").count(), 1, "配置和接收引用合为单一目录");
  await content.getByRole("button", { name: s("connections.test"), exact: true }).click();
  await page.getByText(/12 ms/).first().waitFor();
  assert.ok(
    calls.some((call) => call.path === "/connections/warehouse-a/check" && call.method === "POST"),
  );
  await capture("connections-desktop");
  const sourceActions = content.getByRole("button", {
    name: s("connections.actions") + " · 估值数据仓库",
    exact: true,
  });
  await sourceActions.click();
  await page.getByRole("menuitem", { name: s("connections.access"), exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByText("public.valuations", { exact: true }).first().waitFor();
  await dialog.getByRole("button", { name: s("connections.preview"), exact: true }).click();
  const previewDialog = page.getByRole("dialog").last();
  await previewDialog.getByText("1234567890.12", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 1);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() =>
    document.activeElement?.getAttribute("aria-label")?.startsWith("连接操作"),
  );
  const sharedRow = content.locator("tr").filter({ hasText: "共享分析仓库" });
  await sharedRow.getByRole("button", { name: s("connections.access"), exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByText(s("connections.sharedHelp"), { exact: true }).waitFor();
  assert.equal(await dialog.getByRole("combobox").count(), 0, "接收连接没有转授权目标选择器");
  assert.equal(
    await dialog.getByRole("button", { name: s("connections.registerTitle"), exact: true }).count(),
    0,
  );
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.space")), "work-a");
  await desktop.context.close();

  for (const locale of Object.keys(dictionaries)) {
    const sample = await setup({ locale, mobile: true });
    await sample.go("resources");
    await sample.content
      .getByRole("button", { name: dictionaries[locale]["settings.viewAccess"], exact: true })
      .first()
      .click();
    const modal = sample.page.getByRole("dialog");
    await modal
      .getByRole("button", { name: dictionaries[locale]["settings.saveAccess"], exact: true })
      .waitFor();
    const bounds = await modal.boundingBox();
    assert.ok(
      bounds.x >= 0 && bounds.y >= 0 && bounds.width <= 390 && bounds.y + bounds.height <= 845,
      locale + " modal must fit mobile viewport",
    );
    assert.equal(
      await modal.getByText(/common:settings\./).count(),
      0,
      locale + " modal missing translation",
    );
    if (locale === "zh-CN") await sample.capture("access-mobile");
    await sample.page.keyboard.press("Escape");
    await sample.go("variables");
    await sample.content.getByText("Forecast", { exact: true }).waitFor();
    assert.equal(
      await sample.content.getByText(/common:settings\./).count(),
      0,
      locale + " variables missing translation",
    );
    await sample.content.locator("button:has(svg.lucide-pencil)").click();
    const footer = sample.page.getByRole("dialog").locator('[data-slot="dialog-footer"]');
    const footerBounds = await footer.boundingBox();
    assert.ok(
      footerBounds.y + footerBounds.height <= 845,
      locale + " save footer visible without scrolling",
    );
    await sample.page.keyboard.press("Escape");
    await sample.go("connections");
    await sample.content.getByText("共享分析仓库", { exact: true }).waitFor();
    const mobileTest = await sample.content
      .getByRole("button", {
        name: dictionaries[locale]["settings.connections.test"],
        exact: true,
      })
      .boundingBox();
    assert.ok(
      mobileTest.x >= 0 && mobileTest.x + mobileTest.width <= 391,
      locale + " connection testing must be visible without horizontal scrolling",
    );
    assert.equal(
      await sample.content.getByText(/common:settings\./).count(),
      0,
      locale + " connection missing translation",
    );
    assert.ok(
      await sample.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      locale + " mobile overflow",
    );
    if (locale === "zh-CN") await sample.capture("connections-mobile");
    await sample.context.close();
  }
  const reader = await setup({ role: "viewer" });
  await reader.go("connections");
  await reader.content.getByText("共享分析仓库", { exact: true }).waitFor();
  assert.ok(!reader.calls.some((call) => call.path === "/connections"), "普通成员不读取连接配置");
  assert.equal(
    await reader.content.getByRole("button", { name: s("connections.test"), exact: true }).count(),
    0,
  );
  await reader.context.close();
  for (const theme of ["minimal", "apple", "classic"]) {
    const sample = await setup({ theme, mode: "dark" });
    await sample.go("variables");
    await sample.content.getByText("Forecast", { exact: true }).waitFor();
    assert.equal(await sample.page.locator("html").getAttribute("data-theme"), theme);
    assert.match(await sample.page.locator("html").getAttribute("class"), /dark/);
    await sample.capture(theme + "-dark");
    await sample.context.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify(
      {
        passed: true,
        locales: Object.keys(dictionaries),
        screenshots,
        pageErrors: errors.length,
        verified: [
          "footer preferences",
          "space overview",
          "modal access and focus",
          "revision conflict draft",
          "member modals",
          "variable save/search",
          "single connection catalog and testing",
          "member configuration isolation",
          "mobile and three dark themes",
        ],
      },
      null,
      2,
    ),
  );
} catch (error) {
  for (const context of browser.contexts()) {
    for (const page of context.pages()) {
      console.error(page.url(), await page.locator("body").innerText());
      await page.screenshot({ path: "/tmp/settings-refinement-failure.png" });
    }
  }
  throw error;
} finally {
  await browser.close();
}
