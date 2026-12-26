















import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR || join(process.cwd(), "upload-choice-shots");
mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const xlsx = readFileSync(join(process.cwd(), "../assistant/tests/fixtures/office/sales.xlsx"));

const user = process.env.SHUZI_USER || "demo_sales_owner";
const credentials = JSON.parse(
  readFileSync(
    process.env.SHUZI_CREDENTIALS || join(homedir(), ".local/state/shuzi-demo/credentials.json"),
    "utf8",
  ),
);
const account = credentials.accounts.find((a) => a.code === user);
assert.ok(account, `凭据文件里没有账号 ${user}`);
const login = await fetch(`${api}/auth/password`, {
  method: "POST",
  body: new URLSearchParams({ username: account.code, password: account.password }),
});
assert.ok(login.ok, `登录失败：HTTP ${login.status}`);
const tokens = await login.json();
const auth = { authorization: `Bearer ${tokens.access_token}` };
const call = async (root, method, path) => {
  const res = await fetch(`${root}${path}`, { method, headers: auth });
  if (!res.ok) throw new Error(`${method} ${path} → HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
};
const space = (await call(api, "GET", "/spaces")).find((s) => s.kind === "team");
assert.ok(space, "没有团队空间");
const filesIn = () => call(assistant, "GET", `/files?space_id=${space.id}`);
const before = new Set((await filesIn()).map((f) => f.id));
const fresh = async () => (await filesIn()).filter((f) => !before.has(f.id));
const until = async (what, check, ms = 30_000) => {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`等不到：${what}`);
    await sleep(300);
  }
};

let browser;
let failed = null;
const errors = [];
try {
  browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-gpu"],
    ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1680, height: 1000 },
    locale: "zh-CN",
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  await context.addInitScript(
    ([access, refresh, spaceId]) => {
      try {
        localStorage.setItem("shuzi.access_token", access);
        localStorage.setItem("shuzi.refresh_token", refresh);
        localStorage.setItem("shuzi.space", spaceId);
      } catch {

      }
    },
    [tokens.access_token, tokens.refresh_token ?? "", space.id],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  page.on("pageerror", (error) => errors.push(error.message));
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  const choice = page.locator('[data-dialog="upload-choice"]');
  const pickUse = async (use) => {
    await choice.locator(`[data-use="${use}"]`).click();
    await choice.locator('[data-slot="upload-choice-confirm"]').click();
    await choice.waitFor({ state: "detached" });
  };
  const checked = (use) =>
    choice.locator(`[data-use="${use}"] [role="radio"]`).getAttribute("data-state");
  const convert = page.locator('[data-dialog="convert-table"]');


  await page.goto(`${base}/?go=assets`, { waitUntil: "load" });
  await page.locator('[data-slot="studio-assets"]').waitFor();
  await page
    .locator('[data-slot="studio-upload"]')
    .setInputFiles([{ name: "用途冒烟.xlsx", mimeType: "application/octet-stream", buffer: xlsx }]);
  await choice.waitFor();
  assert.equal(await checked("online"), "checked", "默认选在线表格");
  await shot("1-choice");
  await pickUse("both");
  await convert.waitFor();
  await convert.locator('[data-slot="convert-sheet"]').first().waitFor();
  await shot("1-convert");
  const [file] = await until("上传的 xlsx 存成文件", fresh);
  assert.equal(file.title, "用途冒烟");
  await convert.getByRole("button", { name: "取消" }).click();
  await convert.waitFor({ state: "detached" });
  log("1 资产库上传：先问用途，两个都要 = 存文件 + 转换对话框");


  const leaf = page.locator(`[data-asset="office:${file.id}"]`);
  await leaf.waitFor();
  const menu = page.locator('[data-slot="file-menu"]');
  const labels = async () =>
    (await menu.locator('[role="menuitem"]').allInnerTexts()).map((s) => s.trim());
  await leaf.click({ button: "right" });
  await menu.waitFor();
  const expected = ["添加到对话", "重命名", "置顶", "复制文件", "复制文件名", "删除文件"];
  assert.deepEqual(await labels(), expected);
  await shot("2-context-menu");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  const more = leaf.locator("xpath=..").locator('[data-action="file-menu"]');
  await more.focus();
  await page.keyboard.press("Enter");
  await menu.waitFor();
  assert.deepEqual(await labels(), expected, "⋯ 和右键是同一个菜单");
  await menu.locator('[data-action="file-pin"]').click();
  await until("置顶后排第一", async () => {
    const list = await filesIn();
    return list[0]?.id === file.id && list[0].pinned === true;
  });
  log("2a 置顶");

  await leaf.click({ button: "right" });
  await menu.locator('[data-action="file-rename"]').click();
  const rename = page.locator('[data-dialog="file-rename"]');
  await rename.locator("input").fill("改过名的冒烟");
  await page.keyboard.press("Enter");
  await rename.waitFor({ state: "detached" });
  await until(
    "改名生效",
    async () => (await filesIn()).find((f) => f.id === file.id)?.title === "改过名的冒烟",
  );
  log("2b 重命名");

  await leaf.click({ button: "right" });
  await menu.locator('[data-action="file-copy-name"]').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "改过名的冒烟");
  await leaf.click({ button: "right" });
  await menu.locator('[data-action="file-copy"]').click();
  const copy = await until("复制出副本", async () =>
    (await fresh()).find((f) => f.title === "改过名的冒烟 副本"),
  );
  assert.equal(copy.space_id, space.id);
  log("2c 复制文件名 / 复制文件");

  const copyLeaf = page.locator(`[data-asset="office:${copy.id}"]`);
  await copyLeaf.waitFor();
  await copyLeaf.click({ button: "right" });
  await menu.locator('[data-action="file-delete"]').click();
  await page.getByRole("alertdialog").getByRole("button", { name: "删除文件" }).click();
  await until("副本删掉了", async () => !(await filesIn()).some((f) => f.id === copy.id));
  log("2d 删除（确认框）");


  const composerInput = page.locator('[data-slot="conversation-view"] input[type="file"]').first();
  const view = page.locator('[data-slot="conversation-view"]');
  await composerInput.setInputFiles([
    { name: "用途.csv", mimeType: "text/csv", buffer: Buffer.from("城市,金额\n上海,1\n北京,2\n") },
  ]);
  await choice.waitFor();
  assert.equal(await checked("table"), "checked", "CSV 默认转为数据表");
  await pickUse("online");
  await view.getByText("用途.csv").first().waitFor();
  log("3a CSV 选在线表格 = 照旧进输入框");

  await composerInput.setInputFiles([
    { name: "只转表.xlsx", mimeType: "application/octet-stream", buffer: xlsx },
  ]);
  await choice.waitFor();
  await pickUse("table");
  await convert.waitFor();
  await convert.locator('[data-slot="convert-sheet"]').first().waitFor();
  await shot("3-convert-from-chat");
  await convert.getByRole("button", { name: "取消" }).click();
  await convert.waitFor({ state: "detached" });
  assert.equal(await view.getByText("只转表.xlsx").count(), 0, "只转数据表的不进输入框");
  log("3b xlsx 选转为数据表 = 弹转换对话框、不当附件");
  assert.deepEqual(errors, [], "页面没有报错");
} catch (error) {
  failed = error;
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: join(shots, "failed.png"), fullPage: true })
    .catch(() => null);
} finally {
  for (const f of await fresh().catch(() => []))
    await call(assistant, "DELETE", `/files/${f.id}`).catch(() => null);
  await browser?.close();
}
if (failed) {
  console.error(failed);
  process.exit(1);
}
log("全部通过");
