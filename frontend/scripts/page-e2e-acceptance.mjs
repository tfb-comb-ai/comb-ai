




















import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const repo = fileURLToPath(new URL("../../", import.meta.url));

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const wanted = process.env.STEPS ? new Set(process.env.STEPS.split(",").map(Number)) : null;
const runs = (n) => !wanted || wanted.has(n);

const BUDGET = { input: 300_000, requests: 7, chars: 170_000 };
const ASK =
  "用商品销售的模型做一个经营看板页面：上面几个核心指标，一张按月的销售趋势，一张各门店（或区域）的对比，一张明细表，再加一个能筛选的条件。";





const credentials = JSON.parse(
  readFileSync(
    process.env.SHUZI_CREDENTIALS || join(homedir(), ".local/state/shuzi-demo/credentials.json"),
    "utf8",
  ),
);
async function signIn(code) {
  const account = credentials.accounts.find((a) => a.code === code);
  assert.ok(account, `凭据文件里没有账号 ${code}`);
  const res = await fetch(`${api}/auth/password`, {
    method: "POST",
    body: new URLSearchParams({ username: account.code, password: account.password }),
  });
  assert.ok(res.ok, `登录失败：HTTP ${res.status}`);
  return { code, tokens: await res.json() };
}
const author = await signIn(process.env.SHUZI_USER || "demo_sales_owner");
const publisher = await signIn(process.env.SHUZI_PUBLISHER || "demo_valuation_owner");
let who = author;
const call = async (root, method, path, body, { allow = [] } = {}) => {
  const res = await fetch(`${root}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${who.tokens.access_token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok && !allow.includes(res.status))
    throw new Error(`${method} ${path} → HTTP ${res.status}\n${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
};
author.space = (await call(api, "GET", "/spaces")).find((s) => s.name.includes("商品销售"));
assert.ok(author.space, `${author.code} 没有商品销售空间`);
author.before = new Set((await call(assistant, "GET", "/sessions")).map((s) => s.id));
who = publisher;
publisher.space = (await call(api, "GET", "/spaces")).find((s) => s.kind === "personal");
assert.ok(
  (await call(api, "GET", `/spaces/${publisher.space.id}/code`)).apply_ready,
  `${publisher.code} 的个人空间不能直接应用`,
);
publisher.before = new Set((await call(assistant, "GET", "/sessions")).map((s) => s.id));
publisher.me = await call(api, "GET", "/auth/me");
who = author;
const tag = Date.now().toString(36);


const results = [];
const record = (step, status, data) => {
  results.push({ step, status, ...data });
  log(`${status === "通过" ? "✓" : status === "部分" ? "△" : "✗"} 第 ${step} 步：${status}`);
};
const shot = async (page, name) => {
  if (!shots) return null;
  const path = join(shots, `${name}.png`);
  await page.screenshot({ path }).catch(() => {});
  return path;
};


function stepsOf(messages) {
  const parts = messages.flatMap((m) => (m.role === "assistant" ? m.parts : []));
  return parts
    .filter((p) => typeof p.type === "string" && p.type.startsWith("tool-"))
    .map((p) => {
      const name = p.type.slice(5);
      const failed = p.state === "output-error";
      let note = "";
      if (name === "page_kit") note = JSON.stringify(p.input ?? {});
      else if (name === "write_artifact" || name === "edit_artifact")
        note = failed
          ? `打回：${String(p.errorText ?? "").slice(0, 300)}`
          : `第 ${p.output?.version} 版${p.output?.notes ? `，修正：${p.output.notes.join("；")}` : ""}`;
      else if (failed) note = `失败：${String(p.errorText ?? "").slice(0, 200)}`;
      return { name, failed, note };
    });
}
const textOf = (messages) =>
  messages
    .filter((m) => m.role === "assistant")
    .flatMap((m) => m.parts)
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("\n");


async function waitTurn(sid, before, started, limit = 600_000) {
  const deadline = Date.now() + limit;
  for (;;) {
    assert.ok(Date.now() < deadline, `${limit / 60_000} 分钟内这一轮没有结束`);
    await sleep(3000);
    const detail = await call(assistant, "GET", `/sessions/${sid}`, undefined, { allow: [404] });
    if (!detail) continue;
    const fresh = detail.messages.slice(before.count);
    if (!fresh.some((m) => m.role === "assistant") || detail.session.generating) continue;
    const usage = detail.usage_total ?? {};
    return {
      detail,
      messages: fresh,
      tools: stepsOf(fresh),
      text: textOf(fresh),
      seconds: Math.round((Date.now() - started) / 1000),
      tokens: {
        input: (usage.input_tokens ?? 0) - (before.usage?.input_tokens ?? 0),
        output: (usage.output_tokens ?? 0) - (before.usage?.output_tokens ?? 0),
      },

      requests: fresh.flatMap((m) => m.usage?.steps ?? []),
    };
  }
}
const snapshot = async (sid) => {
  const detail = await call(assistant, "GET", `/sessions/${sid}`);
  return { count: detail.messages.length, usage: detail.usage_total };
};
const firstPass = (tools) => !tools.some((t) => t.failed);
const toolLine = (tools) =>
  tools.map((t) => `${t.name}${t.failed ? "✗" : ""}${t.note ? `(${t.note})` : ""}`).join(" → ");

const artifactsOf = async (sid) => call(assistant, "GET", `/sessions/${sid}/artifacts`);
const artifactDetail = (sid, aid) => call(assistant, "GET", `/sessions/${sid}/artifacts/${aid}`);

function onlyTagChanged(before, after) {
  let p = 0;
  while (p < before.length && before[p] === after[p]) p++;
  let s = 0;
  while (
    s < before.length - p &&
    s < after.length - p &&
    before[before.length - 1 - s] === after[after.length - 1 - s]
  )
    s++;
  const open = before.lastIndexOf("<", p);
  const closeOld = before.indexOf(">", before.length - s - 1);
  const openNew = after.lastIndexOf("<", p);
  const closeNew = after.indexOf(">", after.length - s - 1);
  const oldTag = before.slice(open, closeOld + 1);
  const newTag = after.slice(openNew, closeNew + 1);
  const single = !oldTag.slice(1).includes("<") && !newTag.slice(1).includes("<");
  return { single, oldTag, newTag };
}

function cardAttrs(html, card) {
  const m = html.match(new RegExp(`<[a-z]+[^>]*data-card="${card}"[^>]*>`));
  if (!m) return null;
  return Object.fromEntries([...m[0].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
}
function queriesOf(html) {
  const m = html.match(/<script type="application\/json" id="sz-queries">([\s\S]*?)<\/script>/);
  try {
    return m ? JSON.parse(m[1]) : {};
  } catch {
    return {};
  }
}
const h1Text = (html) =>
  (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "").replace(/<[^>]+>/g, "").trim();


function seedSession(w, title, content) {
  const code = `
import asyncio, sys
sys.path.insert(0, ${JSON.stringify(join(repo, "assistant"))})
from shuzi_assistant.db import Database
from shuzi_assistant.models import SessionRow
from shuzi_assistant import store
tenant, user, space, title = sys.argv[1:5]
content = sys.stdin.read()
url = [l.split("=", 1)[1].strip() for l in open(${JSON.stringify(join(repo, "backend/.env"))}) if l.startswith("DATABASE_URL=")][0]
async def main():
    db = Database(url)
    async with db.session() as s:
        row = SessionRow(tenant_id=tenant, user_id=user, space_id=space, title=title)
        s.add(row); await s.flush()
        art = await store.create_artifact(s, row.id, "html", title, content)
        print(row.id, art.id)
    await db.dispose()
asyncio.run(main())
`;
  const out = execFileSync(
    join(repo, "assistant/.venv/bin/python"),
    ["-c", code, w.me.tenant_id, w.me.actor_id, w.space.id, title],
    { encoding: "utf8", input: content },
  ).trim();
  const [s, a] = out.split(/\s+/);
  return { sid: s, aid: a };
}

const cleanupDataApps = [];
const mine = new Set();
let browser;
let page;
let fatal = null;
let sid = process.env.SESSION ?? null;
let aid = null;
try {
  browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-gpu"],
    ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
  });
  const consoleErrors = [];
  let pane, frame, toolbar, composer, popover;

  const actAs = async (w) => {
    who = w;
    if (page) await page.context().close();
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
      [w.tokens.access_token, w.tokens.refresh_token ?? "", w.space.id],
    );
    page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on("pageerror", (e) => consoleErrors.push(String(e).slice(0, 300)));
    pane = page.locator('[data-slot="artifact-pane"]');
    frame = page.frameLocator('[data-slot="artifact-pane"] iframe');
    toolbar = pane.locator('[data-slot="page-toolbar"]');
    composer = page.locator('[data-slot="studio-chat"] [data-slot="composer-editor"]');
    popover = page.locator('[data-slot="pick-popover"]');
    editTool = toolbar.locator('[data-tool="edit"]');
    pickTool = toolbar.locator('[data-tool="pick"]');
    panel = pane.locator('[data-slot="edit-panel"]');
  };
  let editTool, pickTool, panel;
  await actAs(author);
  const openArtifact = async (s, a) => {
    await page.goto(`${base}/?session=${s}&open=artifact:${a}&tab=artifact:${a}`, {
      waitUntil: "domcontentloaded",
      timeout: 180_000,
    });
    await pane.locator("iframe").waitFor({ timeout: 120_000 });
  };
  const cardStates = async () =>
    frame.locator("[data-sz]").evaluateAll((nodes) =>
      nodes.map((n) => ({
        key: n.getAttribute("data-sz"),
        card: n.getAttribute("data-card"),
        state: n.getAttribute("data-sz-state"),
        text: n.getAttribute("data-sz-state") === "error" ? n.textContent.trim().slice(0, 200) : "",
      })),
    );
  const settle = async () => {
    let states = [];
    for (let i = 0; i < 90; i++) {
      states = await cardStates();
      if (states.length && states.every((s) => s.state && s.state !== "loading")) break;
      await sleep(1000);
    }
    await sleep(1200);
    return states;
  };
  const latest = async () => {
    const d = await artifactDetail(sid, aid);
    return { version: d.latest_version, html: d.versions.at(-1).content, detail: d };
  };
  const until = async (fn, what, ms = 30_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const got = await fn();
      if (got) return got;
      if (Date.now() > end) throw new Error(`等不到：${what}`);
      await sleep(250);
    }
  };


  if (!sid) {
    const t0 = Date.now();
    await page.goto(`${base}/`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await composer.waitFor({ timeout: 180_000 });
    await composer.fill(ASK);
    await composer.press("Enter");
    log("已发送：", ASK);

    await page.waitForFunction(() => new URLSearchParams(location.search).get("session"), null, {
      timeout: 60_000,
    });
    sid = new URL(page.url()).searchParams.get("session");
    mine.add(sid);
    const turn = await waitTurn(sid, { count: 0, usage: {} }, t0);
    const html0 = (await artifactsOf(sid)).filter((a) => a.kind === "html");
    assert.ok(html0.length, `这一轮没有写出 html 页面：${turn.text.slice(0, 300)}`);
    aid = html0[0].id;
    const { html, version } = await latest();
    const used = [...html.matchAll(/data-sz="([^"]+)"/g)].map((m) => m[1]);
    const handDrawn = (html.match(/setOption\(|echarts\.init\(|shuzi\.chart\(/g) ?? []).length;
    await openArtifact(sid, aid);
    const states = await settle();
    const bad = states.filter((s) => s.state !== "ready" && s.state !== "empty");
    const evidence = await shot(page, "1-dashboard");
    const problems = [];
    if (used.length < 4) problems.push(`组件太少：${used.join("、")}`);
    if (handDrawn) problems.push(`手写画图 ${handDrawn} 处`);
    if (bad.length) problems.push(`没画出来：${JSON.stringify(bad)}`);



    const budget = {
      input: Number(process.env.MAX_INPUT_TOKENS || BUDGET.input),
      requests: Number(process.env.MAX_REQUESTS || BUDGET.requests),
      chars: Number(process.env.MAX_REQUEST_CHARS || BUDGET.chars),
    };
    const sizes = turn.requests.map((r) => Object.values(r.chars ?? {}).reduce((a, b) => a + b, 0));
    if (turn.tokens.input > budget.input)
      problems.push(`输入 token ${turn.tokens.input} 超过预算 ${budget.input}`);
    if (turn.requests.length > budget.requests)
      problems.push(`请求了大模型 ${turn.requests.length} 次，超过 ${budget.requests}`);
    if (Math.max(0, ...sizes) > budget.chars)
      problems.push(`单次请求最大 ${Math.max(...sizes)} 字符，超过 ${budget.chars}`);
    const kits = turn.tools.filter((t) => t.name === "page_kit").map((t) => t.note);
    if (new Set(kits).size !== kits.length)
      problems.push(`page_kit 同样的参数取了不止一次：${kits.join(" ")}`);
    log(
      "每次请求（输入 / 命中缓存 / 输出 token，字符）：",
      turn.requests.map((r, i) => `#${i + 1} ${r.in}/${r.cached}/${r.out} ${sizes[i]}`).join("  "),
    );
    record(1, problems.length ? "失败" : "通过", {
      tools: toolLine(turn.tools),
      firstPass: firstPass(turn.tools),
      seconds: turn.seconds,
      tokens: turn.tokens,
      detail: `第 ${version} 版，组件 ${used.join("、")}；图卡 ${states.length} 张，ready ${states.filter((s) => s.state === "ready").length}`,
      problems,
      evidence,
    });
    assert.ok(!bad.length && used.length, "看板没做出来，后面的步骤没法走");
  } else {
    aid = (await artifactsOf(sid)).find((a) => a.kind === "html" && !a.origin)?.id;
    assert.ok(aid, `对话 ${sid} 里没有 html 页面`);
    await openArtifact(sid, aid);
    await settle();
    log("沿用对话", sid, "的页面", aid);
  }
  const field = (name) => panel.locator(`[data-field="${name}"]`);
  const exitEdit = async () => {
    if ((await panel.count()) && (await panel.locator('[data-action="edit-close"]').count()))
      await panel.locator('[data-action="edit-close"]').click();
    if ((await editTool.getAttribute("aria-pressed")) === "true") await editTool.click();
    await sleep(2500);
  };


  if (runs(2)) {
    const t0 = Date.now();
    const problems = [];
    const facts = [];
    try {
      await openArtifact(sid, aid);
      await settle();
      const before = await latest();
      await editTool.click();
      await pane.locator('[data-slot="edit-hint"]').waitFor();
      const heading = (await frame.locator("h1").count()) ? "h1" : "h2";
      await frame.locator(heading).first().click();
      await panel.waitFor();
      const size = field("box.font-size").locator("input");
      await until(async () => /^\d/.test(await size.inputValue()), "字号框显示实际的数", 10_000);
      const size0 = Number(await size.inputValue());
      facts.push(`标题字号框显示 ${size0}`);
      if (await size.getAttribute("placeholder")) problems.push("字号框还有占位提示");
      await size.focus();
      await size.press("ArrowUp");
      await until(
        async () => (await latest()).version > before.version,
        "停手后自动保存出新版本",
        15_000,
      );
      const after = await latest();
      const diff = onlyTagChanged(before.html, after.html);
      facts.push(
        `第 ${before.version} → ${after.version} 版，改的标签：${diff.newTag.slice(0, 120)}`,
      );
      if (!diff.single)
        problems.push(
          `改动不止一个标签：${diff.oldTag.slice(0, 80)} → ${diff.newTag.slice(0, 80)}`,
        );
      if (!new RegExp(`font-size: ?${size0 + 1}px`).test(diff.newTag))
        problems.push(`新标签里没有 font-size ${size0 + 1}px：${diff.newTag.slice(0, 160)}`);
      if (/data-sz-src/.test(after.html)) problems.push("存下来的有 data-sz-src");
      await shot(page, "2a-font-size");
      await panel.locator('[data-action="edit-close"]').click();
      await sleep(600);


      const chart = frame
        .locator('[data-sz^="trend@"], [data-sz^="bar@"], [data-sz^="combo@"]')
        .first();
      const chartCard = await chart.getAttribute("data-card");
      await chart.click({ position: { x: 40, y: 60 } });
      await panel.waitFor();
      if (await panel.locator('[data-tab="props"]').count())
        await panel.locator('[data-tab="props"]').click();
      const height = field("height").locator("input");
      await height.waitFor({ timeout: 10_000 });
      const h0 = Number(await height.inputValue()) || 300;
      const h1 = h0 + 40;
      const beforeH = (await latest()).html;
      await height.fill(String(h1));
      await height.blur();

      await until(
        async () => cardAttrs((await latest()).html, chartCard)?.["data-height"] === String(h1),
        "改高度后存进去",
        15_000,
      );
      const afterH = await latest();
      const attrs = cardAttrs(afterH.html, chartCard);
      facts.push(`图卡 ${chartCard} 高度 ${h0} → ${attrs?.["data-height"]}`);
      if (attrs?.["data-height"] !== String(h1)) problems.push(`data-height 不是 ${h1}`);
      const diffH = onlyTagChanged(beforeH, afterH.html);
      if (!diffH.single) problems.push("改高度改动不止一个标签");

      await panel.locator('[data-tab="query"]').click();
      const what = panel.locator('[data-slot="card-source-what"]').first();
      await what.waitFor({ timeout: 15_000 });
      const whatText = (await what.innerText()).replace(/\s+/g, " ");
      facts.push(`查询页签：${whatText.slice(0, 160)}`);
      if (!/商品销售/.test(whatText)) problems.push("查询页签没写语义模型名");
      if (await panel.locator('[data-slot="card-source-declared"]').count())
        problems.push("查询页签退回了“页面里声明的查询”（没有取数记录）");
      await shot(page, "2b-query-tab");
      await exitEdit();
    } catch (error) {
      problems.push(String(error.message ?? error).slice(0, 300));
      await shot(page, "2-failed");
    }
    record(2, problems.length ? (facts.length > 2 ? "部分" : "失败") : "通过", {
      seconds: Math.round((Date.now() - t0) / 1000),
      detail: facts.join("；"),
      problems,
      evidence: shots && join(shots, "2b-query-tab.png"),
    });
  }


  if (runs(3)) {
    const t0 = Date.now();
    const problems = [];
    const facts = [];
    let turn = null;
    try {
      await openArtifact(sid, aid);
      await settle();
      const before = await latest();
      const chart = await frame
        .locator('[data-sz^="trend@"], [data-sz^="combo@"]')
        .first()
        .getAttribute("data-card");
      const table = await frame.locator('[data-sz^="table@"]').first().getAttribute("data-card");
      const oldTitle = h1Text(before.html);
      const NOTES = [
        ["h1", `标题改短一点（现在是“${oldTitle}”），不超过 6 个字`],
        [`[data-card="${chart}"]`, "这张图换成柱图"],
        [`[data-card="${table}"]`, "这张明细表只保留交易日期和净销售收入两列"],
      ];
      await pickTool.click();
      for (const [selector] of NOTES) {
        await frame
          .locator(selector)
          .first()
          .dispatchEvent("click", { altKey: true, detail: 1, bubbles: true, cancelable: true });
        await popover.waitFor();
        await popover.locator('[data-slot="pick-note"]').click();
        await popover.waitFor({ state: "detached" });
      }
      const notesPanel = pane.locator('[data-slot="notes-panel"]');
      await notesPanel.waitFor();
      assert.equal(await notesPanel.locator('[data-slot="note"]').count(), 3, "清单里三条");
      for (const [index, [, text]] of NOTES.entries())
        await notesPanel.locator('[data-slot="note-text"]').nth(index).fill(text);
      await shot(page, "3a-notes");
      const snap = await snapshot(sid);
      const sent = Date.now();
      await notesPanel.locator('[data-action="notes-send"]').click();
      turn = await waitTurn(sid, snap, sent);
      const after = await latest();
      facts.push(`第 ${before.version} → ${after.version} 版`);
      if (after.version === before.version) problems.push("没有改出新版本");
      const newTitle = h1Text(after.html);
      const t1 = newTitle && newTitle.length <= 6 && newTitle !== oldTitle;
      facts.push(`① 标题“${oldTitle}”→“${newTitle}”${t1 ? " ✓" : " ✗"}`);
      if (!t1) problems.push(`① 标题没改短到 6 个字以内：${newTitle}`);
      const chartAttrs = cardAttrs(after.html, chart);
      const toBar =
        (chartAttrs && /^bar@/.test(chartAttrs["data-sz"] ?? "")) ||
        (chartAttrs && /bar/.test(chartAttrs["data-series-types"] ?? ""));
      facts.push(
        `② 图卡 ${chart}：${chartAttrs?.["data-sz"] ?? "（找不到这张图卡）"}${toBar ? " ✓" : " ✗"}`,
      );
      if (!toBar)
        problems.push(`② 图没换成柱图：${JSON.stringify(chartAttrs ?? null).slice(0, 200)}`);
      const tableAttrs = cardAttrs(after.html, table);
      let cols = null;
      if (tableAttrs?.["data-columns"]) cols = tableAttrs["data-columns"].split(",").length;
      else if (tableAttrs) {
        const q = queriesOf(after.html)[tableAttrs["data-query"]]?.request?.query ?? {};
        cols =
          (q.measures?.length ?? 0) +
          (q.dimensions?.length ?? 0) +
          (q.timeDimensions ?? []).filter((t) => t.granularity).length;
      }
      facts.push(`③ 明细表 ${table}：${cols} 列${cols === 2 ? " ✓" : " ✗"}`);
      if (cols !== 2) problems.push(`③ 明细表不是两列：${cols}`);
      await openArtifact(sid, aid);
      const states = await settle();
      const bad = states.filter((s) => s.state !== "ready" && s.state !== "empty");
      if (bad.length) problems.push(`改完有图卡没画出来：${JSON.stringify(bad).slice(0, 300)}`);
      await shot(page, "3b-after-notes");
    } catch (error) {
      problems.push(String(error.message ?? error).slice(0, 300));
      await shot(page, "3-failed");
    }
    record(3, problems.length ? (turn ? "部分" : "失败") : "通过", {
      tools: turn && toolLine(turn.tools),
      firstPass: turn && firstPass(turn.tools),
      seconds: turn?.seconds ?? Math.round((Date.now() - t0) / 1000),
      tokens: turn?.tokens,
      detail: facts.join("；"),
      problems,
      evidence: shots && join(shots, "3b-after-notes.png"),
    });
  }


  if (runs(4)) {
    const t0 = Date.now();
    const problems = [];
    const facts = [];
    let turn = null;
    try {
      await openArtifact(sid, aid);
      await settle();
      const kpi = frame.locator('[data-sz^="kpi"][data-sz-state="ready"]').first();
      await kpi.waitFor({ timeout: 10_000 });
      const shown = (await kpi.innerText()).replace(/\s+/g, " ").slice(0, 120);
      facts.push(`指标卡上显示：${shown}`);
      if ((await pickTool.getAttribute("aria-pressed")) !== "true") await pickTool.click();
      await kpi.click({ position: { x: 30, y: 20 } });
      await popover.waitFor();

      await popover.locator('[data-slot="pick-add"]').click();
      await page
        .locator('[data-slot="composer-editor"] [data-mention-kind="element"]')
        .first()
        .waitFor({ timeout: 10_000 })
        .catch(() => problems.push("「加进对话」后输入框里没有元素标签"));
      await page.keyboard.press("Escape");

      await composer.fill("");
      if ((await pickTool.getAttribute("aria-pressed")) !== "true") await pickTool.click();
      await kpi.click({ position: { x: 30, y: 20 } });
      await popover.waitFor();
      const chats = [];
      const onRequest = (r) => {
        if (r.method() === "POST" && /\/assistant\/chat$/.test(r.url()))
          chats.push(r.postDataJSON());
      };
      page.on("request", onRequest);
      const snap = await snapshot(sid);
      const sent = Date.now();
      await popover.locator('[data-slot="pick-how"]').click();
      turn = await waitTurn(sid, snap, sent);
      page.off("request", onRequest);
      const element = chats.at(-1)?.context?.find((c) => c.kind === "element");
      if (!element?.query) problems.push("消息里没带这张图卡的请求");
      const names = turn.tools.map((t) => t.name);
      facts.push(`回答前 200 字：${turn.text.replace(/\s+/g, " ").slice(0, 200)}`);
      if (!names.includes("cube_query")) problems.push(`没用 cube_query 重跑：${names.join("、")}`);
      if (names.some((n) => n === "write_artifact" || n === "edit_artifact"))
        problems.push("问“怎么来的”却改了页面");
      await shot(page, "4-how");
    } catch (error) {
      problems.push(String(error.message ?? error).slice(0, 300));
      await shot(page, "4-failed");
    }
    record(4, problems.length ? (turn ? "部分" : "失败") : "通过", {
      tools: turn && toolLine(turn.tools),
      firstPass: turn && firstPass(turn.tools),
      seconds: turn?.seconds ?? Math.round((Date.now() - t0) / 1000),
      tokens: turn?.tokens,
      detail: facts.join("；"),
      problems,
      evidence: shots && join(shots, "4-how.png"),
    });
  }


  if (runs(5)) {
    const t0 = Date.now();
    const problems = [];
    const facts = [];
    let turn = null;
    let turnTools = [];
    let tokensUsed = { input: 0, output: 0 };
    try {
      const NAME = `旧周报-${tag}.html`;
      const THIRD = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>旧周报</title>
<style>body{font-family:sans-serif;margin:0;background:#f6f7f9}.hero{padding:24px;background:#1f2937;color:#fff}
.hero h1{font-size:20px;margin:0}.box{margin:16px;padding:16px;background:#fff;border-radius:8px}</style></head>
<body><header class="hero"><h1 id="hero">销售周报（第 46 周）</h1><p>部门内部使用</p></header>
<section class="box" id="summary"><h2>本周小结</h2><p id="summary-text">本周整体平稳，华东区表现突出。</p></section>
<section class="box"><h2>备注</h2><ul><li>数据口径以财务为准</li><li>下周关注退款</li></ul></section>
<script>var p=document.createElement("p");p.id="made";p.textContent="脚本生成的落款";document.body.appendChild(p);</script>
</body></html>`;
      const file = join(tmpdir(), NAME);
      writeFileSync(file, THIRD);
      await page.goto(`${base}/?session=${sid}`, {
        waitUntil: "domcontentloaded",
        timeout: 180_000,
      });
      await composer.waitFor({ timeout: 120_000 });
      const chooser = page.waitForEvent("filechooser");
      await page.locator('[data-slot="studio-chat"] [data-slot="add-attachment"]').click();
      await (await chooser).setFiles(file);

      await composer.locator("[data-mention-kind]", { hasText: NAME }).waitFor({ timeout: 30_000 });
      await composer.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" 这是我们以前的一个周报页面，先收着，暂时不用改。");
      let snap = await snapshot(sid);
      let sent = Date.now();
      await composer.press("Enter");
      turn = await waitTurn(sid, snap, sent);
      turnTools.push(...turn.tools);
      tokensUsed = { input: turn.tokens.input, output: turn.tokens.output };
      const attachments = await call(assistant, "GET", `/sessions/${sid}/attachments`);
      const att = attachments.find((a) => a.name === NAME);
      assert.ok(att, "附件没上传上去");

      const chip = page
        .locator('[data-slot="message-attachments"] [data-slot="attachment-chip"] button', {
          hasText: NAME,
        })
        .last();
      if (await chip.count()) await chip.click();
      else
        await page.goto(`${base}/?session=${sid}&open=file:${att.id}&tab=file:${att.id}`, {
          waitUntil: "domcontentloaded",
        });
      const filePreview = page.locator('[data-slot="html-file-preview"]');
      await filePreview.waitFor({ timeout: 60_000 }).catch(async () => {
        facts.push("点消息里的附件没开出预览，改用地址打开");
        await page.goto(`${base}/?session=${sid}&open=file:${att.id}&tab=file:${att.id}`, {
          waitUntil: "domcontentloaded",
        });
        await filePreview.waitFor({ timeout: 60_000 });
      });
      const fileFrame = page.frameLocator('[data-slot="html-file-preview"] iframe');
      await fileFrame.locator("#made").waitFor({ timeout: 30_000 });
      facts.push("预览出来了（脚本也跑了）");
      await filePreview.locator('[data-tool="pick"]').click();
      await fileFrame.locator("#hero").click();
      await popover.waitFor();
      await popover.locator('[data-slot="pick-add"]').click();
      await page
        .locator('[data-slot="composer-editor"] [data-mention-kind="element"]', { hasText: NAME })
        .waitFor({ timeout: 10_000 });
      await page.keyboard.press("Escape");
      await shot(page, "5a-attachment-pick");

      await composer.click();
      await page.keyboard.press("End");
      await page.keyboard.type(
        " 把这个标题改成「销售周报（新版）」，标题栏背景换成深蓝色，其余不动。",
      );
      snap = await snapshot(sid);
      sent = Date.now();
      await composer.press("Enter");
      turn = await waitTurn(sid, snap, sent);
      turnTools.push(...turn.tools);
      tokensUsed.input += turn.tokens.input;
      tokensUsed.output += turn.tokens.output;
      const names = turn.tools.map((t) => t.name);
      const wrote = (await artifactsOf(sid)).filter(
        (a) => a.kind === "html" && a.id !== aid && !a.origin,
      );
      facts.push(
        `助手：${names.join("、") || "（没调工具）"}；回复：${turn.text.replace(/\s+/g, " ").slice(0, 160)}`,
      );
      if (wrote.length) {
        const d = await artifactDetail(sid, wrote.at(-1).id);
        const html = d.versions.at(-1).content;
        const ok = /销售周报（新版）/.test(html) && /本周小结/.test(html);
        facts.push(`助手写出新页面《${d.title}》${ok ? "，标题改了、原内容还在" : ""}`);
        if (!ok) problems.push("助手写的页面没改标题或丢了原内容");
      } else problems.push("助手没写出改过的页面");

      const beforeSave = new Set((await artifactsOf(sid)).map((a) => a.id));

      const reopened = page.locator('[data-slot="html-file-preview"]');
      const fileTab = page.locator(`[role="tab"][data-tab="file:${att.id}"]`);
      if (await fileTab.count()) await fileTab.click();
      else
        await page.goto(`${base}/?session=${sid}&open=file:${att.id}&tab=file:${att.id}`, {
          waitUntil: "domcontentloaded",
        });
      await reopened.waitFor({ timeout: 60_000 });
      await reopened.locator('[data-action="save-as-page"]').click();
      const savedAs = await until(
        async () => (await artifactsOf(sid)).find((a) => !beforeSave.has(a.id)),
        "另存为新页面",
      );
      const savedDetail = await artifactDetail(sid, savedAs.id);
      facts.push(`另存为《${savedDetail.title}》，来由 ${savedDetail.versions[0].source}`);
      if (savedDetail.versions[0].content.includes("data-sz-src"))
        problems.push("另存的带 data-sz-src");
      if (!/销售周报（第 46 周）/.test(savedDetail.versions[0].content))
        problems.push("另存的不是附件原文");

      await page.locator(`[data-tab="artifact:${savedAs.id}"]`).waitFor({ timeout: 15_000 });
      await shot(page, "5b-saved-as");
    } catch (error) {
      problems.push(String(error.message ?? error).slice(0, 300));
      await shot(page, "5-failed");
    }
    record(5, problems.length ? (turn ? "部分" : "失败") : "通过", {
      tools: toolLine(turnTools),
      firstPass: firstPass(turnTools),
      seconds: Math.round((Date.now() - t0) / 1000),
      tokens: tokensUsed,
      detail: facts.join("；"),
      problems,
      evidence: shots && join(shots, "5b-saved-as.png"),
    });
  }


  let reportKey = null;
  if (runs(6)) {
    const t0 = Date.now();
    const problems = [];
    const facts = [];
    try {

      await openArtifact(sid, aid);
      await settle();
      const authorSave = page.locator('[data-action="save-page"]');
      await authorSave.waitFor({ timeout: 30_000 });
      facts.push(
        `团队空间里按钮「${(await authorSave.textContent()).trim()}」${(await authorSave.isDisabled()) ? "（禁用）" : ""}`,
      );

      const pageHtml = (await latest()).html;
      who = publisher;
      const seeded = seedSession(publisher, `验收看板 ${tag}`, pageHtml);
      await actAs(publisher);
      sid = seeded.sid;
      mine.add(sid);
      aid = seeded.aid;
      facts.push(`看板放进 ${publisher.code} 个人空间的对话`);
      await openArtifact(sid, aid);
      await settle();
      const save = page.locator('[data-action="save-page"]');
      await save.waitFor();
      const label = (await save.textContent()).trim();
      facts.push(`按钮：${label}`);
      await save.click();
      const dialog = page.locator('[data-save-dialog="page"]');
      await dialog.waitFor();
      const name = `验收看板 ${tag}`;
      await dialog.locator("#save-page-name").fill(name);
      if (await dialog.locator('[data-slot="save-page-hardcoded"]').count()) {
        facts.push(
          `写死数值提示：${(await dialog.locator('[data-slot="save-page-hardcoded"]').innerText()).slice(0, 120)}`,
        );
        await dialog.locator('[data-slot="save-page-ack"]').click();
      }
      await shot(page, "6a-save-dialog");
      await dialog.locator('[data-action="save-page-confirm"]').click();
      await page.locator('[data-slot="page-saved"]').waitFor({ timeout: 60_000 });
      const mark = (await artifactDetail(sid, aid)).saved_to;
      const code = mark?.code;
      if (code) cleanupDataApps.push(code);
      facts.push(`saved_to：${mark?.code} / ${mark?.state}`);
      if (mark?.state !== "live") problems.push(`存完不是 live：${mark?.state}`);

      const search = page.locator('[data-slot="studio-assets"] input').first();
      await search.fill(name);
      const reportLeaf = page.locator('[data-group="space"] [data-asset^="dataapp:"]');
      await reportLeaf.first().waitFor({ timeout: 60_000 });
      reportKey = await reportLeaf.first().getAttribute("data-asset");
      await shot(page, "6b-left-report");
      await search.fill("");

      await page.locator('[data-action="open-saved-report"]').click();
      const live = page.locator(`[data-asset-tab="${reportKey}"] [data-slot="live-page"]`);
      await live.waitFor({ timeout: 120_000 });
      const liveFrame = live.frameLocator("iframe");
      await liveFrame.locator("[data-sz]").first().waitFor({ timeout: 60_000 });
      let liveStates = [];
      for (let i = 0; i < 60; i++) {
        liveStates = await liveFrame
          .locator("[data-sz]")
          .evaluateAll((ns) => ns.map((n) => n.getAttribute("data-sz-state")));
        if (liveStates.every((s) => s && s !== "loading")) break;
        await sleep(1000);
      }
      facts.push(
        `数据应用页签：${liveStates.filter((s) => s === "ready").length}/${liveStates.length} 张 ready`,
      );
      if (liveStates.some((s) => s === "error")) problems.push("数据应用里有图卡出错");
      await shot(page, "6c-opened-dataapp");

      await openArtifact(sid, aid);
      await settle();
      const v0 = (await latest()).version;
      await editTool.click();
      await frame.locator("h1").first().click();
      await panel.waitFor();
      const size = field("box.font-size").locator("input");
      await until(async () => /^\d/.test(await size.inputValue()), "字号", 10_000);
      await size.focus();
      await size.press("ArrowUp");
      await until(async () => (await latest()).version > v0, "再改一版", 15_000);
      await exitEdit();
      await page
        .locator('[data-slot="page-saved"][title*="还没更新到平台"]')
        .waitFor({ timeout: 30_000 });
      await save.click();
      await dialog.waitFor();
      await dialog.locator('[data-action="save-page-confirm"]').click();
      const want = (await latest()).html;
      const liveHtml = async () =>
        (
          await call(
            api,
            "GET",
            `/spaces/${publisher.space.id}/code/resources/dataapp/${code}`,
            undefined,
            { allow: [404] },
          )
        )?.definition?.config?.html ?? "";
      await until(async () => (await liveHtml()) === want, "线上换成最新一版", 60_000).catch(() =>
        problems.push("更新到平台后线上不是最新一版"),
      );
      facts.push("更新到平台：线上 = 最新一版");
      await shot(page, "6d-updated");
    } catch (error) {
      problems.push(String(error.message ?? error).slice(0, 300));
      await shot(page, "6-failed");
    }
    record(6, problems.length ? (reportKey ? "部分" : "失败") : "通过", {
      seconds: Math.round((Date.now() - t0) / 1000),
      detail: facts.join("；"),
      problems,
      evidence: shots && join(shots, "6c-opened-dataapp.png"),
    });
  }


  if (runs(7) && reportKey) {
    const t0 = Date.now();
    const problems = [];
    const facts = [];
    let turn = null;
    try {
      const code = cleanupDataApps.at(-1);
      const liveHtml = async () =>
        (await call(api, "GET", `/spaces/${publisher.space.id}/code/resources/dataapp/${code}`))
          ?.definition?.config?.html ?? "";
      const original = await liveHtml();
      const reportId = reportKey.slice("dataapp:".length);
      const before = new Set((await call(assistant, "GET", "/sessions")).map((s) => s.id));
      await page.goto(`${base}/?open=dataapp:${reportId}&tab=dataapp:${reportId}`, {
        waitUntil: "domcontentloaded",
        timeout: 180_000,
      });
      const live = page.locator('[data-slot="live-page"]');
      const livePick = live.locator('[data-tool="pick"]');
      await livePick.waitFor({ timeout: 120_000 });
      const liveFrame = live.frameLocator("iframe");
      const target = liveFrame
        .locator('[data-sz^="kpi"], [data-sz^="trend@"], [data-sz^="bar@"]')
        .first();
      await target.waitFor({ timeout: 60_000 });
      const card = await target.getAttribute("data-card");
      await livePick.click();
      await target.click({ position: { x: 30, y: 12 } });
      await popover.waitFor();
      await popover
        .locator('[data-slot="pick-input"]')
        .fill("把这张图卡的标题改成「验收改过的标题」，别的模块都别动");
      await shot(page, "7a-request");
      const sent = Date.now();
      await popover.locator('[data-slot="pick-send"]').click();
      let copySid = null;
      let copy = null;
      const deadline = Date.now() + 400_000;
      while (!copy) {
        assert.ok(Date.now() < deadline, "助手没改出副本的第 2 版");
        await sleep(3000);
        const fresh = (await call(assistant, "GET", "/sessions")).filter((s) => !before.has(s.id));
        if (!fresh.length) continue;
        for (const f of fresh) {
          const found = (await artifactsOf(f.id)).find((a) => a.origin?.code === code);
          if (!found) continue;
          copySid = f.id;
          mine.add(copySid);
          if (found.latest_version >= 2) copy = found;
        }
      }
      turn = await waitTurn(copySid, { count: 0, usage: {} }, sent);
      const copyDetail = await artifactDetail(copySid, copy.id);
      const edited = copyDetail.versions.at(-1).content;
      facts.push(
        `副本 ${copyDetail.versions.length} 版，第 1 版来由 ${copyDetail.versions[0].source}`,
      );
      const attrs = cardAttrs(edited, card);
      if (attrs?.["data-card-title"] !== "验收改过的标题" && !/验收改过的标题/.test(edited))
        problems.push("副本里标题没改");
      if ((await liveHtml()) !== original) problems.push("线上那份在发布前变了");
      else facts.push("线上那份没动");
      await shot(page, "7b-copy");
    } catch (error) {
      problems.push(String(error.message ?? error).slice(0, 300));
      await shot(page, "7-failed");
    }
    record(7, problems.length ? (turn ? "部分" : "失败") : "通过", {
      tools: turn && toolLine(turn.tools),
      firstPass: turn && firstPass(turn.tools),
      seconds: turn?.seconds ?? Math.round((Date.now() - t0) / 1000),
      tokens: turn?.tokens,
      detail: facts.join("；"),
      problems,
      evidence: shots && join(shots, "7b-copy.png"),
    });
  }
  if (consoleErrors.length) log("页面异常：", consoleErrors.slice(0, 5));
} catch (error) {
  fatal = error;
  if (page) await shot(page, "fatal");
} finally {
  await browser?.close();
  try {
    const kept = [];
    for (const w of [author, publisher]) {
      who = w;
      const fresh = (await call(assistant, "GET", "/sessions")).filter((s) => mine.has(s.id));
      if (process.env.KEEP) {
        kept.push(`${w.code}：${fresh.map((s) => s.id).join("、")}`);
        continue;
      }
      for (const s of fresh)
        await call(assistant, "DELETE", `/sessions/${s.id}`, undefined, { allow: [404] });
      log(`已清理 ${w.code} 的 ${fresh.length} 个对话`);
    }
    who = publisher;
    if (process.env.KEEP) log(`保留：${kept.join("；")}；数据应用 ${cleanupDataApps.join("、")}`);
    else {
      for (const code of cleanupDataApps) {
        const current = await call(
          api,
          "GET",
          `/spaces/${publisher.space.id}/code/resources/dataapp/${code}`,
          undefined,
          { allow: [404] },
        );
        if (current)
          await call(api, "POST", `/spaces/${publisher.space.id}/code/apply`, {
            idempotency_key: `e2e-del-${code}`,
            items: [{ kind: "dataapp", code, op: "delete", base: current.files ?? {} }],
          });
      }
      await call(api, "DELETE", `/spaces/${publisher.space.id}/code/draft`, undefined, {
        allow: [404, 409],
      });
      log(`已清理 ${cleanupDataApps.length} 个数据应用`);
    }
  } catch (error) {
    console.error("清理失败（要手动删）：", String(error).slice(0, 300));
  }
}

console.log("\n==== 验收结果 ====");
for (const r of results) {
  console.log(
    `第 ${r.step} 步 ${r.status}  ${r.seconds ?? "?"} 秒` +
      (r.tokens ? `  token 入 ${r.tokens.input} / 出 ${r.tokens.output}` : "") +
      (r.firstPass === undefined || r.firstPass === null
        ? ""
        : r.firstPass
          ? "  一次过"
          : "  有失败的工具调用"),
  );
  if (r.tools) console.log(`   工具：${r.tools}`);
  if (r.detail) console.log(`   ${r.detail}`);
  for (const p of r.problems ?? []) console.log(`   ✗ ${p}`);
  if (r.evidence) console.log(`   截图：${r.evidence}`);
}
if (shots) writeFileSync(join(shots, "results.json"), JSON.stringify(results, null, 2));
if (fatal) {
  console.error(fatal);
  process.exit(1);
}
if (results.some((r) => r.status !== "通过")) process.exit(2);
console.log("page e2e acceptance: ok");
