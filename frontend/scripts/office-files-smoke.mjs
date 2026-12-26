




















import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR || join(process.cwd(), "office-files-shots");
mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
const raw = (root, method, path, body) =>
  fetch(`${root}${path}`, {
    method,
    headers: body ? { ...auth, "content-type": "application/json" } : auth,
    body: body ? JSON.stringify(body) : undefined,
  });
const call = async (root, method, path, body) => {
  const res = await raw(root, method, path, body);
  if (!res.ok)
    throw new Error(`${method} ${path} → HTTP ${res.status}\n${(await res.text()).slice(0, 500)}`);
  if (res.status === 204) return null;
  const type = res.headers.get("content-type") || "";
  return type.includes("json") ? res.json() : new Uint8Array(await res.arrayBuffer());
};

const space = (await call(api, "GET", "/spaces")).find((s) => s.kind === "team");
assert.ok(space, "没有团队空间");
const filesIn = () => call(assistant, "GET", `/files?space_id=${space.id}`);
const filesBefore = new Set((await filesIn()).map((f) => f.id));
const newFiles = async () => (await filesIn()).filter((f) => !filesBefore.has(f.id));
const sessionIds = async () => (await call(assistant, "GET", "/sessions")).map((s) => s.id);
const sessionsBefore = new Set(await sessionIds());
const made = [];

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
  page.on("pageerror", (error) => errors.push(error.message));
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  const pane = page.locator('[data-slot="artifact-pane"][data-office="xlsx"]');

  const paneReady = async () => {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      const frame = page
        .frames()
        .filter((f) => !f.isDetached() && f.url().includes("/craft/gridcraft@"))
        .at(-1);
      const doc = await frame?.evaluate(() => window.gridcraft?.docInspect()).catch(() => null);
      if (doc?.sheets?.length) return;
      await sleep(500);
    }
    throw new Error("等不到 GridCraft 打开文件");
  };

  const pick = async (files) => {
    await page.locator('[data-slot="studio-upload"]').setInputFiles(files);
    if (!files.some((f) => /\.(xlsx|xlsm|csv)$/i.test(f.name))) return;
    const choice = page.locator('[data-dialog="upload-choice"]');
    await choice.locator('[data-use="online"]').click();
    await choice.locator('[data-slot="upload-choice-confirm"]').click();
  };


  await page.goto(`${base}/?go=assets`, { waitUntil: "load" });
  await page.locator('[data-slot="studio-assets"]').waitFor();
  await pick([
    { name: "归属冒烟.xlsx", mimeType: "application/octet-stream", buffer: fixture("sales.xlsx") },
    { name: "说明.txt", mimeType: "text/plain", buffer: Buffer.from("只是一份说明") },
  ]);
  await pane.waitFor();
  await paneReady();
  const [file] = await newFiles();
  assert.ok(file, "上传的 xlsx 存成了文件");
  assert.equal(file.title, "归属冒烟");
  assert.equal(file.space_id, space.id, "存在当前空间");
  const leaf = page.locator(`[data-asset="office:${file.id}"]`);
  await leaf.waitFor();
  await page.locator(`[data-tab="office:${file.id}"]`).waitFor({ state: "attached" });
  assert.ok(
    (await page.locator('[data-slot="studio-chat"]').innerText()).includes("说明.txt"),
    "txt 进了输入框",
  );
  assert.deepEqual(
    (await sessionIds()).filter((id) => !sessionsBefore.has(id)),
    [],
    "上传不建对话",
  );
  await shot("1-uploaded");
  log("1 上传即保存、右侧打开、没有建对话");




  const sent = [];
  await page.route("**/api/v1/assistant/chat", async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: 'data: {"type":"abort"}\n\ndata: [DONE]\n\n',
    });
  });
  const composer = page.locator('[data-slot="studio-chat"] [data-slot="composer-editor"]');
  await composer.fill("看看这份表");
  await composer.press("Enter");
  for (let i = 0; i < 80 && sent.length === 0; i++) await sleep(250);
  assert.equal(sent.length, 1, "发出了一条消息");
  const carried = (sent[0].context ?? []).find((item) => item.kind === "office");
  assert.ok(carried, `上下文里有这份文件：${JSON.stringify(sent[0].context)}`);
  assert.equal(carried.office?.artifact_id, file.id, "带着文件编号");
  assert.equal(carried.office?.format, "xlsx");
  assert.equal(carried.office?.version, 1);
  await page.unroute("**/api/v1/assistant/chat");
  log("1b 带着文件发消息：请求里是整份文件");


  await page.goto(`${base}/?go=new`, { waitUntil: "load" });
  await page.locator(`[data-asset="office:${file.id}"]`).waitFor();
  await page.locator(`[data-asset="office:${file.id}"]`).click();
  await pane.waitFor();
  await paneReady();
  await shot("2-new-conversation");
  log("2 换对话还在");


  const session = await call(assistant, "POST", "/sessions", { space_id: space.id });
  made.push(session.id);


  const form = new FormData();
  form.append(
    "meta",
    JSON.stringify({
      format: "xlsx",
      name: "对话里的.xlsx",
      title: "对话里的",
      saved_as: "original",
      session_id: session.id,
    }),
  );
  form.append("file", new Blob([fixture("sales.xlsx")]), "对话里的.xlsx");
  const linkedRes = await fetch(`${assistant}/files`, {
    method: "POST",
    headers: auth,
    body: form,
  });
  assert.ok(linkedRes.ok, `在对话里建文件：HTTP ${linkedRes.status}`);
  const linked = await linkedRes.json();
  const inSession = await call(assistant, "GET", `/sessions/${session.id}/artifacts`);
  assert.ok(
    inSession.some((a) => a.id === linked.id),
    "对话引用了它",
  );
  await call(assistant, "DELETE", `/sessions/${session.id}`);
  made.pop();
  const bytes = await call(assistant, "GET", `/files/${linked.id}/versions/1/file`);
  assert.equal(bytes.length, fixture("sales.xlsx").length, "删了对话，文件字节还在");
  await page.goto(`${base}/?open=office:${linked.id}&tab=office:${linked.id}`, {
    waitUntil: "load",
  });
  await pane.waitFor();
  await paneReady();
  await shot("3-after-session-deleted");
  log("3 删对话不删文件");


  await page.goto(`${base}/?open=artifact:${file.id}&tab=artifact:${file.id}`, {
    waitUntil: "load",
  });
  await page.locator(`[data-tab="office:${file.id}"]`).waitFor({ state: "attached" });
  await pane.waitFor();
  await paneReady();
  assert.equal(await page.locator(`[data-tab="artifact:${file.id}"]`).count(), 0);
  await shot("4-old-link");
  log("4 旧链接换成文件页签");


  const countBefore = (await newFiles()).length;
  await pick([{ name: "假的.xlsx", mimeType: "text/plain", buffer: Buffer.from("不是表格") }]);
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "假的.xlsx" });
  await toast.first().waitFor();
  await sleep(500);
  assert.equal((await newFiles()).length, countBefore, "坏文件没有留下空壳");
  await shot("5-bad-file");
  log("5 坏文件报出文件名、不留空壳");


  const known = new Set((await newFiles()).map((f) => f.id));
  await pick([
    {
      name: "导入冒烟.csv",
      mimeType: "text/csv",
      buffer: Buffer.from([0xc7, 0xf8, 0xd3, 0xf2, 0x2c, 0x31, 0x32, 0x0a]),
    },
  ]);
  let csv;
  for (let i = 0; i < 120 && !csv; i++) {
    csv = (await newFiles()).find((f) => !known.has(f.id));
    if (!csv) await sleep(500);
  }
  assert.ok(csv, "CSV 存成了文件");
  const csvDetail = await call(assistant, "GET", `/files/${csv.id}`);
  const csvContent = JSON.parse(csvDetail.versions[0].content);
  assert.equal(csvContent.format, "xlsx");
  assert.equal(csvContent.name, "导入冒烟.xlsx");
  const xlsx = await call(assistant, "GET", `/files/${csv.id}/versions/1/file`);
  assert.ok(Buffer.from(xlsx).subarray(0, 2).toString() === "PK", "转出来的是 xlsx 包");

  for (let i = 0; i < 120; i++) {
    const frame = page
      .frames()
      .filter((f) => !f.isDetached() && f.url().includes("/craft/gridcraft@"))
      .at(-1);
    const doc = await frame?.evaluate(() => window.gridcraft?.docInspect()).catch(() => null);
    if (JSON.stringify(doc ?? "").includes("导入冒烟")) break;
    await sleep(500);
  }
  const cellA1 = await page
    .frames()
    .filter((f) => !f.isDetached() && f.url().includes("/craft/gridcraft@"))
    .at(-1)
    .evaluate(() => window.gridcraft.execute("sheet.read", { range: "A1:B1" }))
    .catch((error) => String(error));
  assert.match(
    JSON.stringify(cellA1),
    /区域/,
    `GridCraft 里 A1 是“区域”（没乱码）：${JSON.stringify(cellA1)}`,
  );
  await shot("5b-csv");
  log("5b CSV 经官方命令行转成 xlsx、中文没乱码");


  await page.locator(`[data-asset="office:${file.id}"]`).hover();
  await page
    .locator(`li:has([data-asset="office:${file.id}"]) [data-action="office-delete-file"]`)
    .click();
  const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await dialog.getByRole("button", { name: "删除文件" }).click();
  await page.locator(`[data-asset="office:${file.id}"]`).waitFor({ state: "detached" });
  await page.locator(`[data-tab="office:${file.id}"]`).waitFor({ state: "detached" });
  assert.equal((await raw(assistant, "GET", `/files/${file.id}`)).status, 404);
  await shot("6-deleted");
  log("6 删除后页签关掉、资产库没有了");

  assert.deepEqual(errors, [], `页面报错：\n${errors.join("\n")}`);
} catch (error) {
  failed = error;
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: join(shots, "failed.png"), fullPage: true })
    .catch(() => {});
} finally {
  await browser?.close();
  if (!process.env.KEEP) {
    for (const id of made) await call(assistant, "DELETE", `/sessions/${id}`).catch(() => null);

    for (const id of (await sessionIds().catch(() => [])).filter((s) => !sessionsBefore.has(s)))
      await call(assistant, "DELETE", `/sessions/${id}`).catch(() => null);
    for (const f of await newFiles().catch(() => []))
      await call(assistant, "DELETE", `/files/${f.id}`).catch(() => null);
  }
}
if (failed) {
  console.error(failed);
  process.exit(1);
}
log("全部通过，截图在", shots);
