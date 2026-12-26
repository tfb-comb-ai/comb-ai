



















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

const ROWS = 3000;
const COLS = "CDEFGHIJKLMN".split("");
const heavyXlsx = async () => {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  );
  const rows = [];
  for (let r = 1; r <= ROWS; r++) {
    const cells = [`<c r="A${r}"><v>${r}</v></c><c r="B${r}"><v>${r * 2}</v></c>`];
    for (const [i, c] of COLS.entries())
      cells.push(
        `<c r="${c}${r}"><f>VLOOKUP(A${r}+${i},$A:$B,2,FALSE)</f><v>${(r + i) * 2}</v></c>`,
      );
    rows.push(`<row r="${r}">${cells.join("")}</row>`);
  }
  zip.file(
    "xl/worksheets/sheet1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join("")}</sheetData></worksheet>`,
  );
  return zip.generateAsync({ type: "uint8array", compression: "STORE" });
};
const formulas = async (bytes) =>
  (
    (await (await JSZip.loadAsync(bytes)).file("xl/worksheets/sheet1.xml").async("string")).match(
      /<f>/g,
    ) ?? []
  ).length;

let browser;
let failed = null;
try {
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
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  const bytes = await heavyXlsx();
  const file = await create("xlsx", "公式很多.xlsx", bytes);
  log(
    "文件",
    file.id,
    `${(bytes.length / 1048576).toFixed(1)} MB`,
    `${await formulas(bytes)} 个公式`,
  );


  const started = Date.now();
  await page.goto(`${base}/?session=${sid}&open=office:${file.id}&tab=office:${file.id}`);

  await page.evaluate(() => {
    let last = performance.now();
    window.__gap = 0;
    setInterval(() => {
      const now = performance.now();
      window.__gap = Math.max(window.__gap, now - last);
      last = now;
    }, 50);
  });
  const pane = page.locator('[data-slot="artifact-pane"][data-office="xlsx"]');
  await pane.locator('[data-slot="craft-quick"]').waitFor();
  await until(
    "打开好了",
    async () => (await page.locator('[data-slot="office-opening"]').count()) === 0,
  );
  log(
    "快速查看出来了",
    `${Date.now() - started} ms`,
    `页面最长卡顿 ${Math.round(await page.evaluate(() => window.__gap))} ms`,
  );
  const frame = () => page.frames().find((f) => f.url().includes("/craft/gridcraft@"));
  const cell = () =>
    frame().evaluate(() => window.gridcraft.execute("sheet.read", { range: "C2", formulas: true }));
  log("C2（快速查看）", JSON.stringify(await cell()));
  await page.screenshot({ path: join(shots, "quick-1-view.png") });


  await page.evaluate(() => (window.__gap = 0));
  await page.locator('[data-slot="craft-editor"]').click({ position: { x: 300, y: 300 } });
  const typed = Date.now();
  await page.keyboard.press("x");
  await pane.locator('[data-slot="craft-quick-loading"]').waitFor();
  await pane.locator('[data-slot="craft-quick-loading"]').waitFor({ state: "detached" });
  assert.equal(await pane.locator('[data-slot="craft-quick"]').count(), 0);
  log(
    "载入原件",
    `${Date.now() - typed} ms`,
    `页面最长卡顿 ${Math.round(await page.evaluate(() => window.__gap))} ms`,
  );
  assert.equal(await pane.getAttribute("data-status"), "saved", "快速查看里打的那一下没进文件");
  log("C2（原件）", JSON.stringify(await cell()));


  await frame().evaluate(() => window.gridcraft.execute("cell.set", { cell: "P1", input: "改过" }));
  await until("存出第 2 版", async () => (await detail(file.id)).versions.length >= 2, 120_000);
  const n = await formulas(await fileOf(file.id, 2));
  log("第 2 版的公式", n);
  assert.ok(n >= ROWS * COLS.length * 0.99, "保存用的是原件（公式都在）");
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
