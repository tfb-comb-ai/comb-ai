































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
const shots = process.env.SHOT_DIR || join(process.cwd(), "office-tier-shots");
mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const until = async (what, check, timeout = 90_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await sleep(300);
  }
  throw new Error(`等不到：${what}`);
};
const fixture = (name) =>
  readFileSync(join(process.cwd(), "../assistant/tests/fixtures/office", name));
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;
const want = (step) => !only || only.includes(step);
const PERF_RUNS = Number(process.env.PERF_RUNS || 5);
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
log("对话", sid);
const made = [];
const create = async (name, bytes) => {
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
  const file = await call(assistant, "POST", "/files", form);
  made.push(file.id);
  return file.id;
};
const detail = (id) => call(assistant, "GET", `/files/${id}`);
const latestVersion = async (id) => (await detail(id)).latest_version;
const fileOf = (id, version) => call(assistant, "GET", `/files/${id}/versions/${version}/file`);
const latestFile = async (id) => fileOf(id, await latestVersion(id));

const xmlText = async (bytes) => {
  const zip = await JSZip.loadAsync(bytes);
  const parts = await Promise.all(
    Object.values(zip.files)
      .filter((f) => f.name.endsWith(".xml"))
      .map((f) => f.async("string")),
  );
  return parts.join("\n").replace(/<[^>]+>/g, "");
};

const sourcesOf = async (bytes) => {
  const xml = await (await JSZip.loadAsync(bytes)).file("docProps/custom.xml")?.async("string");
  const m = xml && /name="shuzi\.sources"[^>]*>\s*<vt:lpwstr>([\s\S]*?)<\/vt:lpwstr>/.exec(xml);
  if (!m) return null;
  return JSON.parse(
    m[1]
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&"),
  );
};

const cellXml = async (bytes, ref) => {
  const zip = await JSZip.loadAsync(bytes);
  const sheet = Object.keys(zip.files).find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const xml = await zip.file(sheet).async("string");
  return new RegExp(`<c r="${ref}"(?:\\s[^>]*)?(?:/>|>[\\s\\S]*?</c>)`).exec(xml)?.[0] ?? null;
};
const sharedStrings = async (bytes) => {
  const xml = await (await JSZip.loadAsync(bytes)).file("xl/sharedStrings.xml")?.async("string");
  return [...(xml ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    m[1].replace(/<[^>]+>/g, ""),
  );
};
const python = (args) =>
  JSON.parse(
    execFileSync(join(assistantDir, ".venv/bin/python"), ["scripts/fake_office_turn.py", ...args], {
      cwd: assistantDir,
      env: { ...process.env, ASSISTANT_DATABASE_URL: dbUrl },
    }).toString(),
  );
const fakeTurn = (args, text) => python([sid, JSON.stringify(args), text]);

const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const xcell = (ref, v) =>
  v === null || v === undefined
    ? ""
    : typeof v === "number"
      ? `<c r="${ref}"><v>${v}</v></c>`
      : typeof v === "object"
        ? `<c r="${ref}"><f>${v.f}</f><v>${v.v}</v></c>`
        : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
const colName = (i) =>
  i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + colName(i % 26);

async function makeXlsx(sheetName, rows, sources = null) {
  const body = rows
    .map(
      (r, i) =>
        `<row r="${i + 1}">${r.map((v, j) => xcell(`${colName(j)}${i + 1}`, v)).join("")}</row>`,
    )
    .join("");
  const custom = sources !== null;
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>${custom ? '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>' : ""}</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>${custom ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/>' : ""}</Relationships>`,
  );
  zip.file(
    "xl/workbook.xml",
    `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  );
  zip.file(
    "xl/worksheets/sheet1.xml",
    `${X}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`,
  );
  if (custom)
    zip.file(
      "docProps/custom.xml",
      `${X}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="shuzi.sources"><vt:lpwstr>${JSON.stringify(
        sources,
      )
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")}</vt:lpwstr></property></Properties>`,
    );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}


const VIEW = "rent_driver_overview";
const REQUEST = {
  model_id: "demo_budget_drivers",
  view: VIEW,
  query: {
    dimensions: [`${VIEW}.closed`],
    timeDimensions: [{ dimension: `${VIEW}.month_end`, granularity: "month" }],
    measures: [`${VIEW}.budget_rent`],
    order: [[`${VIEW}.month_end`, "asc"]],
    limit: 3,
  },
};
const COLUMNS = [`${VIEW}.month_end.month`, `${VIEW}.closed`, `${VIEW}.budget_rent`];
const SOURCE = {
  sheet: "Sheet1",
  range: "A1:C4",
  query_id: "q_tier_smoke",
  columns: COLUMNS,
  header: true,
  request: REQUEST,
  at: "2026-01-01T00:00:00.000Z",
};
const sourcedXlsx = () =>
  makeXlsx(
    "Sheet1",
    [
      ["月份", "已关账", "预算租金"],
      ["旧月份甲", "旧", 1],
      ["旧月份乙", "旧", 2],
      ["旧月份丙", "旧", 3],
      [],
      ["备注", "冒烟"],
    ],
    [SOURCE],
  );

const bigXlsx = () => {
  const rows = [["编号", "名称", "区域", "数量", "单价", "金额", "成本", "毛利", "日期", "合计"]];
  for (let r = 2; r <= 20_001; r++) {
    const qty = r % 97;
    const price = (r % 13) + 0.5;
    rows.push([
      r - 1,
      `项目${r - 1}`,
      ["华东", "华南", "华北", "西南"][r % 4],
      qty,
      price,
      qty * price,
      Math.round(qty * price * 0.6 * 100) / 100,
      Math.round(qty * price * 0.4 * 100) / 100,
      `2026-${String((r % 12) + 1).padStart(2, "0")}-01`,
      r <= 3001 ? { f: `SUM(D${r}:H${r})`, v: 0 } : null,
    ]);
  }
  return makeXlsx("数据", rows);
};

let browser;
let failed = null;
const errors = [];
const perf = [];
const conflicts = [];
try {
  browser = await chromium.launch({
    executablePath: process.env.SHOT_CHROME || "/opt/google/chrome/chrome",
    args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
  });

  const contextFor = async (tier) => {
    const context = await browser.newContext({
      viewport: { width: 1680, height: 1000 },
      locale: "zh-CN",
    });
    await context.addInitScript(
      ([access, refresh, spaceId, t]) => {
        try {
          localStorage.setItem("shuzi.access_token", access);
          localStorage.setItem("shuzi.refresh_token", refresh);
          localStorage.setItem("shuzi.space", spaceId);
          if (!sessionStorage.getItem("smoke.tier")) {
            localStorage.setItem("shuzi.office.tier.v1", t);
            sessionStorage.setItem("smoke.tier", "1");
          }
        } catch {

        }
      },
      [tokens.access_token, tokens.refresh_token ?? "", space.id, tier],
    );

    await context.route("**/api/v1/assistant/chat", (route) =>
      route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
        body: 'data: {"type":"abort"}\n\ndata: [DONE]\n\n',
      }),
    );
    return context;
  };
  const newPage = async (context, label = "") => {
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    page.on("pageerror", (error) => errors.push(`${label}${error.message}`));
    return page;
  };
  const urlOf = (id, withSession = true) =>
    `${base}/?${withSession ? `session=${sid}&` : ""}open=office:${id}&tab=office:${id}`;
  const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`) });
  const pane = (page, format) =>
    page.locator(`[data-slot="artifact-pane"][data-office="${format}"]`);


  const READY = ([format, tier]) => {
    const p = document.querySelector(`[data-slot="artifact-pane"][data-office="${format}"]`);
    if (!p || p.getAttribute("data-tier") !== tier || p.getAttribute("data-status") !== "saved")
      return false;
    if (p.querySelector('[data-slot="office-opening"]')) return false;
    if (tier === "standard") return !!p.querySelector('iframe[data-slot="craft-editor"]');
    if (format === "pptx")
      return !!p.querySelector('[data-slot="slides-editor"][data-ready="true"]');
    return !!p.querySelector("canvas");
  };

  const PAINTED = ([format, tier]) => {
    const p = document.querySelector(`[data-slot="artifact-pane"][data-office="${format}"]`);
    if (!p || tier !== "web" || format === "pptx") return true;
    if (format === "xlsx") return !!p.querySelector('canvas[id^="univer-sheet-main-canvas_"]');
    return [...p.querySelectorAll('canvas[id^="univer-doc-main-canvas"]')].some(
      (c) => c.height > 200,
    );
  };
  const ready = (page, format, tier, timeout = 180_000) =>
    page.waitForFunction(READY, [format, tier], { polling: 100, timeout });

  const open = async (page, id, format, tier, withSession = true, painted = null) => {
    const t0 = Date.now();
    await page.goto(urlOf(id, withSession), { waitUntil: "commit" });
    await ready(page, format, tier).catch(async (error) => {
      await shot(page, `not-open-${format}-${tier}`);
      throw new Error(`${format} 在${tier}里没打开：${error.message.split("\n")[0]}`);
    });
    const ms = Date.now() - t0;
    if (painted) {
      await page
        .waitForFunction(PAINTED, [format, tier], { polling: 50, timeout: 60_000 })
        .catch(async (error) => {
          await shot(page, `not-painted-${format}-${tier}`);
          const canvases = await page.evaluate(() =>
            [...document.querySelectorAll('[data-slot="artifact-pane"] canvas')].map(
              (c) => `${c.id}:${c.width}x${c.height}`,
            ),
          );
          throw new Error(
            `${format} 在${tier}里没画出来：${error.message.split("\n")[0]}（画布 ${canvases.join(", ")}）`,
          );
        });
      painted.ms = Date.now() - t0;
    }
    return ms;
  };
  const switchTo = async (page, format, tier) => {
    await pane(page, format)
      .locator(`[data-slot="office-tier-switch"] [data-tier="${tier}"]`)
      .click();
    await ready(page, format, tier);
    if (process.env.BURST) {
      const t = Date.now();
      for (const ms of [0, 500, 1500, 4000]) {
        await sleep(Math.max(0, t + ms - Date.now()));
        await shot(page, `burst-${format}-${tier}-${++burst}-${ms}`);
      }
    }
  };
  let burst = 0;


  const APP = { xlsx: "gridcraft", docx: "wordcraft", pptx: "deckcraft" };
  const craftFrame = (page, app) =>
    page
      .frames()
      .filter((f) => !f.isDetached() && f.url().includes(`/craft/${app}@`))
      .at(-1);
  const craftExec = (page, app, id, params = {}) =>
    craftFrame(page, app).evaluate(([a, id, p]) => window[a].execute(id, p), [app, id, params]);
  const craftText = async (page, format) => {
    const app = APP[format];
    return JSON.stringify(await craftFrame(page, app).evaluate((a) => window[a].docInspect(), app));
  };
  const craftCell = async (page, ref) =>
    String((await craftExec(page, "gridcraft", "cell.get", { cell: ref }))?.text ?? "");

  const craftType = async (page, format, text, cell = "A20") => {
    const app = APP[format];
    const box = await pane(page, format).locator('iframe[data-slot="craft-editor"]').boundingBox();
    if (app === "gridcraft") {
      await page.mouse.click(box.x + 400, box.y + 400);
      await craftExec(page, app, "edit.goTo", { reference: cell });
      await page.keyboard.insertText(text);
      await sleep(300);
      await page.keyboard.press("Enter");
    } else if (app === "wordcraft") {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await craftExec(page, app, "select.text", { text: "本月销售额" });
      await page.keyboard.insertText(text);
    } else {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      const slide = await craftExec(page, app, "slide.inspect", { index: 0 });
      const shape = slide.shapes.find((s) => typeof s.text === "string" && s.text);
      await craftExec(page, app, "text.edit", { id: shape.id, end: true });
      await page.keyboard.insertText(text);
      await page.keyboard.press("Escape");
    }
  };


  const webCell = (page, row, col, sheet = null) =>
    page.evaluate(
      ([r, c, s]) => {
        const book = window.__shuziOffice?.getActiveWorkbook?.();
        const ws = s ? book?.getSheetByName(s) : book?.getActiveSheet();
        const range = ws?.getRange(r, c);
        return range ? { v: range.getRawValue(), t: range.getCellData?.()?.t ?? null } : null;
      },
      [row, col, sheet],
    );

  const typeInCell = async (page, row, col, text) => {

    await until(
      "Univer 的画布就绪",
      () =>
        page.evaluate(() => {
          window.__shuziOffice.getActiveWorkbook().getActiveSheet().getScrollState();
          return true;
        }),
      20_000,
    );
    const point = await page.evaluate(
      ([r, c]) => {
        const sheet = window.__shuziOffice.getActiveWorkbook().getActiveSheet();
        const rect = sheet.getRange(r, c).getCellRect();
        const scroll = sheet.getScrollState();
        const top = sheet
          .getRange(scroll.sheetViewStartRow, scroll.sheetViewStartColumn)
          .getCellRect();
        const canvas = document
          .querySelector('canvas[id^="univer-sheet-main-canvas_"]')
          .getBoundingClientRect();
        return {
          x: canvas.left + 46 + rect.left - top.left - scroll.offsetX + rect.width / 2,
          y: canvas.top + 20 + rect.top - top.top - scroll.offsetY + rect.height / 2,
        };
      },
      [row, col],
    );


    const a1 = await webCell(page, 0, 0);
    for (let attempt = 0; attempt < 5; attempt++) {
      await page.mouse.click(point.x, point.y);
      await sleep(300);
      const at = await page.evaluate(() => {
        const range = window.__shuziOffice.getActiveWorkbook().getActiveRange();
        return range ? [range.getRow(), range.getColumn()] : null;
      });
      if (at?.[0] !== row || at?.[1] !== col) {
        log(`点了第 ${row + 1} 行第 ${col + 1} 列，选区在 ${JSON.stringify(at)}，再点一次`);
        await sleep(500);
        continue;
      }
      await page.keyboard.type(text);
      await page.keyboard.press("Enter");
      await sleep(300);
      if (String((await webCell(page, row, col))?.v) === text) {
        assert.deepEqual(await webCell(page, 0, 0), a1, "打字没写到别的格子（A1）里");
        return;
      }
    }
    throw new Error(`没能在表格里打进「${text}」`);
  };
  const typeInDoc = async (page, text) => {
    const canvas = await pane(page, "docx").locator("canvas").first().boundingBox();
    await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + 160);
    await sleep(300);
    await page.keyboard.press("Home");
    await page.keyboard.type(text);
    await sleep(300);
  };
  const typeInDeck = async (page, text) => {
    await page.locator('[data-element="s1-sp67"]').dblclick();
    await page.locator('[data-slot="slide-text-editor"]').waitFor();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(text);
    await page.locator('[data-slot="slides-viewport"]').click({ position: { x: 5, y: 5 } });
  };
  const webText = (page, format) =>
    format === "pptx"
      ? page.evaluate(() => JSON.stringify(window.__shuziSlides?.deck?.() ?? null))
      : page.evaluate(
          () => window.__shuziOffice?.getActiveDocument?.()?.save().body.dataStream ?? "",
        );
  const continueIfGate = async (page, format) => {
    const gate = pane(page, format).locator('[data-slot="web-loss"][data-gate="true"]');
    await sleep(800);
    if (await gate.count()) {
      log(format, "有 Web 版留不住的内容，点「继续在 Web 版里改」");
      await gate.locator('[data-action="web-loss-continue"]').click();
    }
  };
  const waitSaved = async (page, format, id, version, what) =>
    until(
      what,
      async () =>
        (await latestVersion(id)) >= version &&
        (await pane(page, format).getAttribute("data-status")) === "saved",
      60_000,
    );


  if (want("sources") || want("unsaved")) {
    const context = await contextFor("standard");
    const page = await newPage(context, "sources: ");
    const id = await create("来源往返.xlsx", await sourcedXlsx());
    log("sources 文件", id);
    await open(page, id, "xlsx", "standard");
    await until("GridCraft 打开了文件", async () => (await craftCell(page, "A6")) === "备注");
    await switchTo(page, "xlsx", "web");
    assert.equal(await page.evaluate(() => localStorage.getItem("shuzi.office.tier.v1")), "web");
    await until("Web 版里有内容", async () => (await webCell(page, 5, 0))?.v === "备注");
    const webText1 = `网页改${Date.now() % 10000}`;
    await typeInCell(page, 9, 0, webText1);
    await waitSaved(page, "xlsx", id, 2, "Web 版自动保存出第 2 版");
    let bytes = await latestFile(id);
    assert.equal(await latestVersion(id), 2);
    assert.ok((await xmlText(bytes)).includes(webText1), "第 2 版里有 Web 版改的那一格");
    assert.deepEqual(
      (await sourcesOf(bytes))?.map((s) => `${s.sheet}!${s.range}@${s.at}`),
      ["Sheet1!A1:C4@2026-01-01T00:00:00.000Z"],
      "Web 版存出来的第 2 版里来源记录原样还在",
    );
    await shot(page, "sources-1-web-saved");
    await switchTo(page, "xlsx", "standard");
    await until(
      "标准版里看得到 Web 版改的那一格",
      async () => (await craftCell(page, "A10")) === webText1,
    );
    assert.equal(await latestVersion(id), 2, "切档位本身不出新版本");
    const stdText = `标准改${Date.now() % 10000}`;
    await craftType(page, "xlsx", stdText, "B10");
    await waitSaved(page, "xlsx", id, 3, "标准版自动保存出第 3 版");
    bytes = await latestFile(id);
    const text3 = await xmlText(bytes);
    assert.ok(text3.includes(stdText) && text3.includes(webText1), "第 3 版里两边改的都在");
    assert.equal((await sourcesOf(bytes))?.length, 1, "标准版存出来的第 3 版里来源记录还在");
    await shot(page, "sources-2-standard-saved");
    await switchTo(page, "xlsx", "web");
    await until(
      "Web 版里看得到标准版改的那一格",
      async () => (await webCell(page, 9, 1))?.v === stdText,
    );
    assert.equal(String((await webCell(page, 9, 0))?.v), webText1);
    assert.equal(
      await pane(page, "xlsx")
        .locator('[data-slot="office-sources"] [data-source="Sheet1!A1:C4"]')
        .count(),
      1,
      "Web 版里来源条还在（读的是文件里的记录）",
    );
    await shot(page, "sources-3-web-again");
    log("sources：标准 → Web 改 → 标准改 → Web，来源记录和两边的改动都在");


    if (want("unsaved")) {
      const before = await latestVersion(id);
      const quick = `没存就切${Date.now() % 10000}`;
      const puts = [];
      const onPut = (r) => {
        if (
          r.method() === "PUT" &&
          r.url().includes(`/files/${id}`) &&
          !r.url().includes("/presence")
        )
          puts.push(Date.now());
      };
      page.on("request", onPut);
      await typeInCell(page, 10, 0, quick);
      const clickedAt = Date.now();
      assert.equal(puts.length, 0, "点切换之前还没自动保存（测的是“有没存的改动时切”）");
      assert.equal(await pane(page, "xlsx").getAttribute("data-status"), "dirty");
      await switchTo(page, "xlsx", "standard");
      await until(
        "标准版里看得到没存就切的那一格",
        async () => (await craftCell(page, "A11")) === quick,
      );
      await sleep(4000);
      assert.equal(await latestVersion(id), before + 1, "切之前先存上了，版本号正好加 1");
      assert.ok(puts.length >= 1 && puts[0] >= clickedAt - 50, "保存是点切换引起的");
      assert.ok((await xmlText(await latestFile(id))).includes(quick));
      page.off("request", onPut);
      await shot(page, "unsaved-standard");
      log(`unsaved：切过去之前存上了（第 ${before + 1} 版），标准版里有「${quick}」`);
    }
    await context.close();
  }


  if (want("conflict")) {
    const context = await contextFor("web");
    const page = await newPage(context, "conflict: ");
    const id = await create("切档冲突.xlsx", fixture("sales.xlsx"));
    await open(page, id, "xlsx", "web");
    const mine = `我的没存${Date.now() % 10000}`;
    await typeInCell(page, 19, 0, mine);

    const repacked = await (
      await JSZip.loadAsync(fixture("sales.xlsx"))
    ).generateAsync({
      type: "uint8array",
      compression: "DEFLATE",
    });
    const form = new FormData();
    form.append(
      "meta",
      JSON.stringify({ base_version: 1, edit_id: `smoke-${Date.now()}`, saved_as: "original" }),
    );
    form.append("file", new Blob([repacked]), "切档冲突.xlsx");
    await call(assistant, "PUT", `/files/${id}`, form);
    await pane(page, "xlsx")
      .locator('[data-slot="office-tier-switch"] [data-tier="standard"]')
      .click();
    await sleep(4000);
    await shot(page, "conflict-1");
    const status = await pane(page, "xlsx").getAttribute("data-status");
    log(
      `conflict：点标准版之后 data-tier=${await pane(page, "xlsx").getAttribute("data-tier")}、` +
        `状态 ${status}、最新第 ${await latestVersion(id)} 版`,
    );
    assert.equal(await pane(page, "xlsx").getAttribute("data-tier"), "web", "冲突时不切档位");
    assert.equal(status, "conflict", "状态是冲突");
    const bar = pane(page, "xlsx").locator('[data-slot="office-conflict"]');
    assert.equal(await bar.count(), 1, "出现冲突处理条");
    for (const action of [
      "office-conflict-copy",
      "office-conflict-theirs",
      "office-conflict-discard",
    ])
      assert.equal(
        await bar.locator(`[data-action="${action}"]`).count(),
        1,
        `冲突处理条上有 ${action}`,
      );
    assert.equal(String((await webCell(page, 19, 0))?.v), mine, "我的改动还在编辑器里");
    assert.equal(await latestVersion(id), 2, "没有叠在别人的那一版上再存一版");
    log(
      `conflict：不切、给冲突处理（${(await bar.innerText()).replace(/\s+/g, " ").slice(0, 80)}），我的改动还在`,
    );
    await context.close();
  }


  for (const [format, name, fx] of [
    ["docx", "往返.docx", "report.docx"],
    ["pptx", "往返.pptx", "review.pptx"],
  ]) {
    if (!want(format)) continue;
    const context = await contextFor("web");
    const page = await newPage(context, `${format}: `);
    const id = await create(name, fixture(fx));
    log(format, "文件", id);
    await open(page, id, format, "web");
    await continueIfGate(page, format);
    const webEdit = `网页${format}${Date.now() % 10000}`;
    if (format === "docx") await typeInDoc(page, webEdit);
    else await typeInDeck(page, webEdit);
    await waitSaved(page, format, id, 2, `${format} Web 版自动保存`);
    assert.ok(
      (await xmlText(await latestFile(id))).includes(webEdit),
      "存下来的里面有 Web 版改的字",
    );
    await switchTo(page, format, "standard");
    await until(
      `标准版里看得到 Web 版改的字`,
      async () => (await craftText(page, format)).includes(webEdit),
      120_000,
    );
    const stdEdit = `标准${format}${Date.now() % 10000}`;
    const v = await latestVersion(id);
    await craftType(page, format, stdEdit);
    await waitSaved(page, format, id, v + 1, `${format} 标准版自动保存`);
    const saved = await xmlText(await latestFile(id));
    assert.ok(saved.includes(stdEdit) && saved.includes(webEdit), "存下来的里面两边的字都在");
    await shot(page, `${format}-1-standard`);
    await switchTo(page, format, "web");
    await continueIfGate(page, format);
    await until(
      `Web 版里看得到标准版改的字`,
      async () => {
        const text = await webText(page, format);
        return text.includes(stdEdit) && text.includes(webEdit);
      },
      30_000,
    ).catch(async (error) => {
      await shot(page, `${format}-2-web-missing`);
      throw error;
    });
    await shot(page, `${format}-2-web`);
    log(`${format}：Web 改 → 标准看得到 → 标准改 → Web 看得到`);
    await context.close();
  }


  if (want("ai")) {
    const context = await contextFor("web");
    const page = await newPage(context, "ai: ");
    const card = (summary) =>
      page.locator('[data-slot="office-card"]').filter({ hasText: summary });
    const cardIs = (summary, attr, value) =>
      until(
        `卡片「${summary}」${attr}=${value}`,
        async () => (await card(summary).getAttribute(attr)) === value,
        120_000,
      ).catch(async (error) => {
        await shot(page, `ai-card-${attr}`);
        throw new Error(
          `${error.message}（现在是 ${await card(summary)
            .getAttribute(attr)
            .catch(() => "?")}）`,
        );
      });
    const xlsx = await create("AI写入.xlsx", fixture("sales.xlsx"));
    fakeTurn(
      {
        summary: "H2 写一个值",
        artifact_id: xlsx,
        base_version: 1,
        changes: [
          { command: "range.setValues", params: { range: "月度销售!H2", values: [["AI第一笔"]] } },
        ],
      },
      "写一格",
    );
    await open(page, xlsx, "xlsx", "web");
    await page.evaluate(() => (window.__noReload = true));
    await cardIs("H2 写一个值", "data-verdict", "ready");
    const v1 = await latestVersion(xlsx);
    const approvedAt = Date.now();
    await card("H2 写一个值").locator('[data-action="office-approve"]').click();
    await cardIs("H2 写一个值", "data-status", "applied");
    await until(
      "Web 版里出现 AI 写的值",
      async () => (await webCell(page, 1, 7, "月度销售"))?.v === "AI第一笔",
      10_000,
    ).catch(async (error) => {
      await shot(page, "ai-1-stale");
      throw error;
    });
    const shownMs = Date.now() - approvedAt;
    await ready(page, "xlsx", "web", 10_000);
    assert.equal(await page.evaluate(() => window.__noReload), true, "页面没有重新加载");
    assert.equal(await latestVersion(xlsx), v1 + 1, "版本号加了 1");
    await shot(page, "ai-1-applied");
    log(`ai：批准后 ${shownMs} ms 内 Web 版里出现了 AI 写的值，没重新加载页面`);





    for (const tier of ["web", "standard"]) {
      const file = await create(`AI写入-没存-${tier}.xlsx`, fixture("sales.xlsx"));
      const summary = `H3 写一个值（${tier}）`;
      fakeTurn(
        {
          summary,
          artifact_id: file,
          base_version: 1,
          changes: [
            {
              command: "range.setValues",
              params: { range: "月度销售!H3", values: [["AI第二笔"]] },
            },
          ],
        },
        "再写一格",
      );
      await page.evaluate((t) => localStorage.setItem("shuzi.office.tier.v1", t), tier);
      await open(page, file, "xlsx", tier);
      await page.evaluate(() => (window.__noReload = true));
      await cardIs(summary, "data-verdict", "ready");
      const mineText = `我没存的${Date.now() % 10000}`;
      if (tier === "web")
        await typeInCell(page, 19, 0, mineText);
      else {
        await until("GridCraft 打开了", async () => (await craftCell(page, "月度销售!A1")) !== "");
        await craftType(page, "xlsx", mineText, "A20");
      }

      await until(
        "页签报了未保存",
        async () => (await pane(page, "xlsx").getAttribute("data-status")) === "dirty",
        5_000,
      );
      assert.equal(await latestVersion(file), 1, "点批准之前还没存");
      await card(summary).locator('[data-action="office-approve"]').click();
      await until(
        "卡片有了结果",
        async () =>
          ["applied", "conflict", "failed", "invalid"].includes(
            await card(summary).getAttribute("data-status"),
          ),
        60_000,
      );
      const result = await card(summary).getAttribute("data-status");
      await sleep(3000);
      const info = await detail(file);
      const saved = await xmlText(await latestFile(file));
      const mineShown = async () =>
        tier === "web"
          ? String((await webCell(page, 19, 0, "月度销售"))?.v) === mineText
          : (await craftCell(page, "月度销售!A20")) === mineText;
      const aiShown = async () =>
        tier === "web"
          ? (await webCell(page, 2, 7, "月度销售"))?.v === "AI第二笔"
          : (await craftCell(page, "月度销售!H3")) === "AI第二笔";
      await shot(page, `ai-2-dirty-${tier}-${result}`);

      assert.ok(saved.includes(mineText), `${tier}：我没存的改动被存上了`);
      assert.equal(
        info.versions.find((x) => x.version === 2)?.source !== "assistant",
        true,
        `${tier}：第 2 版是我的改动`,
      );
      await until(`${tier}：编辑器里我的改动还在`, mineShown, 10_000);
      assert.equal(await page.evaluate(() => window.__noReload), true, "页面没有重新加载");
      if (result === "applied") {
        assert.equal(info.latest_version, 3, "先存上一版（我的），再执行出一版（AI 的）");
        assert.ok(saved.includes("AI第二笔"));
        await until(`${tier}：编辑器里 AI 的改动也在`, aiShown, 10_000);
        log(`ai（${tier}）：有没存的改动时批准，先存上、AI 的叠在上面，两处都在`);
      } else {
        assert.equal(result, "conflict", `${tier}：卡片结果 ${result}`);
        assert.equal(info.latest_version, 2, "AI 的改动没有执行（只有我存上的那一版）");
        assert.ok(!saved.includes("AI第二笔"));
        const text = (await card(summary).innerText()).replace(/\s+/g, " ");
        log(
          `ai（${tier}）：⚠ 有没存的改动时批准 → 我的改动先存上了（第 2 版），但 AI 的改动没叠上去：卡片 conflict` +
            `（服务端要求提议基线 = 最新一版）。卡片：${text.slice(0, 160)}`,
        );
        conflicts.push(tier);
      }
    }
    await page.evaluate(() => localStorage.setItem("shuzi.office.tier.v1", "web"));


    const doc = await create("AI写入.docx", fixture("report.docx"));
    fakeTurn(
      {
        summary: "改增长率",
        artifact_id: doc,
        base_version: 1,
        changes: [{ command: "edit.replaceAll", params: { text: "12.4%", with: "13.9%" } }],
      },
      "改增长率",
    );
    await open(page, doc, "docx", "web");
    await until("文档打开了", async () => (await webText(page, "docx")).includes("12.4%"));
    await page.evaluate(() => (window.__noReload = true));
    await cardIs("改增长率", "data-verdict", "ready");
    const dv = await latestVersion(doc);
    const t0 = Date.now();
    await card("改增长率").locator('[data-action="office-approve"]').click();
    await cardIs("改增长率", "data-status", "applied");
    await until(
      "Web 版文档里出现 AI 改的字",
      async () => (await webText(page, "docx")).includes("13.9%"),
      10_000,
    ).catch(async (error) => {
      await shot(page, "ai-3-docx-stale");
      throw error;
    });
    assert.equal(await page.evaluate(() => window.__noReload), true, "页面没有重新加载");
    assert.equal(await latestVersion(doc), dv + 1);
    await shot(page, "ai-3-docx-applied");
    log(`ai：docx 批准后 ${Date.now() - t0} ms 内 Web 版里出现了 AI 改的字`);



    const art = await create("AI写入-图示.docx", fixture("smartart.docx"));
    fakeTurn(
      {
        summary: "图示文档改增长率",
        artifact_id: art,
        base_version: 1,
        changes: [{ command: "edit.replaceAll", params: { text: "12.4%", with: "13.9%" } }],
      },
      "改图示文档的增长率",
    );
    await open(page, art, "docx", "web");
    await pane(page, "docx")
      .locator('[data-slot="web-loss"][data-gate="true"]')
      .waitFor({ timeout: 15_000 });
    await cardIs("图示文档改增长率", "data-verdict", "ready");
    await typeInDoc(page, "没确认就批准");
    await sleep(2500);
    assert.equal(await pane(page, "docx").getAttribute("data-status"), "dirty", "改了、没存");
    assert.equal(await latestVersion(art), 1);
    await card("图示文档改增长率").locator('[data-action="office-approve"]').click();
    const heldToast = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "请先在文件页签里确认或改用标准版" });
    await heldToast
      .first()
      .waitFor({ timeout: 15_000 })
      .catch(async () => {
        await sleep(3000);
        await shot(page, "ai-4-held-no-toast");
        throw new Error(
          `批准时没有提示“先确认”（现在最新是第 ${await latestVersion(art)} 版、卡片 ${await card(
            "图示文档改增长率",
          ).getAttribute("data-status")}）`,
        );
      });
    await sleep(2000);
    assert.equal(await latestVersion(art), 1, "没存出没有 SmartArt 的一版，也没执行");
    assert.equal(
      await card("图示文档改增长率").getAttribute("data-status"),
      null,
      "提议留着（没发失败回执）",
    );
    assert.equal(await pane(page, "docx").getAttribute("data-status"), "dirty", "我的改动还在");
    await shot(page, "ai-4-held");
    log("ai：带 SmartArt、没确认时批准 → 提示先确认，没存、没执行，提议还在");
    await context.close();
  }


  if (want("network")) {
    const id = await create("网络.xlsx", fixture("sales.xlsx"));
    for (const tier of ["standard", "web"]) {
      const context = await contextFor(tier);
      const page = await newPage(context, `network-${tier}: `);
      const urls = [];
      const univerBodies = [];
      page.on("request", (r) => urls.push(r.url()));
      page.on("response", async (r) => {
        const url = r.url();
        if (!/\/_next\/static\/chunks\/.*\.js/.test(url)) return;

        const body = await r.text().catch(() => "");
        if (
          /node_modules\/@univerjs\/[a-z-]+\/lib\//.test(body) &&
          /class\s+\w*Univer\w*\b/.test(body)
        )
          univerBodies.push(url);
      });
      await open(page, id, "xlsx", tier, false);

      await sleep(15_000);
      const univerUrls = urls.filter((u) => /univer/i.test(u));
      const craftWasm = urls.filter((u) => /\/craft\/.*\.wasm/.test(u));
      const craftAny = urls.filter((u) => /\/craft\//.test(u));
      const facade = await page.evaluate(() => Boolean(window.__shuziOffice));
      log(
        `network ${tier}：请求 ${urls.length} 个；地址含 univer ${univerUrls.length} 个、正文含 Univer 代码的块 ${univerBodies.length} 个、` +
          `/craft/ ${craftAny.length} 个（wasm ${craftWasm.length}）、window.__shuziOffice=${facade}`,
      );
      if (tier === "standard") {
        assert.deepEqual(univerUrls, [], "记住标准版：不该请求 Univer 的代码块（地址）");
        assert.deepEqual(univerBodies, [], "记住标准版：不该加载 Univer 的代码（正文）");
        assert.equal(facade, false, "记住标准版：Univer 没挂起来");
        assert.ok(
          craftWasm.length > 0,
          "对照：标准版是要取 GridCraft 的 wasm 的（否则上面的判断没意义）",
        );
      } else {
        assert.deepEqual(craftWasm, [], "记住 Web 版：不该请求 /craft/ 下的 wasm");
        assert.deepEqual(craftAny, [], "记住 Web 版：不该请求 /craft/ 下的任何东西");
        assert.ok(
          univerBodies.length > 0 || univerUrls.length > 0,
          "对照：Web 版是要取 Univer 的（否则上面的判断没意义）",
        );
      }
      await context.close();
    }
  }


  if (want("pro")) {
    const context = await contextFor("web");
    const page = await newPage(context, "pro: ");
    const id = await create("高阶.xlsx", fixture("sales.xlsx"));
    await open(page, id, "xlsx", "web");
    const items = await pane(page, "xlsx")
      .locator('[data-slot="office-tier-switch"] [data-tier]')
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-tier")));
    const pro = items.find((t) => t !== "web" && t !== "standard");
    if (!pro)
      log(`pro：开关里只有 ${items.join(" / ")}，没有高阶版（开发栈没有 office_pro 授权），跳过`);
    else {
      for (const from of ["web", "standard"]) {
        if ((await pane(page, "xlsx").getAttribute("data-tier")) !== from)
          await switchTo(page, "xlsx", from);
        await pane(page, "xlsx")
          .locator(`[data-slot="office-tier-switch"] [data-tier="${pro}"]`)
          .click();
        await until(
          "进了高阶版",
          async () => (await pane(page, "xlsx").getAttribute("data-tier")) === pro,
        );
        await sleep(3000);
        await pane(page, "xlsx")
          .locator(`[data-slot="office-tier-switch"] [data-tier="${from}"]`)
          .click();
        if (from === "web") {


          const state = await page
            .waitForFunction(
              () => {
                const p = document.querySelector('[data-slot="artifact-pane"][data-office="xlsx"]');
                if (!p || p.getAttribute("data-tier") !== "web") return false;
                if (p.querySelector('[data-slot="office-opening"]')) return false;
                return { painted: !!p.querySelector('canvas[id^="univer-sheet-main-canvas_"]') };
              },
              null,
              { polling: 50, timeout: 90_000 },
            )
            .then((h) => h.jsonValue());
          assert.ok(
            state.painted,
            "从高阶回到 Web 版：“正在打开”撤掉时主画布还没画出来（还在骨架）",
          );
        }
        await ready(page, "xlsx", from);
        log(`pro：${from} → 高阶 → 回来是 ${from}`);
      }
    }
    await context.close();
  }


  if (want("refresh")) {
    const context = await contextFor("web");
    const page = await newPage(context, "refresh: ");
    const expected = await call(api, "POST", "/query", REQUEST);
    const firstMonth = String(expected.data?.[0]?.[COLUMNS[0]] ?? "").slice(0, 7);
    assert.match(firstMonth, /^\d{4}-\d{2}$/, "查询结果第一行有月份");
    const id = await create("刷新.xlsx", await sourcedXlsx());
    await open(page, id, "xlsx", "web");
    const refresh = pane(page, "xlsx").locator('[data-action="office-refresh"]');
    await refresh.waitFor();
    const before = await latestVersion(id);
    const barBefore = await pane(page, "xlsx").locator('[data-slot="office-sources"]').innerText();
    await refresh.click();
    await until("刷新存出了新的一版", async () => (await latestVersion(id)) > before, 60_000).catch(
      async (error) => {
        await shot(page, "refresh-not-saved");
        throw error;
      },
    );
    assert.equal(await latestVersion(id), before + 1, "刷新正好存一版");
    const a2 = await webCell(page, 1, 0);
    assert.equal(a2?.v, firstMonth, `Web 版里 A2 是「${firstMonth}」`);
    const bytes = await latestFile(id);
    const sources = await sourcesOf(bytes);
    assert.equal(sources?.length, 1, "来源记录还在");
    assert.notEqual(sources[0].at, SOURCE.at, "来源时间更新了");
    const a2xml = await cellXml(bytes, "A2");
    const b2xml = await cellXml(bytes, "B2");
    const c2xml = await cellXml(bytes, "C2");
    log("refresh 存下来的 A2 / B2 / C2：", a2xml, b2xml, c2xml);
    assert.match(a2xml ?? "", /\bt="(s|inlineStr|str)"/, "月份是文字格（没被猜成日期 / 数字）");
    const a2text = /t="s"/.test(a2xml)
      ? (await sharedStrings(bytes))[Number(/<v>(\d+)<\/v>/.exec(a2xml)[1])]
      : (a2xml.replace(/<[^>]+>/g, "") ?? "");
    assert.equal(a2text, firstMonth, "文字原样");
    assert.doesNotMatch(c2xml ?? "", /\bt="(s|inlineStr|str)"/, "金额是数");
    assert.ok(!(await xmlText(bytes)).includes("旧月份甲"), "旧数据被盖掉了");

    await until(
      "来源条上的时间更新了",
      async () =>
        (await pane(page, "xlsx").locator('[data-slot="office-sources"]').innerText()) !==
        barBefore,
      10_000,
    ).catch(async (error) => {
      await shot(page, "refresh-bar-stale");
      throw new Error(`${error.message}（还是「${barBefore.replace(/\s+/g, " ")}」）`);
    });
    await shot(page, "refresh-done");
    log(`refresh：第 ${before + 1} 版，A2「${firstMonth}」是文字，来源时间 ${sources[0].at}`);
    await context.close();
  }


  if (want("perf")) {
    const perfOnly = process.env.PERF_FILES ? process.env.PERF_FILES.split(",") : null;
    const files = [
      { label: "xlsx 小", format: "xlsx", id: await create("耗时-小.xlsx", fixture("sales.xlsx")) },
      {
        label: "xlsx 大(2万行)",
        format: "xlsx",
        id: await create("耗时-大.xlsx", await bigXlsx()),
      },
      { label: "docx", format: "docx", id: await create("耗时.docx", fixture("report.docx")) },
      { label: "pptx", format: "pptx", id: await create("耗时.pptx", fixture("review.pptx")) },
    ].filter(
      (f) =>
        !perfOnly ||
        perfOnly.includes(f.label.split(" ")[0] + (f.label.includes("大") ? "-big" : "")),
    );

    const backendUp = async () => {
      for (let ok = 0; ok < 5;) {
        ok = (await fetch(`${api}/spaces`, { headers: auth })
          .then((r) => r.ok)
          .catch(() => false))
          ? ok + 1
          : 0;
        await sleep(2000);
      }
    };

    const crashes = [];
    const opens = async (slot, f, tier) => {
      for (let attempt = 1; ; attempt++) {
        let crashed = false;
        const onCrash = () => (crashed = true);
        slot.page.on("crash", onCrash);
        try {
          const painted = {};
          const ms = await open(slot.page, f.id, f.format, tier, false, painted);
          return { ms, painted: painted.ms };
        } catch (error) {
          if (crashed || /crash/i.test(error.message)) crashes.push(`${f.label} ${tier}`);
          if (attempt >= 3) throw error;
          log(
            `${f.label} ${tier} 没打开（${crashed ? "页签崩了" : error.message.slice(0, 80)}），等后端稳定后换个页面重测这一次`,
          );
          await slot.page.close().catch(() => null);
          slot.page = await newPage(slot.context, slot.label);
          await backendUp();
        } finally {
          slot.page.off("crash", onCrash);
        }
      }
    };

    for (const tier of ["web", "standard"]) {
      const context = await contextFor(tier);
      const slot = {
        context,
        label: `warm-${tier}: `,
        page: await newPage(context, `warm-${tier}: `),
      };
      for (const f of files) {
        const { ms } = await opens(slot, f, tier);
        log(`热身 ${f.label} ${tier} ${ms} ms（不计）`);
      }
      await context.close();
    }
    for (const tier of ["web", "standard"])
      for (const f of files) {
        const context = await contextFor(tier);
        const label = `perf-${tier}: `;
        const slot = { context, label, page: await newPage(context, label) };
        const cold = await opens(slot, f, tier);
        await shot(slot.page, `perf-${tier}-${f.format}-${f.label.length}`);
        const hot = [];
        for (let i = 0; i < PERF_RUNS; i++) {
          await slot.page.close();
          slot.page = await newPage(context, label);
          hot.push(await opens(slot, f, tier));
        }
        await context.close();
        perf.push({ label: f.label, tier, cold, hot });
        log(
          `耗时 ${f.label} ${tier}：冷 ${cold.ms}（画出 ${cold.painted}）ms；热 ${hot.map((h) => `${h.ms}（${h.painted}）`).join(" / ")} ms`,
        );
      }
    if (crashes.length)
      log(`⚠ 打开时页签崩过 ${crashes.length} 次：${crashes.join("、")}（已换页面重测）`);
  }

  assert.deepEqual(errors, [], "页面报错");
  log("三档冒烟通过");
} catch (error) {
  failed = error;
} finally {
  if (perf.length) {
    const median = (xs) => {
      const s = [...xs].sort((a, b) => a - b);
      return s.length % 2
        ? s[(s.length - 1) / 2]
        : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
    };
    console.log(
      "\n打开耗时（毫秒）。就绪 = 导航开始 → 外壳 data-status=saved 且‘正在打开’遮罩消失；" +
        "画出 = Web 版的表格 / 文档主画布出现（Univer 自己的骨架过去之后；标准版和 Web 版演示同就绪）",
    );
    console.log(
      "| 文件 | 档位 | 冷：就绪 | 冷：画出 | 热就绪中位数 | 热就绪最大值 | 热画出中位数 | 热画出最大值 | 热就绪各次 |",
    );
    console.log("|---|---|---:|---:|---:|---:|---:|---:|---|");
    for (const p of perf) {
      const ready = p.hot.map((h) => h.ms);
      const painted = p.hot.map((h) => h.painted);
      console.log(
        `| ${p.label} | ${p.tier === "web" ? "Web 版" : "标准版"} | ${p.cold.ms} | ${p.cold.painted} | ` +
          `${median(ready)} | ${Math.max(...ready)} | ${median(painted)} | ${Math.max(...painted)} | ${ready.join(" / ")} |`,
      );
    }
  }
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
