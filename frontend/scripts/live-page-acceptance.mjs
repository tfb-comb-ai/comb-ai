
















import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

import { reportIdOf } from "./code-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));


const user = process.env.SHUZI_USER || "demo_valuation_owner";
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
const call = async (root, method, path, body, { allow = [] } = {}) => {
  const res = await fetch(`${root}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${tokens.access_token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok && !allow.includes(res.status))
    throw new Error(`${method} ${path} → HTTP ${res.status}\n${text.slice(0, 500)}`);
  return { status: res.status, data: text ? JSON.parse(text) : null };
};

const space = (await call(api, "GET", "/spaces")).data.find((s) => s.kind === "personal");
assert.ok(space, "没有个人空间");
const tag = Math.random().toString(36).slice(2, 8);
const CODE = `accept_page_${tag}`;
const NAME = `验收页面 ${tag}`;
const PAGE = `<!doctype html><html data-style="light"><head><meta charset="utf-8"><title>${NAME}</title></head>
<body><main style="padding:24px;font-family:sans-serif">
<section data-card="trend" data-card-title="月度趋势" style="border:1px solid #bbb;padding:12px">
<h2>月度趋势</h2><p>这里以后放趋势图。</p></section>
<section data-card="rank" data-card-title="区域排行" style="border:1px solid #bbb;margin-top:16px;padding:12px">
<h2>区域排行</h2><p>这里以后放排行表。</p></section>
</main></body></html>`;
const code = `/spaces/${space.id}/code`;
const resource = async () => {
  const found = await call(api, "GET", `${code}/resources/dataapp/${CODE}`, undefined, {
    allow: [404],
  });
  return found.status === 404 ? null : found.data;
};
const liveHtml = async () => (await resource())?.definition?.config?.html ?? "";
const sessionsBefore = new Set((await call(assistant, "GET", "/sessions")).data.map((s) => s.id));

let browser;
let failed = null;
try {

  const made = await call(api, "POST", `${code}/apply`, {
    idempotency_key: `accept-${tag}`,
    items: [
      {
        kind: "dataapp",
        code: CODE,
        op: "save",
        name: NAME,
        directory: CODE,
        definition: { kind: "dataapp", binding: null, config: { html: PAGE }, localizations: {} },
        base: {},
      },
    ],
  });
  assert.equal(made.data.state, "applied", JSON.stringify(made.data).slice(0, 300));
  assert.equal(await liveHtml(), PAGE);
  log("数据应用已上线：", CODE);


  browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-gpu"],
    ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1600, height: 950 },
    locale: "zh-CN",
  });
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
  page.setDefaultTimeout(120_000);
  const imports = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/artifacts/import"))
      imports.push(request.postDataJSON());
  });
  await page.goto(`${base}/reports?file=${reportIdOf(space.id, "dataapp", CODE)}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  const live = page.locator('[data-slot="live-page"]');
  const frame = live.frameLocator("iframe");
  await frame.locator('[data-card="trend"]').waitFor({ timeout: 180_000 });
  await live.locator('[data-tool="pick"]').click();
  await live.locator('[data-slot="pick-hint"]').waitFor();
  await frame.locator('[data-card="trend"] h2').hover();
  await frame.locator('[data-card="trend"]').click({ position: { x: 300, y: 8 } });
  const popover = page.locator('[data-slot="pick-popover"]');
  await popover.waitFor();
  await popover
    .locator('[data-slot="pick-input"]')
    .fill("把这张图卡的标题改成「月度营收趋势」，别的模块都别动");
  if (shots) await page.screenshot({ path: join(shots, "accept-1-popover.png") });
  await popover.locator('[data-slot="pick-send"]').click();


  let sid;
  let copy;
  const deadline = Date.now() + 300_000;
  for (;;) {
    assert.ok(Date.now() < deadline, "5 分钟内助手没有改出第 2 版");
    await sleep(3000);
    const fresh = (await call(assistant, "GET", "/sessions")).data.filter(
      (s) => !sessionsBefore.has(s.id),
    );
    if (!fresh.length) continue;
    sid = fresh[0].id;
    const list = (await call(assistant, "GET", `/sessions/${sid}/artifacts`)).data;
    const found = list.find((a) => a.origin?.code === CODE);
    if (!found || found.latest_version < 2) continue;
    copy = (await call(assistant, "GET", `/sessions/${sid}/artifacts/${found.id}`)).data;
    break;
  }

  const pane = page.locator('[data-slot="artifact-pane"]');
  await pane.locator('[data-slot="copy-banner"]').waitFor();
  const publish = pane.locator('[data-slot="copy-publish"]');
  for (let i = 0; i < 180 && !(await publish.isEnabled()); i++) await sleep(1000);
  copy = (await call(assistant, "GET", `/sessions/${sid}/artifacts/${copy.id}`)).data;
  assert.equal(imports.length, 1, "只取了一次副本");
  assert.equal(imports[0].html, PAGE, "交上去的就是线上那份");
  assert.equal(copy.versions[0].source, "import");
  assert.equal(copy.versions[0].content, PAGE, "第 1 版和线上逐字相同");
  const edited = copy.versions.at(-1).content;
  assert.match(edited, /月度营收趋势/, "副本里标题改了");
  assert.match(edited, /data-card="rank"[\s\S]*区域排行/, "另一张图卡还在");
  assert.equal(await liveHtml(), PAGE, "发布之前线上那份不变");
  log(`副本改好了（第 ${copy.latest_version} 版），线上没动`);


  if (shots) await page.screenshot({ path: join(shots, "accept-2-copy.png") });
  await publish.click();
  const card = page.locator('[data-slot="proposal-card"]').last();
  await card.waitFor({ timeout: 300_000 });
  const approve = card.getByRole("button", { name: /批准/ });
  await approve.waitFor({ timeout: 120_000 });
  for (let i = 0; i < 60 && !(await approve.isEnabled()); i++) await sleep(1000);
  assert.equal(
    await card.locator('[data-slot="proposal-warning-liveChanged"]').count(),
    0,
    "线上没被别人改过，不该有警告",
  );
  if (shots) await page.screenshot({ path: join(shots, "accept-3-proposal.png") });
  await approve.click();
  const until = Date.now() + 120_000;
  while (!(await liveHtml()).includes("月度营收趋势")) {
    assert.ok(Date.now() < until, "批准后 2 分钟线上还没变");
    await sleep(2000);
  }
  assert.equal(await liveHtml(), edited, "线上那份就是副本的最新一版");
  if (shots) await page.screenshot({ path: join(shots, "accept-4-published.png") });
  log("发布回去了：线上那份 = 副本最新一版");
} catch (error) {
  failed = error;
} finally {
  await browser?.close();

  try {
    const current = await resource();
    if (current)
      await call(api, "POST", `${code}/apply`, {
        idempotency_key: `accept-del-${tag}`,
        items: [{ kind: "dataapp", code: CODE, op: "delete", base: current.files ?? {} }],
      });
    const fresh = (await call(assistant, "GET", "/sessions")).data.filter(
      (s) => !sessionsBefore.has(s.id),
    );
    for (const s of fresh)
      await call(assistant, "DELETE", `/sessions/${s.id}`, undefined, { allow: [404] });
    await call(api, "DELETE", `${code}/draft`, undefined, { allow: [404, 409] });
    log(`已清理：数据应用 ${CODE}、${fresh.length} 个对话`);
  } catch (error) {
    console.error("清理失败（要手动删）：", CODE, String(error).slice(0, 300));
  }
}
if (failed) {
  console.error(failed);
  process.exit(1);
}
console.log("live page acceptance: ok");
