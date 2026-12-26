















import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR || join(process.cwd(), "codeview-shots");
mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);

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
  return (res.headers.get("content-type") || "").includes("json") ? res.json() : res.text();
};

const space = (await call(api, "GET", "/spaces")).find((s) => s.kind === "team");
assert.ok(space, "没有团队空间");
const session = await call(assistant, "POST", "/sessions", { space_id: space.id });
const sid = session.id;
log("对话", sid);

const early = (promise) =>
  promise.catch(async (error) => {
    if (!process.env.KEEP) {
      await call(assistant, "DELETE", `/sessions/${sid}`).catch(() => null);
    }
    throw error;
  });
const upload = async (name, bytes, type = "text/plain") => {
  const form = new FormData();
  form.append("kind", "document");
  form.append("source", "upload");

  if (typeof bytes === "string") form.append("text", bytes);
  form.append("file", new Blob([bytes], { type }), name);
  return call(assistant, "POST", `/sessions/${sid}/attachments`, form);
};

const MD = [
  "---",
  "title: 冒烟",
  "owner: smoke",
  "---",
  "# 经营说明",
  "",
  "> [!WARNING]",
  "> 毛利不含运费。",
  "",
  "## 口径",
  "",
  "第一段，**粗体**。见 https://example.com/a）。",
  "",
  "![外部图](https://example.com/pixel.png)",
  "",
  "## 流程",
  "",
  "```mermaid",
  "graph TD; A-->B",
  "```",
  "",
  "```sql",
  "select 1",
  "```",
  "",
  "<script>window.__pwned = 1</script>",
].join("\n");
const SQL = Array.from({ length: 80 }, (_, i) =>
  i % 5 === 0
    ? `-- 第 ${i + 1} 行注释`
    : `select region, sum(amount) as total from sales where id = ${i} group by region;`,
).join("\n");
const mdFile = await early(upload("经营说明.md", MD, "text/markdown"));
const sqlFile = await early(upload("sales.sql", SQL));
const binFile = await upload("blob.txt", new Uint8Array([0, 1, 2, 0, 65, 66]), "text/plain").catch(
  () => null,
);

let browser;
let failed = null;
const errors = [];
const external = [];
try {
  browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-gpu"],
    ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
  });
  const contextFor = async (scheme, mode) => {
    const context = await browser.newContext({
      viewport: { width: 1600, height: 1000 },
      locale: "zh-CN",
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    await context.addInitScript(
      ([access, refresh, spaceId, s, m]) => {
        try {
          localStorage.setItem("shuzi.access_token", access);
          localStorage.setItem("shuzi.refresh_token", refresh);
          localStorage.setItem("shuzi.space", spaceId);
          if (s) localStorage.setItem("shuzi.appearance-scheme", s);
          if (m) localStorage.setItem("shuzi.color-mode", m);
        } catch {

        }
      },
      [tokens.access_token, tokens.refresh_token ?? "", space.id, scheme, mode],
    );
    return context;
  };
  const context = await contextFor(null, null);
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) external.push(request.url());
  });
  const shot = (name, p = page) => p.screenshot({ path: join(shots, `${name}.png`) });
  const openFile = async (p, id) => {
    await p.goto(
      `${base}/?session=${sid}&open=${encodeURIComponent(`file:${id}`)}&tab=${encodeURIComponent(`file:${id}`)}`,
      {
        waitUntil: "load",
      },
    );
  };


  log("Markdown 附件");
  await openFile(page, mdFile.id);
  const md = page.locator('[data-slot="file-markdown"]');
  await md.waitFor();
  await page.locator('[data-callout="warning"]').waitFor();
  await page.locator('[data-slot="assistant-mermaid"]').waitFor();
  assert.ok((await page.locator('[data-slot="markdown-toc"] option').count()) >= 3, "目录至少两项");
  assert.equal(
    await page.locator('[data-slot="markdown-frontmatter"]').count(),
    1,
    "frontmatter 收进「文件属性」",
  );
  assert.equal(await page.evaluate(() => window.__pwned), undefined, "Markdown 里的脚本不许执行");
  assert.equal(
    await page.locator('[data-slot="markdown-external-image"]').count(),
    1,
    "外部图片是占位",
  );
  assert.deepEqual(external, [], `打开 Markdown 不许有外部请求：${external.join(", ")}`);
  assert.ok(await page.locator('a[href="https://example.com/a"]').count(), "裸链接停在中文标点前");
  await shot("md-preview");

  await page.evaluate(() => {
    const p = [...document.querySelectorAll('[data-slot="markdown-view"] p')].find((el) =>
      el.textContent.includes("第一段"),
    );
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  const addMd = page.locator('[data-action="markdown-add-to-chat"]');
  if (await addMd.count()) {
    await addMd.click();
    await page.locator('[data-mention-kind="snippet"]').first().waitFor({ timeout: 10_000 });
    const label = await page.locator('[data-mention-kind="snippet"]').first().innerText();
    assert.match(label, /经营说明\.md:12/, `标签带源码行号：${label}`);
    await shot("md-add-to-chat");
  } else log("（这个入口没有接上加进对话）");
  for (const mode of ["source", "split"]) {
    await page.locator(`[data-mode-option="${mode}"]`).click();
    await page
      .locator(`[data-slot="file-markdown"][data-mode="${mode}"] .cm-content`)
      .first()
      .waitFor();
    await shot(`md-${mode}`);
  }

  await page
    .locator('[data-slot="markdown-preview"] [data-action="code-open-tab"]')
    .first()
    .click();
  await page.locator('[data-slot="code-reader"]', { hasText: "code.sql" }).waitFor();
  assert.match(page.url(), /codeblock%3A/, "临时页签进了地址");
  await shot("codeblock-tab");
  await openFile(page, mdFile.id);
  await md.waitFor();

  if ((await md.getAttribute("data-mode")) !== "preview")
    await page.locator('[data-mode-option="preview"]').click();
  await page.locator('[data-slot="markdown-external-image"]').click();
  await page.waitForTimeout(500);
  assert.ok(
    external.some((u) => u.includes("example.com/pixel.png")),
    "点了才去加载外部图片",
  );
  external.length = 0;


  log("SQL 附件");
  await openFile(page, sqlFile.id);
  const reader = page.locator('[data-slot="code-reader"]');
  await reader.locator(".cm-content").waitFor();
  assert.ok(await reader.locator(".cm-line span").count(), "有语法着色");
  await reader.locator('[data-action="code-wrap"]').click();
  assert.equal(
    await reader.locator('[data-action="code-wrap"]').getAttribute("aria-pressed"),
    "true",
  );
  assert.ok(await reader.locator(".cm-lineWrapping").count(), "换行开了");
  await reader.locator('[data-action="code-goto-line"]').click();
  await reader.locator(".cm-gotoLine, .cm-panel input").first().waitFor();
  await page.keyboard.press("Escape");

  const line3 = reader.locator(".cm-line").nth(2);
  await line3.click({ button: "right" });
  await page.locator('[data-action="code-copy-line"]').click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(copied, "sales.sql:3", `复制“路径:行”：${copied}`);

  await reader.locator(".cm-line").nth(1).click();
  await page.keyboard.down("Shift");
  await reader.locator(".cm-line").nth(4).click();
  await page.keyboard.up("Shift");
  await reader.locator('[data-slot="code-selection-bar"]').waitFor();
  await shot("sql-selection");
  const addSql = reader.locator('[data-action="code-add-to-chat"]');
  if (await addSql.count()) {
    await addSql.click();
    await page
      .locator('[data-mention-kind="snippet"]', { hasText: "sales.sql:2-5" })
      .waitFor({ timeout: 10_000 });
  }


  if (binFile) {
    log("二进制附件");
    await openFile(page, binFile.id);
    await page.getByText("二进制文件").first().waitFor();
    await shot("binary");
  } else log("（助手服务不收二进制的 .txt，跳过）");


  const tree = await call(api, "GET", `/spaces/${space.id}/code/tree`).catch(() => null);
  const repoPath = tree?.files?.map((f) => f.path).find((p) => /\.(ya?ml|md|sql)$/.test(p));
  if (repoPath) {
    log("仓库文件页签", repoPath);
    const key = `repofile:${space.id}/${repoPath}@live`;
    await page.goto(
      `${base}/?session=${sid}&open=${encodeURIComponent(key)}&tab=${encodeURIComponent(key)}`,
      {
        waitUntil: "load",
      },
    );
    await page
      .locator('[data-slot="code-reader"] .cm-content, [data-slot="file-markdown"]')
      .first()
      .waitFor();
    await shot("repofile");
  } else log("（这个空间的仓库里没有文本文件，跳过仓库文件页签）");


  log("/docs");
  await page.goto(`${base}/docs`, { waitUntil: "load" });
  await page.locator('[data-slot="markdown-view"]').waitFor();
  await shot("docs");

  await page.goto(`${base}/docs?p=access/json-api`, { waitUntil: "load" });
  await page.locator('[data-action="code-open-tab"]').first().click();
  await page.locator('[data-code-dialog] [data-slot="code-reader"] .cm-content').waitFor();
  await shot("code-dialog");
  await page.keyboard.press("Escape");


  for (const [scheme, mode] of [
    ["vivid-green", "light"],
    ["simple-azure", "light"],
    ["vivid-indigo", "dark"],
  ]) {
    const ctx = await contextFor(scheme, mode);
    const p = await ctx.newPage();
    await openFile(p, sqlFile.id);
    await p.locator('[data-slot="code-reader"] .cm-content').waitFor();
    await p.waitForTimeout(500);
    await shot(`sql-${scheme}-${mode}`, p);
    await ctx.close();
  }
  assert.deepEqual(errors, [], `页面报错：${errors.join(" | ")}`);
} catch (error) {
  failed = error;
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: join(shots, "failure.png") })
    .catch(() => {});
} finally {
  await browser?.close();
  if (!process.env.KEEP) await call(assistant, "DELETE", `/sessions/${sid}`).catch(() => {});
}
if (failed) {
  console.error(failed);
  process.exit(1);
}
log("全部通过，截图在", shots);
