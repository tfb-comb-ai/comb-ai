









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

  const zip = await JSZip.loadAsync(fixture("sales.xlsx"));
  const sourceRequest = {
    model_id: "demo",
    query: { measures: ["v.amount"], dimensions: ["v.region"] },
  };
  const custom = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="shuzi.sources"><vt:lpwstr>${JSON.stringify(
    [
      {
        sheet: "",
        range: "B2:C5",
        query_id: "q1",
        header: true,
        request: sourceRequest,
        at: "2026-11-21T00:00:00Z",
      },
    ],
  )
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")}</vt:lpwstr></property></Properties>`;
  const sheetName = /<sheet [^>]*name="([^"]+)"/.exec(
    await zip.file("xl/workbook.xml").async("string"),
  )[1];
  zip.file(
    "docProps/custom.xml",
    custom.replace('"sheet":""', `"sheet":${JSON.stringify(sheetName)}`),
  );
  const rels = await zip.file("_rels/.rels").async("string");
  zip.file(
    "_rels/.rels",
    rels.replace(
      "</Relationships>",
      '<Relationship Id="rIdCustom9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>',
    ),
  );
  const types = await zip.file("[Content_Types].xml").async("string");
  zip.file(
    "[Content_Types].xml",
    types.replace(
      "</Types>",
      '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>',
    ),
  );
  const bytes = await zip.generateAsync({ type: "uint8array" });

  browser = await chromium.launch({
    executablePath: process.env.SHOT_CHROME || "/opt/google/chrome/chrome",
    args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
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

  const chats = [];
  await context.route("**/api/v1/assistant/chat", (route) => {
    chats.push(route.request().postDataJSON());
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const file = await create("xlsx", "批注.xlsx", bytes);
  log("文件", file.id, "表", sheetName);
  await page.goto(`${base}/?session=${sid}&open=office:${file.id}&tab=office:${file.id}`);
  const pane = page.locator('[data-slot="artifact-pane"][data-office="xlsx"]');
  await pane.locator('[data-slot="office-sources"]').waitFor();
  const frame = () => page.frames().find((f) => f.url().includes("/craft/gridcraft@"));
  await until("表格打开", async () =>
    frame()?.evaluate(async () => !!(await window.gridcraft?.docInspect().catch(() => null))),
  );
  await sleep(1500);
  const exec = (command, params) =>
    frame().evaluate(([c, p]) => window.gridcraft.execute(c, p), [command, params]);
  const ui = () => frame().evaluate(() => window.gridcraft.uiInspect());
  const iframe = await page.locator('[data-slot="craft-editor"]').boundingBox();
  const bar = page.locator('[data-slot="selection-bar"]');


  const drag = async (from, to) => {
    const [gx, gy] = (await ui()).grid;
    const at = ([r, c]) => [iframe.x + gx + (c - 0.5) * 64 + 4, iframe.y + gy + (r - 0.5) * 20];
    const [x1, y1] = at(from);
    const [x2, y2] = at(to);
    await page.mouse.move(x1, y1);
    await page.mouse.down();
    await page.mouse.move(x2, y2, { steps: 8 });
    await page.mouse.up();
    await bar.waitFor({ timeout: 10_000 });
    return (await frame().evaluate(() => window.gridcraft.docInspect())).selection;
  };


  const first = await drag([2, 2], [4, 3]);
  log("第一处选区", first);
  for (const action of ["note", "shot", "source", "add"])
    assert.equal(
      await bar.locator(`[data-action="selection-${action}"]`).count(),
      1,
      `操作条里有 ${action}`,
    );
  await page.screenshot({ path: join(shots, "notes-1-bar.png") });


  await bar.locator('[data-action="selection-source"]').click();
  const panel = pane.locator('[data-slot="card-source"]');
  await panel.waitFor();
  assert.match(await panel.innerText(), /B2:C5/);
  await page.screenshot({ path: join(shots, "notes-2-source.png") });


  await drag([2, 2], [4, 3]);
  await bar.locator('[data-action="selection-note"]').click();
  const notes = pane.locator('[data-slot="notes-panel"]');
  await notes.waitFor();
  assert.equal(await panel.count(), 0, "批注清单顶掉了数据来源面板");
  const second = await drag([7, 5], [8, 6]);
  log("第二处选区", second);
  assert.equal(
    await bar.locator('[data-action="selection-source"]').count(),
    0,
    "不碰来源区域就没有数据来源",
  );
  await bar.locator('[data-action="selection-note"]').click();
  await until("清单两条", async () => (await notes.locator('[data-slot="note"]').count()) === 2);
  await notes.locator('[data-slot="note"]').first().locator('[data-action="note-locate"]').click();
  await until(
    "定位回第一处",
    async () => (await frame().evaluate(() => window.gridcraft.docInspect())).selection === first,
  );
  await notes.locator('[data-slot="note-text"]').nth(0).fill("金额改成万元");
  await notes.locator('[data-slot="note-text"]').nth(1).fill("这里加一行合计");
  await page.screenshot({ path: join(shots, "notes-3-list.png") });


  await notes.locator('[data-action="notes-send"]').click();
  await until("发出了消息", async () => chats.length > 0, 20_000);
  const body = JSON.stringify(chats[0]);
  assert.ok(body.includes(`1. 〈${sheetName}!${first}〉：金额改成万元`), "第一条");
  assert.ok(body.includes(`2. 〈${sheetName}!${second}〉：这里加一行合计`), "第二条");
  const offices = (body.match(/"kind":"office"/g) || []).length;
  assert.ok(offices >= 2, `上下文带两个 office 选区（${offices}）`);
  log("全部发送：消息和上下文都对");


  await drag([2, 2], [3, 3]);
  await bar.locator('[data-action="selection-shot"]').click();
  await until(
    "输入框里有截图附件",
    async () => (await page.locator("body").innerText()).includes(".png"),
    20_000,
  );
  await page.screenshot({ path: join(shots, "notes-4-shot.png") });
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
