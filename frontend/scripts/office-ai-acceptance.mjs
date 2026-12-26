

























import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ASK =
  process.env.ASK ||
  "把各区域 2026 年 9 月和 8 月的销售额按语义模型重新填一遍，再在 D 列加一列环比（9 月比 8 月，用公式算）";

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


const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const cellXml = (ref, v) =>
  typeof v === "number"
    ? `<c r="${ref}"><v>${v}</v></c>`
    : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
const staleRows = [
  ["各区域销售额（元）"],
  ["区域", "2026年9月销售额", "2026年8月销售额"],
  ["华东", 1000, 900],
  ["华南", 800, 850],
  ["华北", 700, 600],
  ["西南", 500, 450],
];
const zipIn = new JSZip();
zipIn.file(
  "[Content_Types].xml",
  `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
);
zipIn.file(
  "_rels/.rels",
  `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
);
zipIn.file(
  "xl/workbook.xml",
  `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="区域销售" sheetId="1" r:id="rId1"/></sheets></workbook>`,
);
zipIn.file(
  "xl/_rels/workbook.xml.rels",
  `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
);
zipIn.file(
  "xl/worksheets/sheet1.xml",
  `${X}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="14" customWidth="1"/><col min="2" max="3" width="18" customWidth="1"/></cols><sheetData>${staleRows
    .map(
      (r, i) =>
        `<row r="${i + 1}">${r.map((v, j) => cellXml(`${"ABC"[j]}${i + 1}`, v)).join("")}</row>`,
    )
    .join("")}</sheetData></worksheet>`,
);
const bytes = await zipIn.generateAsync({ type: "uint8array" });


const craftDir = resolve(process.cwd(), "..", "assistant", ".cache", "craft");
const gridcraft = readdirSync(craftDir)
  .filter((d) => d.startsWith("gridcraft-"))
  .map((d) => join(craftDir, d, "bin", "gridcraft-cli"))
  .at(-1);
const catGrid = (data, formulas) => {
  const dir = mkdtempSync(join(tmpdir(), "office-acceptance-"));
  try {
    const file = join(dir, "v.xlsx");
    writeFileSync(file, data);
    const csv = execFileSync(
      gridcraft,
      ["cat", file, "--csv", ...(formulas ? ["--formulas"] : [])],
      {
        env: { HOME: dir, LANG: "C.UTF-8" },
      },
    ).toString();
    return csv
      .trimEnd()
      .split("\n")
      .map((line) =>
        [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)]
          .filter((m, i, all) => i < all.length - 1 || m[0] !== "")
          .map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"')),
      );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
class SkipMain extends Error {}
const colOf = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;


const space = (await call(api, "GET", "/spaces")).find(
  (s) => s.kind === "team" && s.name?.includes("商品销售"),
);
assert.ok(space, "没有「商品销售」演示空间");
const session = await call(assistant, "POST", "/sessions", { space_id: space.id });
const sid = session.id;

const filesIn = () => call(assistant, "GET", `/files?space_id=${space.id}`);
const filesBefore = new Set((await filesIn()).map((f) => f.id));
const newFiles = async () => (await filesIn()).filter((f) => !filesBefore.has(f.id));
const dropFiles = async () => {
  for (const f of await newFiles())
    await call(assistant, "DELETE", `/files/${f.id}`).catch(() => null);
};

const early = (promise) =>
  promise.catch(async (error) => {
    if (!process.env.KEEP) {
      await call(assistant, "DELETE", `/sessions/${sid}`).catch(() => null);
      await dropFiles().catch(() => null);
    }
    throw error;
  });
const form = new FormData();
form.append(
  "meta",
  JSON.stringify({
    format: "xlsx",
    name: "区域销售.xlsx",
    title: "区域销售",
    saved_as: "original",
    session_id: sid,
  }),
);
form.append("file", new Blob([bytes]), "区域销售.xlsx");
const sheet = (await early(call(assistant, "POST", `/files`, form))).id;
log("对话", sid, "文件", sheet);

const turnDone = async (after) => {
  const deadline = Date.now() + 600_000;
  for (;;) {
    assert.ok(Date.now() < deadline, "10 分钟内这一轮没有结束");
    await sleep(4000);
    const detail = await call(assistant, "GET", `/sessions/${sid}`);
    const replies = detail.messages.filter((m) => m.role === "assistant");
    if (replies.length > after && !detail.session.generating) return detail;
  }
};
const steps = (detail, from = 0) =>
  detail.messages
    .slice(from)
    .flatMap((m) => (m.role === "assistant" ? m.parts : []))
    .filter((p) => typeof p.type === "string" && p.type.startsWith("tool-"))
    .map((p) => {
      const name = p.type.slice(5);
      const failed = p.state === "output-error";
      let note = "";
      if (name === "office_read") note = JSON.stringify(p.input ?? {});
      if (name === "cube_query") note = JSON.stringify(p.input?.query ?? {}).slice(0, 200);
      if (name === "office_propose")
        note = failed
          ? `打回：${String(p.errorText ?? "").slice(0, 300)}`
          : `${p.output?.changes?.length} 条改法：${p.output?.changes?.map((c) => `${c.command} ${c.params?.range ?? ""}${c.source ? "（带 source）" : ""}`).join("；")}${p.output?.notes ? `；修正：${p.output.notes.join("；")}` : ""}`;
      else if (failed) note += ` 失败：${String(p.errorText ?? "").slice(0, 200)}`;
      return { name, failed, note };
    });

let browser;
let failed = null;
try {
  if (process.env.ONLY === "extra") throw new SkipMain();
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
  page.setDefaultTimeout(180_000);
  const approvals = [];
  page.on("request", (request) => {
    const url = request.url();
    if (request.method() === "POST" && /\/office\/[^/]+\/assistant(\/execute)?$/.test(url))
      approvals.push(url.endsWith("/execute") ? "server" : "browser");
  });
  const shot = (name) =>
    shots ? page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }) : null;
  await page.goto(`${base}/?session=${sid}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const textarea = page.locator('[data-slot="studio-chat"] [data-slot="composer-editor"]');
  await textarea.waitFor();
  await textarea.fill(ASK);
  await textarea.press("Enter");
  log("已发送：", ASK);
  let detail = await turnDone(0);

  for (let round = 0; round < 2; round++) {
    const asked = detail.messages
      .filter((m) => m.role === "assistant")
      .at(-1)
      .parts.find((p) => p.type === "tool-ask_user" && p.state === "output-available");
    if (!asked) break;
    const options = asked.input?.options ?? [];
    const answer = options[(asked.input?.recommended ?? 1) - 1] ?? options[0];
    log(`它问：${asked.input?.question}；答：${answer}`);
    const replies = detail.messages.filter((m) => m.role === "assistant").length;
    await textarea.fill(answer);
    await textarea.press("Enter");
    detail = await turnDone(replies);
  }
  const first = steps(detail);
  log("第一轮的步骤：");
  for (const s of first) log(`  ${s.failed ? "✗" : "✓"} ${s.name} ${s.note}`);
  const proposals = first.filter((s) => s.name === "office_propose");
  assert.ok(
    proposals.some((s) => !s.failed),
    "这一轮没有通过校验的 office_propose",
  );
  log(
    `office_propose：${proposals.length} 次，第一次${proposals[0].failed ? "被打回" : "就过"}；`,
    `cube_query ${first.filter((s) => s.name === "cube_query").length} 次`,
  );


  const card = page.locator('[data-slot="office-card"]').last();
  await card.waitFor();
  await page.waitForFunction(() => {
    const cards = document.querySelectorAll('[data-slot="office-card"]');
    return ["ready", "invalid", "conflict", "already"].includes(
      cards[cards.length - 1]?.getAttribute("data-verdict") ?? "",
    );
  });
  const verdict = await card.getAttribute("data-verdict");
  await card.scrollIntoViewIfNeeded();
  await shot("acceptance-1-card");
  assert.equal(verdict, "ready", `卡片试执行：${await card.innerText()}`);
  const before = detail.messages.filter((m) => m.role === "assistant").length;
  await card.locator('[data-action="office-approve"]').click();
  await page.waitForFunction(() => {
    const cards = document.querySelectorAll('[data-slot="office-card"]');
    return cards[cards.length - 1]?.getAttribute("data-status") === "applied";
  });
  const info = await call(assistant, "GET", `/sessions/${sid}/artifacts/${sheet}`);
  assert.equal(info.latest_version, 2, "批准后存成第 2 版");
  assert.equal(info.versions.at(-1).source, "assistant");
  log("第 2 版：", info.versions.at(-1).note);


  const v2 = await call(assistant, "GET", `/files/${sheet}/versions/2/file`);
  assert.ok(gridcraft, "没有 assistant/.cache/craft 里的 gridcraft-cli：先 make craft-cli");

  const sheetXml = await (
    await JSZip.loadAsync(v2)
  )
    .file("xl/worksheets/sheet1.xml")
    .async("string");
  const values = catGrid(v2, false).map((row, r) =>
    row.map((text, c) => {
      const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
      const hit = new RegExp(`<c r="${ref}"[^>]*>(?:<f>[^<]*</f>)?<v>([^<]*)</v>`).exec(sheetXml);
      return hit && !/ t="s"/.test(hit[0]) ? hit[1] : text;
    }),
  );
  const formulaGrid = catGrid(v2, true);
  log("第 2 版的表：");
  for (const row of formulaGrid.slice(0, 20)) log("  ", JSON.stringify(row));
  const checked = [];
  formulaGrid.forEach((row, r) =>
    row.forEach((text, c) => {
      if (!text.startsWith("=")) return;
      const refs = [...text.matchAll(/\b([A-Z]+)(\d+)\b/g)].map(([, col, n]) =>
        Number(values[Number(n) - 1]?.[colOf(col)]),
      );
      checked.push({
        at: `${String.fromCharCode(65 + c)}${r + 1}`,
        formula: text.slice(1),
        result: Number(values[r]?.[c]),
        refs,
      });
    }),
  );
  log(
    `公式 ${checked.length} 个`,
    checked.slice(0, 4).map((c) => c.formula),
  );

  if (!process.env.ASK) {
    assert.ok(checked.length > 0, "没有写公式");
    log("公式和存着的结果：", JSON.stringify(checked.slice(0, 6)));
    for (const c of checked) {
      assert.ok(Number.isFinite(c.result), `${c.at} 没有算出数：${c.result}`);
      const [a, b] = c.refs.filter((v) => Number.isFinite(v));
      if (
        /^\(?[A-Z]+\d+-[A-Z]+\d+\)?\/[A-Z]+\d+$/.test(c.formula) ||
        /^[A-Z]+\d+\/[A-Z]+\d+-1$/.test(c.formula)
      )
        assert.ok(
          Math.abs(c.result - (a / b - 1)) < 1e-6,
          `${c.at} 的结果 ${c.result} ≠ ${a}/${b}-1`,
        );
    }
  }
  const written = values.flatMap((row) =>
    row.map(Number).filter((v) => Number.isFinite(v) && v > 1000),
  );
  log(`写进去的较大的数 ${written.length} 个：`, written.slice(0, 8));


  detail = await turnDone(before);
  const reply = detail.messages.filter((m) => m.role === "assistant").at(-1);
  const said = reply.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("")
    .slice(0, 600);
  log("助手看到回执后说：", said);
  const later = steps(detail, detail.messages.indexOf(reply));
  if (later.length)
    log("回执后的步骤：", later.map((s) => `${s.failed ? "✗" : "✓"}${s.name}`).join(" "));
  assert.deepEqual(approvals, ["server"], "批准走服务端执行");

  const receiptText = detail.messages
    .filter((m) => m.role === "user")
    .map((m) => m.parts.map((p) => p.text ?? "").join(""))
    .find((t) => t.startsWith("[[edit-receipt]]"));
  assert.ok(receiptText, "对话里有回执");
  const canRefresh = /能在 Office 页签上「刷新」的区域/.test(receiptText);
  const lines = receiptText.split("\n").filter((l) => /刷新/.test(l));
  log("回执里关于刷新的行：", lines.join(" | ") || "（没有）");
  const claims = said
    .split(/[。！\n]/)
    .filter((t) => /刷新/.test(t) && !/不能|无法|不会|没有|不支持|不可/.test(t));
  log("它说到刷新：", claims.join(" | ") || "（没有说能刷新）");
  if (!canRefresh) assert.deepEqual(claims, [], "回执里没有能刷新的区域，它却说能刷新");
  await shot("acceptance-2-applied");


  await card.locator('[data-action="office-open"]').click();
  await page.locator('[data-slot="artifact-pane"][data-office="xlsx"]').waitFor();
  await page.locator('iframe[data-slot="craft-editor"][data-app="gridcraft"]').waitFor();
  const gridFrame = () =>
    page
      .frames()
      .filter((f) => !f.isDetached() && f.url().includes("/craft/gridcraft@"))
      .at(-1);
  for (let i = 0; i < 120; i++) {
    const doc = await gridFrame()
      ?.evaluate(() => window.gridcraft?.docInspect())
      .catch(() => null);
    if (JSON.stringify(doc ?? "").includes("区域销售")) break;
    await sleep(500);
  }
  await shot("acceptance-3-file");


  const ask = async (text) => {
    const n = (await call(assistant, "GET", `/sessions/${sid}`)).messages.filter(
      (m) => m.role === "assistant",
    ).length;
    await textarea.fill(text);
    await textarea.press("Enter");
    const done = await turnDone(n);

    const from = done.messages.findLastIndex((m) => m.role === "user");
    const parts = done.messages
      .slice(from + 1)
      .flatMap((m) => (m.role === "assistant" ? m.parts : []));
    const views = parts.filter((p) => p.type === "tool-office_view");
    const text2 = parts
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join("")
      .slice(0, 300);
    return { views, text: text2 };
  };
  const shown = await ask("把 A3:B5 这块在表格里选中给我看一下");
  log(
    "office_view：",
    shown.views.map((v) => `${JSON.stringify(v.input)} → ${v.output?.status ?? v.errorText}`),
    "；它说：",
    shown.text,
  );
  assert.ok(
    shown.views.some((v) => v.output?.status === "done"),
    "开着文件时 office_view 做成了",
  );
  const selected = String(
    (await gridFrame().evaluate(() => window.gridcraft.docInspect())).selection,
  );
  log("页面上选中的：", selected);
  await shot("acceptance-4-view");

  await page.route("**/bridge/commands/*/claim", (route) => route.abort());
  const stuck = await ask("再把 C3:C5 选给我看");
  log(
    "office_view（领取被挡）：",
    stuck.views.map((v) => `${v.output?.status ?? v.errorText}`),
    "；它说：",
    stuck.text,
  );
  assert.ok(
    stuck.views.some((v) => v.output?.status === "timeout"),
    "领取被挡时 office_view 是 timeout",
  );
  assert.ok(!/已(经)?(为你|帮你)?选中/.test(stuck.text), "超时了它却说已经选中");
  log("通过");
} catch (error) {
  if (!(error instanceof SkipMain)) failed = error;
} finally {
  await browser?.close();
  if (!process.env.KEEP) await call(assistant, "DELETE", `/sessions/${sid}`).catch(() => null);
  if (!process.env.KEEP) await dropFiles().catch(() => null);
  else log("对话留着：", sid);
}
if (!failed && process.env.EXTRA !== "0") {
  try {
    await extraScenarios();
  } catch (error) {
    failed = error;
  }
}
if (failed) {
  console.error(failed);
  process.exit(1);
}




async function say(sessionId, text, context = []) {
  const started = Date.now();
  const res = await fetch(`${assistant}/chat`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({
      id: sessionId,
      messages: [{ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] }],
      context,
    }),
  });
  assert.ok(res.ok, `chat → HTTP ${res.status}`);
  await res.text().catch(() => null);
  for (let i = 0; i < 600; i++) {
    const detail = await call(assistant, "GET", `/sessions/${sessionId}`);
    if (!detail.session.generating) {
      const from = detail.messages.findLastIndex((m) => m.role === "user");
      const msgs = detail.messages.slice(from + 1);
      return {
        msgs,
        parts: msgs.flatMap((m) => m.parts),
        seconds: (Date.now() - started) / 1000,
        usage: msgs.map((m) => m.usage).find(Boolean),
      };
    }
    await sleep(1000);
  }
  throw new Error("这一轮没有结束");
}
function said(turn) {
  return turn.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("");
}
function cost(turn) {
  return `${turn.seconds.toFixed(0)} 秒，${turn.usage?.requests ?? "?"} 次请求，输入 ${turn.usage?.input_tokens ?? "?"} / 输出 ${turn.usage?.output_tokens ?? "?"} token`;
}


async function approveLast(sessionId, turn, fileId) {
  const msg = turn.msgs.findLast((m) =>
    m.parts.some((p) => p.type === "tool-office_propose" && p.state === "output-available"),
  );
  assert.ok(msg, "这一轮没有通过校验的 office_propose");
  const part = msg.parts.findLast(
    (p) => p.type === "tool-office_propose" && p.state === "output-available",
  );
  const body = { message_id: msg.id, call_id: part.toolCallId };
  const dry = await call(
    assistant,
    "POST",
    `/sessions/${sessionId}/office/${fileId}/assistant/dry-run`,
    body,
  );
  assert.equal(dry.status, "ready", `试执行：${dry.message}`);
  const out = await call(
    assistant,
    "POST",
    `/sessions/${sessionId}/office/${fileId}/assistant/execute`,
    {
      ...body,
      locale: "zh-CN",
    },
  );
  assert.equal(out.status, "applied", `执行：${out.message}`);
  return { part, out };
}

async function extraScenarios() {
  const sales = (await call(api, "GET", "/spaces")).find((s) => s.name?.includes("商品销售"));
  assert.ok(sales, "没有「商品销售」演示空间");
  const created = { sessions: [], files: [] };
  const blank = new JSZip();
  for (const [path, body] of Object.entries(zipIn.files)) {
    if (!body.dir && path !== "xl/worksheets/sheet1.xml" && path !== "xl/workbook.xml")
      blank.file(path, await body.async("string"));
  }
  blank.file(
    "xl/workbook.xml",
    `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  blank.file(
    "xl/worksheets/sheet1.xml",
    `${X}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>`,
  );
  try {

    const sa = (await call(assistant, "POST", "/sessions", { space_id: sales.id })).id;
    created.sessions.push(sa);
    const meta = new FormData();
    meta.append(
      "meta",
      JSON.stringify({
        format: "xlsx",
        name: "销售汇总.xlsx",
        title: "销售汇总",
        saved_as: "original",
        session_id: sa,
      }),
    );
    meta.append(
      "file",
      new Blob([await blank.generateAsync({ type: "uint8array" })]),
      "销售汇总.xlsx",
    );
    const fid = (await call(assistant, "POST", "/files", meta)).id;
    created.files.push(fid);
    const a = await say(
      sa,
      process.env.ASK_A ||
        "把「演示 · 商品销售与退款」里按区域的净销售收入写进这个表的 Sheet1，从 A1 开始，带表头",
    );
    const proposals = a.parts.filter((p) => p.type === "tool-office_propose");
    log(
      `A. ${cost(a)}；office_propose ${proposals.length} 次，第一次${proposals[0]?.state === "output-error" ? `被打回：${String(proposals[0].errorText).slice(0, 200)}` : "就过"}`,
    );
    const { part, out } = await approveLast(sa, a, fid);
    const write = part.output.changes.find((c) => c.command === "range.setValues" && c.source);
    assert.ok(write, "写值没带 source");
    assert.equal(write.params.parse, false, "带 source 的写值存成文字时不按 en-US 猜");
    assert.ok(out.refreshable?.length, "执行结果没写能刷新的区域");
    const request = part.output.sources[write.source.query_id];
    const rerun = await call(api, "POST", "/query", request);
    const saved = await call(assistant, "GET", `/files/${fid}/versions/${out.version}/file`);
    const grid = catGrid(saved, false);

    const body = grid
      .slice(write.source.header ? 1 : 0)
      .filter((r) => r.some((v) => v !== ""))
      .map((r) =>
        r.map((v) => (/^-?[\d,]+(\.\d+)?$/.test(v) ? String(Number(v.replace(/,/g, ""))) : v)),
      );
    const expected = rerun.data.map((row) =>
      write.source.columns.map((c) => {
        const v = row[c];
        return /^-?\d+(\.\d+)?$/.test(String(v)) ? String(Number(v)) : String(v);
      }),
    );
    for (const r of body)
      assert.ok(
        expected.some((e) => e.join("|") === r.slice(0, e.length).join("|")),
        `${r.join(",")} 不是重跑的查询里的某一行`,
      );
    assert.equal(body.length, expected.length, "行数和重跑的查询不一样");
    const custom = await (
      await JSZip.loadAsync(saved)
    )
      .file("docProps/custom.xml")
      ?.async("string");
    assert.ok(custom?.includes("shuzi.sources"), "文件里没有记下数据来源");
    log("A. 存出的表：", JSON.stringify(grid), "；能刷新：", out.refreshable.join("、"));


    const sb = (await call(assistant, "POST", "/sessions", { space_id: sales.id })).id;
    created.sessions.push(sb);
    const b = await say(sb, "这个表里的数据来自哪个数据集？", [
      {
        kind: "office",
        id: fid,
        label: "销售汇总",
        office: { artifact_id: fid, version: out.version, format: "xlsx" },
      },
    ]);
    const answer = said(b);
    const tools = b.parts.filter((p) => p.type?.startsWith("tool-")).map((p) => p.type.slice(5));
    log(`B. ${cost(b)}；工具：${tools.join(" ")}\n   它说：${answer.slice(0, 400)}`);
    assert.ok(/demo_sales_operations|商品销售与退款/.test(answer), "没说出语义模型");
    assert.ok(/demo_sales_preparation|商品销售数据集/.test(answer), "没说出数据集");
    assert.ok(!tools.includes("cube_query"), "文件里记着来源，不该靠重跑查询去猜");


    const c = await say(
      sa,
      "把这张表做成正式报表的样子：表头加粗加浅蓝底色、金额千分位两位小数、加细边框、冻结首行，再在旁边插一个柱状图",
    );
    const cp = c.parts.filter((p) => p.type === "tool-office_propose");
    log(
      `C. ${cost(c)}；office_propose ${cp.length} 次${
        cp.some((p) => p.state === "output-error")
          ? `，被打回：${cp
              .filter((p) => p.state === "output-error")
              .map((p) => String(p.errorText).slice(0, 150))
              .join(" / ")}`
          : ""
      }`,
    );
    const done = await approveLast(sa, c, fid);
    const pretty = await call(assistant, "GET", `/files/${fid}/versions/${done.out.version}/file`);
    const zip = await JSZip.loadAsync(pretty);
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml").async("string");
    const styles = await zip.file("xl/styles.xml").async("string");
    assert.ok(
      Object.keys(zip.files).some((f) => f.startsWith("xl/charts/chart")),
      "没有图表",
    );
    assert.ok(/<pane [^>]*state="frozen"/.test(sheetXml), "没有冻结首行");

    assert.ok(/#,##0\.00|numFmtId="4"/.test(styles), "没有千分位两位小数的格式");
    assert.ok(/<b\/>|<b val="1"\/>/.test(styles), "没有加粗");
    assert.ok(/style="thin"/.test(styles), "没有细边框");
    assert.ok(
      (await zip.file("docProps/custom.xml")?.async("string"))?.includes("shuzi.sources"),
      "改格式之后来源丢了",
    );
    log("场景 A / B / C 通过");
  } finally {
    if (!process.env.KEEP) {
      for (const id of created.sessions)
        await call(assistant, "DELETE", `/sessions/${id}`).catch(() => null);
      for (const id of created.files)
        await call(assistant, "DELETE", `/files/${id}`).catch(() => null);
    } else log("留着：", JSON.stringify(created));
  }
}
