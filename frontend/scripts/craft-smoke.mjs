
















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
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;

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

const xmlText = async (bytes) => {
  const zip = await JSZip.loadAsync(bytes);
  const parts = await Promise.all(
    Object.values(zip.files)
      .filter((f) => f.name.endsWith(".xml"))
      .map((f) => f.async("string")),
  );
  return parts.join("\n");
};

const CASES = [
  { format: "xlsx", app: "gridcraft", name: "销售分析.xlsx", fixture: "sales.xlsx" },
  { format: "docx", app: "wordcraft", name: "经营月报.docx", fixture: "report.docx" },
  { format: "pptx", app: "deckcraft", name: "经营回顾.pptx", fixture: "review.pptx" },
].filter((c) => !only || only.includes(c.format));

let browser;
let failed = null;
const errors = [];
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
  page.setDefaultTimeout(120_000);
  page.on("pageerror", (error) => errors.push(error.message));
  if (process.env.DEBUG)
    page.on("framenavigated", (f) => f !== page.mainFrame() && log("frame", f.url().slice(0, 120)));
  const site = new URL(base);
  const external = [];
  page.on("request", (r) => {
    const url = r.url();
    if (/^(data|blob):/.test(url)) return;
    const u = new URL(url);
    if (u.hostname !== site.hostname || u.port !== site.port) external.push(url);
  });
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });

  for (const c of CASES) {
    const file = await create(c.format, c.name, fixture(c.fixture));
    log(c.format, "文件", file.id);
    const puts = [];
    const onRequest = (r) => {

      if (
        r.method() === "PUT" &&
        r.url().includes(`/files/${file.id}`) &&
        !r.url().includes("/presence")
      )
        puts.push(r.url());
    };
    page.on("request", onRequest);
    await page.goto(`${base}/?session=${sid}&open=office:${file.id}&tab=office:${file.id}`, {
      waitUntil: "load",
    });
    const pane = page.locator(`[data-slot="artifact-pane"][data-office="${c.format}"]`);
    const iframe = pane.locator(`iframe[data-slot="craft-editor"][data-app="${c.app}"]`);
    await iframe.waitFor();
    assert.match(
      await iframe.getAttribute("src"),
      new RegExp(`^/craft/${c.app}@[\\d.]+/index\\.html\\?host=parent`),
    );

    const frame = () =>
      page
        .frames()
        .filter((f) => !f.isDetached() && f.url().includes(`/craft/${c.app}@`))
        .at(-1);
    const inspect = () => frame().evaluate((a) => window[a].docInspect(), c.app);
    const exec = (id, params = {}) =>
      frame().evaluate(([a, id, p]) => window[a].execute(id, p), [c.app, id, params]);
    const stem = c.name.replace(/\.[^.]+$/, "");
    await until("文件在编辑器里打开", async () => {
      const doc = await inspect().catch(() => null);
      return (
        doc &&
        (c.app === "wordcraft" ? (doc.blocks ?? []).length > 0 : JSON.stringify(doc).includes(stem))
      );
    });
    await sleep(1500);
    const openedCells = (await inspect()).sheets?.[0]?.cells;
    await shot(`${c.format}-1-open`);
    assert.equal(await pane.getAttribute("data-status"), "saved", "刚打开不该算有修改");
    assert.equal(puts.length, 0, "刚打开不该自动保存");


    const box = await iframe.boundingBox();
    const text = `中文冒烟${Date.now() % 10000}`;
    if (c.app === "gridcraft") {
      await page.mouse.click(box.x + 400, box.y + 400);
      await exec("edit.goTo", { reference: "A20" });
      await page.keyboard.insertText(text);
      await sleep(300);
      await page.keyboard.press("Enter");
    } else if (c.app === "wordcraft") {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await exec("select.text", { text: "本月销售额" });
      await page.keyboard.insertText(text);
    } else {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      const doc = await inspect();
      const slide = await exec("slide.inspect", { index: 0 });
      const shape = slide.shapes.find((s) => typeof s.text === "string" && s.text);
      assert.ok(shape, `演示第 1 页没有带文字的元素：${JSON.stringify(doc).slice(0, 200)}`);
      await exec("text.edit", { id: shape.id, end: true });
      await page.keyboard.insertText(text);
      await page.keyboard.press("Escape");
    }
    const deadline = Date.now() + 60_000;
    while (
      Date.now() < deadline &&
      !(puts.length && (await pane.getAttribute("data-status")) === "saved")
    )
      await sleep(500);
    if (!puts.length) {
      await shot(`${c.format}-2-not-saved`);
      const doc = await inspect();
      throw new Error(
        `打字之后没有自动保存（页签状态 ${await pane.getAttribute("data-status")}，应用 dirty=${doc.dirty ?? doc.canUndo}，撤销 ${JSON.stringify(doc.undo ?? null).slice(0, 200)}）`,
      );
    }
    const saved = await detail(file.id);
    assert.ok(saved.latest_version >= 2, "自动保存出了新的一版");
    const xml = await xmlText(await fileOf(file.id, saved.latest_version));
    assert.ok(xml.includes(text), `存下来的 ${c.format} 里没有打进去的「${text}」`);
    log(c.format, `自动保存：第 ${saved.latest_version} 版，里面有「${text}」`);
    await shot(`${c.format}-2-typed`);


    if (c.app === "gridcraft") {
      await exec("edit.goTo", { reference: "A1" });
      await page.mouse.move(box.x + 120, box.y + 260);
      await page.mouse.down();
      await page.mouse.move(box.x + 330, box.y + 340, { steps: 8 });
      await page.mouse.up();
    } else if (c.app === "wordcraft") {
      await page.mouse.move(box.x + box.width / 2 - 200, box.y + 320);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 100, box.y + 320, { steps: 8 });
      await page.mouse.up();
    } else {

      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 - 40);
    }
    const bar = page.locator('[data-slot="selection-bar"]');
    await bar.waitFor({ timeout: 10_000 }).then(
      () => log(c.format, "选中操作条出现了"),
      async () => {
        await shot(`${c.format}-3-no-bar`);
        throw new Error(
          `${c.format}：选中之后没有弹出操作条（docInspect：${JSON.stringify((await inspect()).selection).slice(0, 300)}）`,
        );
      },
    );
    await shot(`${c.format}-3-bar`);
    await page.keyboard.press("Escape");


    await call(assistant, "POST", `/files/${file.id}/rollback`, { version: 1 });
    await until("回滚出的新一版重新打开", async () => {
      const doc = await inspect().catch(() => null);
      if (!doc) return false;

      if (c.app === "gridcraft") return doc.sheets?.[0]?.cells === openedCells;
      return JSON.stringify(doc).length > 200 && !JSON.stringify(doc).includes(text);
    }).catch(async (error) => {
      await shot(`${c.format}-4-not-reopened`);
      const bar = await page
        .locator('[data-slot="office-readonly"]')
        .count()
        .then((n) => (n ? "在看旧版本" : "跟着最新"))
        .catch(() => "?");
      throw new Error(
        `${error.message}（页签状态 ${await pane.getAttribute("data-status")}，版本选择 ${bar}）`,
      );
    });
    log(c.format, "回滚出的新一版重新打开了");
    await shot(`${c.format}-4-reopened`);


    const tiers = await pane.locator('[data-slot="office-tier-switch"]').count();
    if (tiers) {
      assert.ok(await pane.locator('[data-tier="standard"]').count(), "切换里有标准 Office");
      log(c.format, "标准 / 高阶切换还在");
    } else log(c.format, "没启用高阶 Office：只有“标准 Office”标记");
    page.off("request", onRequest);
  }
  assert.deepEqual(external, [], "打开 / 编辑期间有外部请求");
  assert.deepEqual(errors, [], "页面报错");
  log("Craft 冒烟通过");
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
