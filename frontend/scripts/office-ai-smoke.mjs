



















import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR || join(process.cwd(), "office-ai-shots");
mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, check, timeout = 90_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(500);
  }
  throw new Error(`等不到：${what}`);
};
const fixture = (name) =>
  readFileSync(join(process.cwd(), "../assistant/tests/fixtures/office", name));
const assistantDir = resolve(process.cwd(), "..", "assistant");
const dbUrl =
  process.env.ASSISTANT_DATABASE_URL ||
  /^DATABASE_URL=(.+)$/m.exec(
    readFileSync(resolve(process.cwd(), "..", "backend/.env"), "utf8"),
  )?.[1];
assert.ok(dbUrl, "要 ASSISTANT_DATABASE_URL（或 backend/.env 里的 DATABASE_URL）");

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
log("对话", sid);
const office = async (name, bytes) => {
  const form = new FormData();
  form.append(
    "meta",
    JSON.stringify({
      format: name.split(".").pop(),
      name,
      title: name.replace(/\.[^.]+$/, ""),
      session_id: sid,
    }),
  );
  form.append("file", new Blob([bytes]), name);
  const id = (await call(assistant, "POST", `/files`, form)).id;
  made.push(id);
  return id;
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
const python = (args) =>
  JSON.parse(
    execFileSync(join(assistantDir, ".venv/bin/python"), ["scripts/fake_office_turn.py", ...args], {
      cwd: assistantDir,
      env: { ...process.env, ASSISTANT_DATABASE_URL: dbUrl },
    }).toString(),
  );
const fakeTurn = (args, text, legacy = false) =>
  python([sid, ...(legacy ? ["--legacy"] : []), JSON.stringify(args), text]);


async function sourcedXlsx(request, columns) {
  const cell = (ref, v) =>
    typeof v === "number"
      ? `<c r="${ref}"><v>${v}</v></c>`
      : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
  const rows = [
    ["项目", "预算"],
    ["旧数据甲", 1],
    ["旧数据乙", 2],
  ]
    .map(
      (r, i) =>
        `<row r="${i + 1}">${r.map((v, j) => cell(`${"AB"[j]}${i + 1}`, v)).join("")}</row>`,
    )
    .join("");
  const source = {
    sheet: "Sheet1",
    range: "A1:B3",
    query_id: "q_smoke",
    columns,
    header: true,
    request,
    at: "2026-01-01T00:00:00.000Z",
  };
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>`,
  );
  zip.file(
    "_rels/.rels",
    `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>`,
  );
  zip.file(
    "xl/workbook.xml",
    `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  );
  zip.file(
    "xl/worksheets/sheet1.xml",
    `${X}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`,
  );
  zip.file(
    "docProps/custom.xml",
    `${X}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="shuzi.sources"><vt:lpwstr>${JSON.stringify(
      [source],
    )
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")}</vt:lpwstr></property></Properties>`,
  );
  return zip.generateAsync({ type: "uint8array" });
}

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
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
  const receipts = [];
  await page.route("**/api/v1/assistant/chat", async (route) => {
    const body = route.request().postDataJSON();
    receipts.push((body.messages?.[0]?.parts ?? []).map((p) => p.text ?? "").join(""));
    await route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: 'data: {"type":"abort"}\n\ndata: [DONE]\n\n',
    });
  });
  const calls = [];
  page.on("request", (r) => {
    const m = /\/office\/[^/]+\/assistant\/(dry-run|execute)$/.exec(r.url());
    if (r.method() === "POST" && m) calls.push(m[1]);
  });
  const lastCard = () => page.locator('[data-slot="office-card"]').last();
  const cardAttr = (name, value) =>
    page.waitForFunction(
      ([n, v]) => {
        const cards = document.querySelectorAll('[data-slot="office-card"]');
        return cards[cards.length - 1]?.getAttribute(n) === v;
      },
      [name, value],
      { timeout: 120_000 },
    );
  const openChat = async () => {
    await page.goto(`${base}/?session=${sid}`, { waitUntil: "load" });
    await page.locator('[data-slot="office-card"]').first().waitFor();
  };


  const sheet = await office("sales.xlsx", fixture("sales.xlsx"));
  const xlsx = fakeTurn(
    {
      summary: "H 列加一列合计",
      artifact_id: sheet,
      base_version: 1,
      changes: [
        {
          command: "range.setValues",
          params: { range: "月度销售!H2:H3", values: [["合计"], ["=SUM(B3:E3)"]] },
        },
      ],
    },
    "加一列合计",
  );
  await openChat();
  await cardAttr("data-verdict", "ready");
  assert.deepEqual(calls, ["dry-run"], "卡片的预览是服务端试执行");
  assert.equal((await detail(sheet)).latest_version, 1, "试执行不存");
  assert.match(await lastCard().locator('[data-slot="office-dry-run"]').textContent(), /cells/);
  await shot("1-xlsx-card");
  await lastCard().locator('[data-action="office-approve"]').click();
  await cardAttr("data-status", "applied");
  assert.equal(calls.at(-1), "execute", "批准走服务端执行");
  let info = await detail(sheet);
  assert.equal(info.latest_version, 2);
  const v2 = info.versions.find((v) => v.version === 2);
  assert.equal(v2.source, "assistant");
  assert.equal(v2.message_id, xlsx.message_id);
  assert.match(
    await xmlText(await fileOf(sheet, 2)),
    /<c r="H3"[^>]*>\s*<f>SUM\(B3:E3\)<\/f>/,
    "文件里 H3 是公式",
  );
  await until("回执", () => receipts.length > 0, 10_000);
  assert.match(receipts.at(-1), /^\[\[edit-receipt\]\]/);
  assert.match(receipts.at(-1), /存成了第 2 版/);
  log("xlsx：试执行 → 批准 → 第 2 版，回执", receipts.at(-1).split("\n")[1]);
  await lastCard().locator('[data-action="office-undo"]').click();
  await cardAttr("data-status", "undone");
  info = await detail(sheet);
  assert.equal(info.latest_version, 3);
  assert.deepEqual(await fileOf(sheet, 3), await fileOf(sheet, 1), "撤回 = 第 1 版的内容再存一版");
  log("xlsx：撤回 → 第 3 版");


  const md = await office("周会.md", new TextEncoder().encode("# 周会\n\n- 营收 120 万\n"));
  fakeTurn(
    {
      summary: "营收改成 125 万",
      artifact_id: md,
      base_version: 1,
      changes: [{ op: "replace_text", line: 3, old: "120", new: "125" }],
    },
    "改营收",
  );
  await openChat();
  await cardAttr("data-verdict", "ready");
  assert.match(await lastCard().textContent(), /第 3 行：- 营收 125 万/, "试执行读回改完的那一行");
  await shot("2-md-card");
  await lastCard().locator('[data-action="office-approve"]').click();
  await cardAttr("data-status", "applied");
  assert.equal(
    new TextDecoder().decode(await fileOf(md, 2)),
    "# 周会\n\n- 营收 125 万\n",
    "Markdown 的服务端执行存出了改好的一版",
  );
  log("md：试执行 → 批准 → 第 2 版");


  fakeTurn(
    {
      summary: "老格式：写一格",
      artifact_id: sheet,
      base_version: 3,
      changes: [{ op: "set_values", range: "月度销售!H2", values: [["x"]] }],
    },
    "老的提议",
    true,
  );
  await openChat();
  await cardAttr("data-verdict", "invalid");
  assert.match(await lastCard().innerText(), /旧格式的提议/);
  assert.ok(
    await lastCard().locator('[data-action="office-approve"]').isDisabled(),
    "老格式的提议不能批准",
  );
  assert.equal((await detail(sheet)).latest_version, 3, "没有执行");
  await shot("3-legacy-card");
  log("老格式的提议：卡片写明不能执行，没崩");


  await page.goto(`${base}/?session=${sid}&open=office:${sheet}&tab=office:${sheet}`, {
    waitUntil: "load",
  });
  const frame = () =>
    page
      .frames()
      .filter((f) => !f.isDetached() && f.url().includes("/craft/gridcraft@"))
      .at(-1);
  const inspect = async () => frame()?.evaluate(() => window.gridcraft.docInspect());
  await until("GridCraft 打开了文件", async () =>
    JSON.stringify((await inspect().catch(() => null)) ?? "").includes("sales"),
  );
  const bridge = { claims: [], results: [] };
  let feed = [
    {
      id: "smoke-select",
      action: "select",
      target: { range: "月度销售!C5:D7" },
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    },
  ];
  await page.route("**/bridge/poll*", async (route) => {
    const commands = feed;
    feed = [];
    if (!commands.length) return route.continue();
    await route.fulfill({ json: { commands, latest_version: 3 } });
  });
  await page.route("**/bridge/commands/*/claim", (route) => {
    bridge.claims.push(route.request().url().split("/").at(-2));
    return route.fulfill({ json: { claimed: true } });
  });
  await page.route("**/bridge/commands/*/result", (route) => {
    bridge.results.push(route.request().postDataJSON());
    return route.fulfill({ json: { recorded: true } });
  });
  await until("页签领到命令、回了结果", () => bridge.results.length > 0);
  assert.deepEqual(bridge.claims, ["smoke-select"]);
  assert.equal(bridge.results[0]?.ok, true, JSON.stringify(bridge.results));
  assert.match(String((await inspect()).selection), /C5:D7/, "GridCraft 里选中了那块");
  await page.unroute("**/bridge/poll*");
  await shot("4-bridge-selected");
  log("浏览器工具桥：GridCraft 里选中了 C5:D7");


  const models = await call(api, "GET", "/semantic-models/published");
  const model = (Array.isArray(models) ? models : (models.items ?? []))[0];
  const view = model?.members?.[0];
  const dim = view?.dimensions?.find((d) => d.type === "string") ?? view?.dimensions?.[0];
  const measure = view?.measures?.[0];
  if (!dim || !measure) log("刷新：没有能查的语义模型，跳过");
  else {
    const columns = [`${view.name}.${dim.name}`, `${view.name}.${measure.name}`];
    const request = {
      model_id: model.id,
      view: view.name,
      query: { dimensions: [columns[0]], measures: [columns[1]], limit: 3 },
    };
    const expected = await call(api, "POST", "/query", request);
    const first = String(expected.data?.[0]?.[columns[0]] ?? "");
    const book = await office("带来源.xlsx", await sourcedXlsx(request, columns));
    await page.goto(`${base}/?session=${sid}&open=office:${book}&tab=office:${book}`, {
      waitUntil: "load",
    });
    const refresh = page.locator('[data-action="office-refresh"]');
    await refresh.waitFor();
    await until("GridCraft 打开了带来源的表格", async () =>
      JSON.stringify((await inspect().catch(() => null)) ?? "").includes("带来源"),
    );
    await refresh.click();
    await until("刷新存出了第 2 版", async () => (await detail(book)).latest_version >= 2);
    info = await detail(book);
    const bytes = await fileOf(book, info.latest_version);
    const xml = await xmlText(bytes);
    assert.ok(first && xml.includes(first), `刷新后的文件里有查询结果的第一行「${first}」`);
    assert.doesNotMatch(xml, /旧数据甲/, "旧数据被写回的结果盖掉了");
    assert.doesNotMatch(xml, /2026-01-01T00:00:00/, "来源的时间更新了");
    assert.match(xml, /shuzi\.sources/, "来源还在（GridCraft 存文件时保留自定义属性）");
    await shot("5-refreshed");
    log(`刷新：第 ${info.latest_version} 版，第一行「${first}」`);
  }




  const live = await office("实时.xlsx", fixture("sales.xlsx"));
  fakeTurn(
    {
      summary: "H 列写合计",
      artifact_id: live,
      base_version: 1,
      changes: [
        { command: "range.setValues", params: { range: "月度销售!H2", values: [["实时合计"]] } },
      ],
    },
    "写合计",
  );
  const craftFrame = (p, app) =>
    p
      .frames()
      .filter((f) => !f.isDetached() && f.url().includes(`/craft/${app}@`))
      .at(-1);
  const h2 = (p) =>
    craftFrame(p, "gridcraft")
      ?.evaluate(() => window.gridcraft.execute("cell.get", { cell: "月度销售!H2" }))
      .then((c) => String(c?.text ?? ""))
      .catch(() => null);
  const opened = (p, app, stem) =>
    until(`${app} 打开了 ${stem}`, async () =>
      JSON.stringify(
        (await craftFrame(p, app)
          ?.evaluate((a) => window[a].docInspect(), app)
          .catch(() => null)) ?? "",
      ).includes(stem),
    );
  const other = await context.newPage();
  other.on("pageerror", (error) => errors.push(error.message));
  await other.goto(`${base}/?open=office:${live}&tab=office:${live}`, { waitUntil: "load" });
  await opened(other, "gridcraft", "实时");
  await page.goto(`${base}/?session=${sid}&open=office:${live}&tab=office:${live}`, {
    waitUntil: "load",
  });
  await opened(page, "gridcraft", "实时");
  for (const p of [page, other])
    await craftFrame(p, "gridcraft").evaluate(() => {
      window.__sameFrame = true;
      return window.gridcraft.execute("edit.goTo", { reference: "月度销售!D6" });
    });
  await cardAttr("data-verdict", "ready");
  await lastCard().locator('[data-action="office-approve"]').click();
  await cardAttr("data-status", "applied");
  const shows = (p, want, what) =>
    until(what, async () => (await h2(p)) === want, 10_000).catch(async (e) => {
      await p.screenshot({ path: join(shots, `6-stale-${what}.png`) });
      throw e;
    });
  await shows(page, "实时合计", "本页的页签里出现了 AI 写的值");
  await shows(other, "实时合计", "另一个标签页里也出现了");
  for (const p of [page, other]) {
    const f = craftFrame(p, "gridcraft");
    assert.equal(await f.evaluate(() => window.__sameFrame), true, "编辑器没有重新加载");
    await until(
      "选区留着",
      async () =>
        String((await f.evaluate(() => window.gridcraft.docInspect())).selection) === "D6",
      5_000,
    );
  }
  await shot("6-xlsx-live-applied");
  await other.screenshot({ path: join(shots, "6-xlsx-live-other-tab.png") });
  await lastCard().locator('[data-action="office-undo"]').click();
  await cardAttr("data-status", "undone");
  await shows(page, "", "撤回后本页的页签里没有了");
  await shows(other, "", "撤回后另一个标签页里也没有了");
  log("开着的表格：批准、撤回都马上出现（本页 + 另一个标签页），没重新加载、选区留着");

  const doc = await office("实时.docx", fixture("report.docx"));
  fakeTurn(
    {
      summary: "改增长率",
      artifact_id: doc,
      base_version: 1,
      changes: [{ command: "edit.replaceAll", params: { text: "12.4%", with: "13.9%" } }],
    },
    "改增长率",
  );
  await page.goto(`${base}/?session=${sid}&open=office:${doc}&tab=office:${doc}`, {
    waitUntil: "load",
  });
  await opened(page, "wordcraft", "");
  const docText = async () =>
    (await craftFrame(page, "wordcraft")
      ?.evaluate(() => window.wordcraft.docInspect())
      .then((d) => JSON.stringify(d))
      .catch(() => "")) ?? "";
  await until("文档打开了", async () => (await docText()).includes("12.4%"));
  await craftFrame(page, "wordcraft").evaluate(() => (window.__sameFrame = true));
  await cardAttr("data-verdict", "ready");
  await lastCard().locator('[data-action="office-approve"]').click();
  await cardAttr("data-status", "applied");
  await until("文档里出现了 AI 改的字", async () => (await docText()).includes("13.9%"), 10_000);
  assert.equal(
    await craftFrame(page, "wordcraft").evaluate(() => window.__sameFrame),
    true,
    "文档编辑器没有重新加载",
  );
  await shot("6-docx-live-applied");
  await lastCard().locator('[data-action="office-undo"]').click();
  await cardAttr("data-status", "undone");
  await until("撤回后文档里回到原来的字", async () => (await docText()).includes("12.4%"), 10_000);
  await other.close();
  log("开着的文档：批准、撤回都马上出现");

  assert.deepEqual(errors, [], "页面报错");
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
  if (errors.length) console.error("页面报错：", errors);
  process.exit(1);
}
