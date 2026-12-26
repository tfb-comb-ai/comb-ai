


















import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR || join(process.cwd(), "office-web-shots");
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
  return parts.join("\n").replace(/<[^>]+>/g, "");
};

const CASES = [
  { format: "xlsx", app: "gridcraft", name: "销售分析.xlsx", fixture: "sales.xlsx" },
  { format: "docx", app: "wordcraft", name: "经营月报.docx", fixture: "report.docx" },
  { format: "pptx", app: "deckcraft", name: "经营回顾.pptx", fixture: "review.pptx" },
].filter((c) => !only || only.includes(c.format));

let browser;
let failed = null;
const errors = [];
const timings = [];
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

        if (!sessionStorage.getItem("smoke.tier")) {
          localStorage.setItem("shuzi.office.tier.v1", "web");
          sessionStorage.setItem("smoke.tier", "1");
        }
      } catch {

      }
    },
    [tokens.access_token, tokens.refresh_token ?? "", space.id],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  page.on("pageerror", (error) => errors.push(error.message));
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
  const pane = (format) => page.locator(`[data-slot="artifact-pane"][data-office="${format}"]`);
  const opening = (format) => pane(format).locator('[data-slot="office-opening"]');






  const WEB_STATE = (format) => {
    const p = document.querySelector(`[data-slot="artifact-pane"][data-office="${format}"]`);
    if (!p || p.getAttribute("data-tier") !== "web") return false;
    if (p.querySelector('[data-slot="office-opening"]')) return false;
    if (format === "pptx")
      return p.querySelector('[data-slot="slides-editor"][data-ready="true"]')
        ? { painted: true }
        : false;
    const facade = window.__shuziOffice;
    const opened =
      format === "xlsx"
        ? Boolean(facade?.getActiveWorkbook?.()?.getActiveSheet())
        : Boolean(facade?.getActiveDocument?.());
    if (!opened) return false;
    const painted =
      format === "xlsx"
        ? !!p.querySelector('canvas[id^="univer-sheet-main-canvas_"]')
        : [...p.querySelectorAll('canvas[id^="univer-doc-main-canvas"]')].some(
            (c) => c.height > 200,
          );
    return { painted };
  };
  const webReady = async (format) => Boolean(await page.evaluate(WEB_STATE, format));

  const waitWeb = async (format, timeout = 90_000) => {
    const handle = await page.waitForFunction(WEB_STATE, format, { polling: 50, timeout });
    const state = await handle.jsonValue();
    assert.ok(state.painted, `${format}：“正在打开”撤掉时 Web 版的主画布还没画出来（还在骨架）`);
  };
  const craftFrame = (app) =>
    page
      .frames()
      .filter((f) => !f.isDetached() && f.url().includes(`/craft/${app}@`))
      .at(-1);
  const craftInspect = (app) => craftFrame(app).evaluate((a) => window[a].docInspect(), app);
  const craftExec = (app, id, params = {}) =>
    craftFrame(app).evaluate(([a, id, p]) => window[a].execute(id, p), [app, id, params]);
  const latestVersion = async (id) => (await detail(id)).latest_version;
  const switchTo = async (format, tier) => {
    await pane(format).locator(`[data-slot="office-tier-switch"] [data-tier="${tier}"]`).click();
    await until(
      `切到 ${tier}`,
      async () => (await pane(format).getAttribute("data-tier")) === tier,
    );
  };


  const typeInCell = async (row, col, text) => {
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


    const cellAt = (r, c) =>
      page.evaluate(
        ([r, c]) =>
          window.__shuziOffice.getActiveWorkbook().getActiveSheet().getRange(r, c).getRawValue(),
        [r, c],
      );
    const a1 = await cellAt(0, 0);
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
      await sleep(400);
      if (String(await cellAt(row, col)) === text) {
        assert.equal(await cellAt(0, 0), a1, "打字没写到别的格子（A1）里");
        return;
      }
    }
    throw new Error(`没能在表格里打进「${text}」`);
  };

  const typeInDoc = async (format, text) => {
    const canvas = await pane(format).locator("canvas").first().boundingBox();
    await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + 160);
    await sleep(300);
    await page.keyboard.press("Home");
    await page.keyboard.type(text);
    await sleep(300);
  };

  const typeInDeck = async (text) => {
    await page.locator('[data-element="s1-sp67"]').dblclick();
    await page.locator('[data-slot="slide-text-editor"]').waitFor();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(text);
    await page.locator('[data-slot="slides-viewport"]').click({ position: { x: 5, y: 5 } });
  };
  const webHas = (format, text) =>
    format === "pptx"
      ? page.evaluate(
          (t) => JSON.stringify(window.__shuziSlides?.deck?.() ?? null).includes(t),
          text,
        )
      : format === "xlsx"
        ? page.evaluate(
            (t) =>
              String(
                window.__shuziOffice
                  .getActiveWorkbook()
                  .getActiveSheet()
                  .getRange(19, 0)
                  .getRawValue(),
              ) === t,
            text,
          )
        : page.evaluate(
            (t) => window.__shuziOffice.getActiveDocument().save().body.dataStream.includes(t),
            text,
          );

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


    const t0 = Date.now();
    await page.goto(`${base}/?session=${sid}&open=office:${file.id}&tab=office:${file.id}`, {
      waitUntil: "load",
    });
    await waitWeb(c.format).catch(async (error) => {
      await shot(`${c.format}-1-not-open`);
      throw new Error(
        `${error.message}（data-tier=${await pane(c.format)
          .getAttribute("data-tier")
          .catch(() => "?")}）`,
      );
    });
    const webOpenMs = Date.now() - t0;
    assert.equal(
      await pane(c.format).locator('iframe[data-slot="craft-editor"]').count(),
      0,
      "Web 版不挂 Craft 的 iframe",
    );
    const switchItems = await pane(c.format)
      .locator('[data-slot="office-tier-switch"] [data-tier]')
      .evaluateAll((nodes) => nodes.map((n) => `${n.getAttribute("data-tier")}=${n.textContent}`));
    assert.ok(
      switchItems.includes("web=Web 版") && switchItems.includes("standard=标准版"),
      `档位开关：${switchItems.join(" ")}`,
    );
    log(c.format, `Web 版打开 ${webOpenMs} ms；开关 ${switchItems.join(" / ")}`);
    await sleep(1500);
    await shot(`${c.format}-1-web-open`);
    assert.equal(await pane(c.format).getAttribute("data-status"), "saved", "刚打开不该算有修改");
    assert.equal(puts.length, 0, "刚打开不该自动保存");
    const gate = pane(c.format).locator('[data-slot="web-loss"][data-gate="true"]');
    if (await gate.count()) {
      log(c.format, "这份文件有 Web 版留不住的内容，点「继续在 Web 版里改」");
      await gate.locator('[data-action="web-loss-continue"]').click();
    }


    const text = `网页冒烟${Date.now() % 10000}`;
    if (c.format === "xlsx") await typeInCell(19, 0, text);
    else if (c.format === "docx") await typeInDoc(c.format, text);
    else await typeInDeck(text);
    await until(
      "自动保存",
      async () => puts.length > 0 && (await pane(c.format).getAttribute("data-status")) === "saved",
      60_000,
    ).catch(async (error) => {
      await shot(`${c.format}-2-not-saved`);
      throw new Error(
        `${error.message}（状态 ${await pane(c.format).getAttribute("data-status")}）`,
      );
    });
    assert.equal(await latestVersion(file.id), 2, "自动保存出第 2 版");
    assert.ok((await xmlText(await fileOf(file.id, 2))).includes(text), `第 2 版里有「${text}」`);
    log(c.format, `自动保存：第 2 版里有「${text}」`);
    await shot(`${c.format}-2-web-edited`);


    const t1 = Date.now();
    await switchTo(c.format, "standard");
    await pane(c.format).locator(`iframe[data-slot="craft-editor"][data-app="${c.app}"]`).waitFor();
    await until(
      "标准版打开刚存的那一版",
      async () => {
        if (await opening(c.format).count()) return false;
        if (c.app === "gridcraft") {
          const cell = await craftExec(c.app, "cell.get", { cell: "A20" });
          return JSON.stringify(cell).includes(text);
        }
        return JSON.stringify(await craftInspect(c.app)).includes(text);
      },
      180_000,
    ).catch(async (error) => {
      await shot(`${c.format}-3-standard-not-open`);
      throw error;
    });
    const standardMs = Date.now() - t1;
    assert.equal(await latestVersion(file.id), 2, "切档位本身不出新版本");
    log(c.format, `切到标准版 ${standardMs} ms，里面有「${text}」`);
    await shot(`${c.format}-3-standard`);


    const t2 = Date.now();
    await switchTo(c.format, "web");
    await waitWeb(c.format);
    await until("Web 版里内容还在", () => webHas(c.format, text), 15_000);
    const backMs = Date.now() - t2;
    log(c.format, `切回 Web 版 ${backMs} ms，内容还在`);
    await shot(`${c.format}-4-web-again`);


    await call(assistant, "POST", `/files/${file.id}/rollback`, { version: 1 });
    await until(
      "回滚出的新一版在 Web 版里重新打开",
      async () => (await webReady(c.format)) && !(await webHas(c.format, text)),
      60_000,
    ).catch(async (error) => {
      await shot(`${c.format}-5-not-reopened`);
      throw error;
    });
    log(c.format, "别处存了新的一版：Web 版换成了它");
    timings.push({ format: c.format, webOpenMs, standardMs, backMs });
    page.off("request", onRequest);
  }


  if (!only || only.includes("smartart")) {
    const file = await create("docx", "带图示.docx", fixture("smartart.docx"));
    log("smartart", "文件", file.id);
    await page.goto(`${base}/?session=${sid}&open=office:${file.id}&tab=office:${file.id}`, {
      waitUntil: "load",
    });
    await waitWeb("docx");
    const gate = pane("docx").locator('[data-slot="web-loss"][data-gate="true"]');
    await gate.waitFor({ timeout: 15_000 });
    log("smartart", "提示条：", (await gate.innerText()).replace(/\s+/g, " ").slice(0, 120));
    await shot("smartart-1-gate");

    {
      const repacked = await (
        await JSZip.loadAsync(fixture("smartart.docx"))
      ).generateAsync({
        type: "uint8array",
        compression: "DEFLATE",
      });
      const form = new FormData();
      form.append(
        "meta",
        JSON.stringify({ base_version: 1, edit_id: `smoke-${Date.now()}`, saved_as: "original" }),
      );
      form.append("file", new Blob([repacked]), "带图示.docx");
      await call(assistant, "PUT", `/files/${file.id}`, form);
    }
    await until("Web 版换成了第 2 版", async () => (await latestVersion(file.id)) === 2);
    await sleep(1500);
    await waitWeb("docx");
    await gate.waitFor({ timeout: 15_000 });
    await typeInDoc("docx", "改一个字");
    await sleep(5000);
    assert.equal(await latestVersion(file.id), 2, "确认之前不自动保存");
    assert.equal(await pane("docx").getAttribute("data-status"), "dirty", "改了、没存");

    await pane("docx").locator('[data-tool="history"]').click();
    await pane("docx")
      .locator('[data-slot="version-row"][data-version="1"] [data-action="preview"]')
      .click();
    const ask = page.getByRole("alertdialog");
    await ask.waitFor({ timeout: 5_000 }).catch(async () => {
      await sleep(3000);
      await shot("smartart-1b-no-confirm");
      throw new Error(
        `点开旧版本时没有先问一声（现在最新是第 ${await latestVersion(file.id)} 版、` +
          `状态 ${await pane("docx").getAttribute("data-status")}）`,
      );
    });
    await ask.getByRole("button", { name: "取消" }).click();
    await sleep(2000);
    assert.equal(await latestVersion(file.id), 2, "不答应：没有存出新的一版");
    assert.equal(
      await pane("docx").locator('[data-slot="office-readonly"]').count(),
      0,
      "不答应：还停在最新一版，没切到第 1 版",
    );
    assert.equal(await pane("docx").getAttribute("data-status"), "dirty", "我的改动还在、没存");
    log("smartart", "点开旧版本：先问了一声，取消后没存、没切过去");
    await pane("docx").locator('[data-tool="history"]').click();
    await gate.locator('[data-action="web-loss-standard"]').click();
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "放弃修改并打开" }).click();
    await until(
      "换成标准版",
      async () => (await pane("docx").getAttribute("data-tier")) === "standard",
    );
    await pane("docx").locator('iframe[data-slot="craft-editor"][data-app="wordcraft"]').waitFor();
    await until("标准版打开好", async () => !(await opening("docx").count()), 180_000);
    assert.equal(await latestVersion(file.id), 2, "放弃了 Web 版里的修改：没有新版本");
    log("smartart", "改用标准版打开：版本号还是 2");
    await shot("smartart-2-standard");

    await switchTo("docx", "web");
  }

  assert.deepEqual(errors, [], "页面报错");
  for (const t of timings)
    log(
      `耗时 ${t.format}：Web 版打开 ${t.webOpenMs} ms，切标准版 ${t.standardMs} ms，切回 Web 版 ${t.backMs} ms`,
    );
  log("Web 版冒烟通过");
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
