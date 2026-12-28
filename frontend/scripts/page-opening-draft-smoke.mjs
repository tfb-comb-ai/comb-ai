
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const credentials = JSON.parse(
  await readFile(
    process.env.DEMO_CREDENTIALS_FILE ??
      join(homedir(), ".local/state/shuzi-demo/credentials.json"),
    "utf8",
  ),
);
const account = credentials.accounts.find((item) => item.code === "demo_sales_owner");
assert.ok(account, "Missing demo sales owner");
const browser = await chromium.launch();
const results = [];

async function setup(initialMode) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    locale: "zh-CN",
  });
  const errors = [];
  const rejectedWrites = [];
  const preferenceWrites = [];
  let mode = initialMode;
  context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (
      ["GET", "HEAD"].includes(request.method()) ||
      ["/api/v1/auth/password", "/api/v1/auth/refresh"].includes(path)
    ) {
      await route.fallback();
      return;
    }
    rejectedWrites.push(`${request.method()} ${path}`);
    await route.fulfill({ status: 409, json: { message: "Smoke blocks all business writes" } });
  });
  await context.route("**/api/v1/semantic-models/check", (route) =>
    route.fulfill({ json: { issues: [] } }),
  );
  await context.route("**/api/v1/users/me/preferences", async (route) => {
    const request = route.request();
    assert.ok(["GET", "PUT"].includes(request.method()));
    if (request.method() === "PUT") {
      const body = request.postDataJSON();
      assert.deepEqual(Object.keys(body), ["page_open_mode"]);
      assert.ok(["app_tabs", "browser_tabs"].includes(body.page_open_mode));
      preferenceWrites.push(body.page_open_mode);
      mode = body.page_open_mode;
    }
    await route.fulfill({ json: { locale: "zh-CN", page_open_mode: mode } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  await page.goto(`${base}/login`);
  await page.locator('input[autocomplete="username"]').fill(account.code);
  await page.locator('input[autocomplete="current-password"]').fill(account.password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === "/");
  const token = await page.evaluate(() => localStorage.getItem("shuzi.access_token"));
  assert.ok(token);
  const get = async (path) => {
    const response = await context.request.get(`${base}/api/v1${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status(), 200, `GET ${path}`);
    return response.json();
  };
  const space = (await get("/spaces")).find(
    (item) => item.kind === "team" && !item.archived && item.name === "演示 · 商品销售",
  );
  assert.ok(space);
  const models = await get("/semantic-models");
  const model = models.find((item) => item.draft.space_id === space.id);
  assert.ok(model, "Demo team model must exist");
  await page.evaluate(
    (id) => [localStorage, sessionStorage].forEach((s) => s.setItem("shuzi.space", id)),
    space.id,
  );
  return { context, page, get, space, model, errors, rejectedWrites, preferenceWrites };
}

async function checked(page, mode) {
  await page.waitForFunction(
    (value) =>
      document
        .querySelector(`[data-testid="page-opening-${value}"]`)
        ?.getAttribute("aria-checked") === "true" &&
      document.querySelector('[data-testid="page-opening-mode"]')?.getAttribute("aria-busy") ===
        "false",
    mode,
  );
}

try {
  const state = await setup("app_tabs");
  const { context, page, space, model, errors, rejectedWrites, preferenceWrites } = state;
  await page.goto(`${base}/models/edit?id=${encodeURIComponent(model.draft.id)}&space=${space.id}`);
  const editor = page.locator(".semantic-model-workspace");
  const name = page.locator("#model-name");
  await page.getByRole("button", { name: "模型设置" }).click();
  await name.waitFor();
  assert.equal(await name.isDisabled(), false, "Demo owner can edit model");
  const marker = randomUUID();
  await editor.evaluate((element, value) => (element.dataset.draftInstance = value), marker);
  const draftName = `${await name.inputValue()} · smoke draft`;
  await name.fill(draftName);
  await page.keyboard.press("Escape");
  await editor.getByText("未保存", { exact: true }).first().waitFor();
  const originalUrl = page.url();
  for (const mode of ["browser_tabs", "app_tabs"]) {
    await page.getByRole("button", { name: "外观", exact: true }).click();
    await page.getByTestId("page-opening-settings").scrollIntoViewIfNeeded();
    await page.getByTestId(`page-opening-${mode}`).click();
    await checked(page, mode);
    await page.keyboard.press("Escape");
    assert.equal(
      await editor.getAttribute("data-draft-instance"),
      marker,
      "Editor DOM survives mode change",
    );

    assert.ok(
      (await editor.getByText(draftName, { exact: true }).count()) > 0,
      "Unsaved draft survives mode change",
    );
    assert.equal(page.url(), originalUrl, "Mode change stays on current edit URL");
    assert.equal(context.pages().length, 1, "Mode change never opens a page");
    if (mode === "browser_tabs") await page.getByTestId("page-breadcrumbs").waitFor();
    else assert.equal(await page.getByTestId("page-breadcrumbs").count(), 0);
  }
  assert.deepEqual(preferenceWrites, ["browser_tabs", "app_tabs"]);
  assert.deepEqual(rejectedWrites, [], "No business write was attempted");
  assert.deepEqual(errors, [], "Editor has no runtime errors");
  results.push({ draft: "PASS", dom: "PASS", url: "PASS", businessWrites: 0 });
  await context.close();

  const tree = await setup("browser_tabs");
  const outerId = randomUUID();
  const innerId = randomUUID();
  const outerName = "Smoke 第一层目录";
  const innerName = "Smoke 第二层目录";
  const catalog = await tree.get(`/spaces/${tree.space.id}/resources`);
  const modelResource = catalog.items.find(
    (item) => item.kind === "model" && item.id === tree.model.draft.id,
  );
  assert.ok(modelResource, "Demo model appears in authorized resource catalog");
  const folder = (id, label, parentId) => ({
    ...modelResource,
    id,
    kind: "folder",
    name: label,
    parent_kind: parentId ? "folder" : null,
    parent_id: parentId,
  });
  await tree.context.route(`**/api/v1/spaces/${tree.space.id}/resources`, (route) =>
    route.fulfill({
      json: {
        ...catalog,
        items: [
          ...catalog.items.map((item) =>
            item.kind === "model" && item.id === tree.model.draft.id
              ? { ...item, parent_kind: "folder", parent_id: innerId }
              : item,
          ),
          folder(outerId, outerName, null),
          folder(innerId, innerName, outerId),
        ],
      },
    }),
  );
  await tree.page.goto(
    `${base}/models/edit?id=${encodeURIComponent(tree.model.draft.id)}&space=${tree.space.id}`,
  );
  const breadcrumbs = tree.page.getByTestId("page-breadcrumbs");
  await breadcrumbs.getByRole("link", { name: outerName, exact: true }).waitFor();
  await breadcrumbs.getByRole("link", { name: innerName, exact: true }).waitFor();
  assert.equal(
    await breadcrumbs.locator('[aria-current="page"]').textContent(),
    modelResource.name,
  );
  const folderLink = breadcrumbs.getByRole("link", { name: innerName, exact: true });
  const folderHref = await folderLink.getAttribute("href");
  await folderLink.click();
  await tree.page.waitForURL(
    (url) => url.pathname === "/data-factory" && url.searchParams.get("folder") === innerId,
  );
  assert.equal(new URL(tree.page.url()).pathname + new URL(tree.page.url()).search, folderHref);
  assert.equal(tree.context.pages().length, 1, "Folder breadcrumb stays in the same browser tab");
  assert.deepEqual(tree.rejectedWrites, []);
  assert.deepEqual(tree.errors, []);
  results.push({
    folders: "PASS",
    objectName: "PASS",
    folderNavigation: "same window",
    businessWrites: 0,
  });
  await tree.context.close();
  console.log(JSON.stringify({ status: "PASS", results }, null, 2));
} finally {
  await browser.close();
}
