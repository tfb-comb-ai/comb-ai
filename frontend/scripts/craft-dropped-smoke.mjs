











import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR || join(process.cwd(), "craft-shots");
mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const until = async (what, check, timeout = 60_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(500);
  }
  throw new Error(`等不到：${what}`);
};
const fixture = (name) =>
  readFileSync(join(process.cwd(), "../assistant/tests/fixtures/office", name));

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
const call = async (root, method, path, body) => {
  const res = await fetch(`${root}${path}`, {
    method,
    headers:
      body && !(body instanceof FormData) ? { ...auth, "content-type": "application/json" } : auth,
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok)
    throw new Error(`${method} ${path} → HTTP ${res.status}\n${(await res.text()).slice(0, 500)}`);
  if (res.status === 204) return null;
  const type = res.headers.get("content-type") || "";
  return type.includes("json") ? res.json() : new Uint8Array(await res.arrayBuffer());
};

const space = (await call(api, "GET", "/spaces")).find((s) => s.kind === "team");
assert.ok(space, "没有团队空间");
const session = await call(assistant, "POST", "/sessions", { space_id: space.id });
const sid = session.id;
const made = [];
const create = async (format, name, bytes) => {
  const form = new FormData();
  form.append(
    "meta",
    JSON.stringify({ format, name, title: name.replace(/\.[^.]+$/, ""), session_id: sid }),
  );
  form.append("file", new Blob([bytes]), name);
  const file = await call(assistant, "POST", "/files", form);
  made.push(file.id);
  return file;
};
const detail = (id) => call(assistant, "GET", `/files/${id}`);
const fileOf = (id, version) => call(assistant, "GET", `/files/${id}/versions/${version}/file`);

let browser;
let failed = null;
try {
  browser = await chromium.launch({
    executablePath: process.env.SHOT_CHROME || "/opt/google/chrome/chrome",
    args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
  });
  const context = await browser.newContext({

    viewport: { width: 1080, height: 820 },
    locale: "zh-CN",
  });
  await context.addInitScript(
    ([access, refresh, spaceId]) => {
      try {
        localStorage.setItem("shuzi.access_token", access);
        localStorage.setItem("shuzi.refresh_token", refresh);
        localStorage.setItem("shuzi.space", spaceId);

        localStorage.setItem("shuzi.office.tier.v1", "standard");
      } catch {

      }
    },
    [tokens.access_token, tokens.refresh_token ?? "", space.id],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const file = await create("xlsx", "条件格式.xlsx", fixture("craft-dropped.xlsx"));
  log("文件", file.id);
  const puts = [];
  page.on("request", (r) => {

    if (
      r.method() === "PUT" &&
      r.url().includes(`/files/${file.id}`) &&
      !r.url().includes("/presence")
    )
      puts.push(r.url());
  });
  await page.goto(`${base}/?session=${sid}&open=office:${file.id}&tab=office:${file.id}`);
  const pane = page.locator('[data-slot="artifact-pane"][data-office="xlsx"]');

  const strip = pane.locator('[data-slot="office-lossy"]');
  await pane.locator('[data-slot="office-autosave-paused"]').waitFor();
  const box = await strip.boundingBox();
  assert.ok(box.height <= 40, `提示只占一行，高 ${box.height}`);
  log("提示条", (await strip.innerText()).replace(/\s+/g, " "));
  await pane.locator('[data-action="office-notice-toggle"]').click();
  const banner = page.locator('[data-slot="office-dropped"]');
  await banner.waitFor();
  assert.equal(await banner.getAttribute("data-held"), "true");
  const text = await page.locator('[data-slot="office-notice-details"]').innerText();
  log("详情", text.replace(/\s+/g, " "));
  assert.match(text, /400 万个格子/);
  assert.match(text, /Excel 2010 起才有的条件格式扩展/);
  assert.match(text, /提示：引用其他工作簿的链接/);
  await page.screenshot({ path: join(shots, "dropped-1-open.png") });

  await page.keyboard.press("Escape");
  await banner.waitFor({ state: "detached" });


  const frame = () => page.frames().find((f) => f.url().includes("/craft/gridcraft@"));
  const ui = await frame().evaluate(() => window.gridcraft.uiInspect());
  assert.equal(ui.message, null, "应用自己的提示框关掉了");
  assert.ok(ui.grid[1] < 190, `信息栏关掉了（格子区域上移），grid=${ui.grid}`);


  await frame().evaluate(() => window.gridcraft.execute("cell.set", { cell: "H1", input: "改过" }));
  await until("状态变成未保存", async () => (await pane.getAttribute("data-status")) === "dirty");
  await sleep(5000);
  assert.equal(puts.length, 0, "确认之前不该自动保存");
  assert.equal(await pane.getAttribute("data-status"), "dirty");


  await pane.locator('[data-slot="office-autosave-paused"]').click();
  await page.locator('[data-action="office-dropped-ack"]').click();
  await until("存出第 2 版", async () => (await detail(file.id)).versions.length >= 2);
  await until("状态回到已保存", async () => (await pane.getAttribute("data-status")) === "saved");
  assert.equal(await page.locator('[data-action="office-dropped-ack"]').count(), 0);
  assert.equal(await pane.locator('[data-slot="office-autosave-paused"]').count(), 0);
  const sheet = async (v) =>
    (await JSZip.loadAsync(await fileOf(file.id, v)))
      .file("xl/worksheets/sheet1.xml")
      .async("string");
  assert.match(await sheet(1), /sqref="C1:F1048576"/, "第 1 版是原件");
  const v2 = await sheet(2);
  assert.doesNotMatch(v2, /C1:F1048576/, "第 2 版里那条条件格式没了（GridCraft 0.19.1 的行为）");
  assert.match(v2, /<c r="H1" t="s">/, "改的格子在第 2 版里");
  assert.match(await sheet(1), /x14:conditionalFormattings/);
  assert.doesNotMatch(v2, /x14:conditionalFormattings/, "Excel 2010 扩展也没了");
  const v2meta = (await detail(file.id)).versions.find((v) => v.version === 2);
  const v2report = JSON.parse(v2meta.content).report;
  log("第 2 版的还原度报告", JSON.stringify(v2report));
  assert.equal(v2report.dropped.length, 2, "存出的版本记着打开时丢了什么");
  await page.screenshot({ path: join(shots, "dropped-2-acked.png") });


  const lossy = pane.locator('[data-slot="office-lossy"]');
  await page.keyboard.press("Escape");
  await pane.locator('[data-action="office-notice-dismiss"]').click();
  assert.equal(await lossy.count(), 0, "关掉了");
  await page.reload();
  await pane.locator('[data-slot="craft-editor"]').waitFor();
  await until(
    "重新打开好了",
    async () => (await page.locator('[data-slot="office-opening"]').count()) === 0,
  );
  await sleep(4000);
  assert.equal(await lossy.count(), 0, "关过的提示重新打开不再出");
  log("通过");
} catch (error) {
  failed = error;
} finally {
  await browser?.close();
  if (!process.env.KEEP) {
    for (const id of made) await call(assistant, "DELETE", `/files/${id}`).catch(() => null);
    await call(assistant, "DELETE", `/sessions/${sid}`).catch(() => null);
  }
}
if (failed) {
  console.error(failed);
  process.exit(1);
}
