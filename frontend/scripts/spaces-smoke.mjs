
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const auth = JSON.parse(
  await readFile(process.env.SPACES_SMOKE_AUTH_FILE ?? "/tmp/bi-spaces-browser-auth.json", "utf8"),
);
const apiUrl = process.env.SPACES_SMOKE_API ?? "http://127.0.0.1:8013";
const uiUrl = process.env.SPACES_SMOKE_UI ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
const errors = [];
try {

  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "zh-CN",
  });
  await context.addInitScript(
    (token) => localStorage.setItem("shuzi.access_token", token),
    auth.owner,
  );

  await context.route("**/api/**", async (route) => {
    const request = route.request();
    const response = await route.fetch({
      url: apiUrl + new URL(request.url()).pathname + new URL(request.url()).search,
    });
    await route.fulfill({ response });
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  const seed = await context.request.get(`${apiUrl}/api/v1/spaces`, {
    headers: { Authorization: `Bearer ${auth.reader}` },
  });
  assert.equal(seed.status(), 200);
  await page.goto(`${uiUrl}/settings/spaces`);

  await page.getByRole("button", { name: "创建团队空间", exact: true }).click();
  const createDialog = page.getByRole("dialog", { name: "创建团队空间", exact: true });
  await createDialog.getByLabel("名称", { exact: true }).fill("浏览器验收团队");
  await createDialog.getByRole("button", { name: "创建团队空间", exact: true }).click();


  await page.waitForURL(/section=overview&targetSpace=/);
  const teamId = new URL(page.url()).searchParams.get("targetSpace");
  const settingsUrl = (section) => page.url().replace(/section=[^&]+/, `section=${section}`);
  await page.goto(settingsUrl("folders-domains"));
  await page.getByLabel("业务域标识").fill("asset");
  await page.getByLabel("名称", { exact: true }).fill("Asset");
  await page.getByRole("button", { name: "保存业务域", exact: true }).click();
  await page.getByText("(asset)", { exact: true }).waitFor();
  await page.goto(settingsUrl("members"));
  await page.getByRole("button", { name: "添加成员", exact: true }).click();
  const memberDialog = page.getByRole("dialog");

  await memberDialog.getByRole("combobox").click();
  await page.locator("[data-user-picker-input]").fill("reader");
  await page.locator(`[data-user-option="${auth.reader_id}"]`).click();

  await memberDialog.getByText("编辑成员职责").waitFor();


  const useConnections = memberDialog.getByLabel("连接 · 使用", { exact: true });
  await useConnections.evaluate((el) => el.click());
  assert.equal(await useConnections.getAttribute("aria-checked"), "true");
  await memberDialog.getByRole("button", { name: "保存", exact: true }).click();
  await memberDialog.waitFor({ state: "hidden" });
  await page.reload();
  await page.locator(`[data-space-member="${auth.reader_id}"]`).first().waitFor();
  const ownerSpaces = await context.request.get(`${apiUrl}/api/v1/spaces`, {
    headers: { Authorization: `Bearer ${auth.owner}` },
  });

  const team = (await ownerSpaces.json()).find((s) => s.id === teamId);
  assert.ok(team);
  const readerSpaces = await context.request.get(`${apiUrl}/api/v1/spaces`, {
    headers: { Authorization: `Bearer ${auth.reader}` },
  });
  assert.deepEqual((await readerSpaces.json()).find((s) => s.id === team.id).permissions, [
    "connections.use",
  ]);
  const forbidden = await context.request.get(`${apiUrl}/api/v1/spaces/${team.id}/members`, {
    headers: { Authorization: `Bearer ${auth.reader}` },
  });
  assert.equal(forbidden.status(), 403);
  await page.goto(settingsUrl("general"));
  await page.getByLabel("新所有者", { exact: true }).click();
  await page.getByRole("option", { name: `reader (${auth.reader_id})`, exact: true }).click();
  await page.getByLabel("移交原因").fill("浏览器验收交接");
  await page.getByRole("button", { name: "移交所有权", exact: true }).click();
  await page.getByText("团队空间已移交", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "保存名称", exact: true }).count(), 0);
  const transferred = await context.request.get(`${apiUrl}/api/v1/spaces`, {
    headers: { Authorization: `Bearer ${auth.reader}` },
  });
  const owned = (await transferred.json()).find((s) => s.id === team.id);
  assert.equal(owned.owner_id, auth.reader_id);
  assert.ok(owned.permissions.includes("space.manage"));
  const staleOwner = await context.request.patch(`${apiUrl}/api/v1/spaces/${team.id}`, {
    headers: { Authorization: `Bearer ${auth.owner}` },
    data: { name: "不应生效", expected_revision: owned.revision },
  });
  assert.equal(staleOwner.status(), 403);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    "窄屏出现整页横向溢出",
  );
  await page.screenshot({ path: "/tmp/bi-spaces-mobile.png", fullPage: true });
  assert.deepEqual(errors, []);
  console.log(
    "PASS: real API create / domain / membership / reload / permission denial / ownership transfer / narrow viewport",
  );
} finally {
  await browser.close();
}
