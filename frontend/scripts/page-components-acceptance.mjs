















import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ASK =
  process.env.ASK ||
  (process.env.CATEGORY
    ? "用商品销售的模型做一个经营看板页面：上面几个核心指标，一个毛利率的仪表（模型里没有目标值，直接画毛利率这个比例），一张按月的销售趋势，一张各品类销售额的构成去向清单，一张明细表，再加一个能筛选的条件。"
    : "用商品销售的模型做一个经营看板页面：上面几个核心指标，一张按月的销售趋势，一张各门店（或区域）的对比，一张明细表，再加一个能筛选的条件。");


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
const call = async (root, method, path, { allow = [] } = {}) => {
  const res = await fetch(`${root}${path}`, {
    method,
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });
  const text = await res.text();
  if (!res.ok && !allow.includes(res.status))
    throw new Error(`${method} ${path} → HTTP ${res.status}\n${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
};

const space = (await call(api, "GET", "/spaces")).find((s) => s.kind === "team");
assert.ok(space, "没有团队空间");
const sessionsBefore = new Set((await call(assistant, "GET", "/sessions")).map((s) => s.id));

let browser;
let failed = null;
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
      } catch {

      }
    },
    [tokens.access_token, tokens.refresh_token ?? "", space.id],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  let sid = process.env.SESSION;
  await page.goto(`${base}/${sid ? `?session=${sid}` : ""}`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  const textarea = page.locator('[data-slot="studio-chat"] [data-slot="composer-editor"]');
  await textarea.waitFor({ timeout: 180_000 });
  if (!sid) {
    await textarea.fill(ASK);
    await textarea.press("Enter");
    log("已发送：", ASK);
  }


  const deadline = Date.now() + 600_000;
  while (!process.env.SESSION) {
    assert.ok(Date.now() < deadline, "10 分钟内这一轮没有结束");
    await sleep(4000);
    const fresh = (await call(assistant, "GET", "/sessions")).filter(
      (s) => !sessionsBefore.has(s.id),
    );
    if (!fresh.length) continue;
    sid = fresh[0].id;
    const detail = await call(assistant, "GET", `/sessions/${sid}`);
    const replied = detail.messages.some((m) => m.role === "assistant");
    if (replied && !detail.session.generating) break;
  }
  const detail = await call(assistant, "GET", `/sessions/${sid}`);


  const parts = detail.messages.flatMap((m) => (m.role === "assistant" ? m.parts : []));
  const tools = parts.filter((p) => typeof p.type === "string" && p.type.startsWith("tool-"));
  const steps = tools.map((p) => {
    const name = p.type.slice(5);
    const failedCall = p.state === "output-error";
    let note = "";
    if (name === "page_kit") note = JSON.stringify(p.input ?? {});
    if (name === "write_artifact" || name === "edit_artifact")
      note = failedCall
        ? `打回：${String(p.errorText ?? "").slice(0, 300)}`
        : `第 ${p.output?.version} 版${p.output?.notes ? `，修正：${p.output.notes.join("；")}` : ""}`;
    else if (failedCall) note += ` 失败：${String(p.errorText ?? "").slice(0, 200)}`;
    return `${name}${failedCall ? " ✗" : ""} ${note}`.trim();
  });
  log(`这一轮共 ${tools.length} 次工具调用：`);
  for (const step of steps) console.log("   ", step);


  const artifacts = (await call(assistant, "GET", `/sessions/${sid}/artifacts`)).filter(
    (a) => a.kind === "html",
  );
  assert.ok(artifacts.length, "这一轮没有写出 html 页面");
  const artifact = await call(assistant, "GET", `/sessions/${sid}/artifacts/${artifacts[0].id}`);
  const html = artifact.versions.at(-1).content;
  const used = [...html.matchAll(/data-sz="([^"]+)"/g)].map((m) => m[1]);
  log(`页面第 ${artifact.latest_version} 版，${html.length} 字符；组件：${used.join("、")}`);
  assert.ok(used.length >= 4, `组件太少：${used.join("、")}`);
  assert.match(html, /id="sz-queries"/, "没有查询声明");
  assert.ok(
    tools.some((p) => p.type === "tool-page_kit" && p.input?.component),
    "没有调 page_kit(component=…) 取参数表",
  );

  const kitCalls = tools
    .filter((p) => p.type === "tool-page_kit")
    .map((p) => (p.input?.component ? "component" : p.input?.category ? "category" : "directory"));
  log(`page_kit 调用顺序：${kitCalls.join(" → ")}`);
  if (process.env.CATEGORY) {
    const first = (kind) => kitCalls.indexOf(kind);
    assert.ok(first("directory") >= 0, "没有先看目录 page_kit()");
    assert.ok(first("category") > first("directory"), "看完目录没有按类别取 page_kit(category=…)");
    assert.ok(kitCalls.lastIndexOf("component") > first("category"), "按类别取之后没有取参数表");
    assert.ok(
      used.some((key) => key.startsWith("gauge@")),
      `没有用完成度仪表：${used.join("、")}`,
    );
  }
  const handDrawn = (html.match(/setOption\(|echarts\.init\(|shuzi\.chart\(/g) ?? []).length;
  log(`手写的画图调用：${handDrawn} 处`);
  assert.equal(handDrawn, 0, "标准图卡不该有手写的画图脚本");


  const pane = page.locator('[data-slot="artifact-pane"]');

  const card = page.locator('[data-slot="studio-chat"] [data-slot="artifact-card"]').last();
  await card.waitFor({ timeout: 60_000 });
  if (!(await pane.count())) await card.click();
  await pane.locator("iframe").waitFor({ timeout: 60_000 });
  const frame = pane.frameLocator("iframe");
  await frame.locator("[data-sz]").first().waitFor({ timeout: 60_000 });
  let states = [];
  for (let i = 0; i < 60; i++) {
    states = await frame.locator("[data-sz]").evaluateAll((nodes) =>
      nodes.map((n) => ({
        key: n.getAttribute("data-sz"),
        card: n.getAttribute("data-card"),
        state: n.getAttribute("data-sz-state"),
        text: n.getAttribute("data-sz-state") === "error" ? n.textContent.trim().slice(0, 200) : "",
      })),
    );
    if (states.length && states.every((s) => s.state && s.state !== "loading")) break;
    await sleep(1000);
  }
  await sleep(1500);
  if (shots) await page.screenshot({ path: join(shots, "components-acceptance.png") });
  for (const s of states) console.log("   ", s.key, s.card, s.state, s.text);
  const bad = states.filter((s) => s.state !== "ready" && s.state !== "empty");
  assert.equal(bad.length, 0, `有图卡没画出来：${JSON.stringify(bad)}`);
  assert.ok(states.filter((s) => s.state === "ready").length >= 4, "画出来的图卡太少");
  log(
    `浏览器里 ${states.length} 张图卡：${states.filter((s) => s.state === "ready").length} 张 ready`,
  );
} catch (error) {
  failed = error;
} finally {
  await browser?.close();
  try {
    const fresh = (await call(assistant, "GET", "/sessions")).filter(
      (s) => !sessionsBefore.has(s.id),
    );
    if (process.env.SESSION) log("核对的是已有对话，不清理");
    else if (process.env.KEEP) log(`保留对话：${fresh.map((s) => s.id).join("、")}`);
    else {
      for (const s of fresh) await call(assistant, "DELETE", `/sessions/${s.id}`, { allow: [404] });
      log(`已清理：${fresh.length} 个对话`);
    }
  } catch (error) {
    console.error("清理失败（要手动删这次对话）：", String(error).slice(0, 300));
  }
}
if (failed) {
  console.error(failed);
  process.exit(1);
}
console.log("page components acceptance: ok");
