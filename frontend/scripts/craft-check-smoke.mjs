
















import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import JSZip from "jszip";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "..");

const fixtures = resolve(root, "../assistant/tests/fixtures/office");
const argAfter = (flag) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const gen = JSON.parse(
  readFileSync(join(root, "lib/craft-versions.gen.ts"), "utf8").match(
    /export const CRAFT = (\{[\s\S]*\}) as const;/,
  )[1],
);
const targets = argAfter("--targets")
  ? Object.fromEntries(
      argAfter("--targets")
        .split(",")
        .map((s) => s.trim().split("@")),
    )
  : Object.fromEntries(Object.entries(gen.apps).map(([app, s]) => [app, s.version]));
const cspConf = readFileSync(argAfter("--csp") || join(root, "craft-csp.conf"), "utf8");
const csp = cspConf.match(/Content-Security-Policy "([^"]+)"/)[1];
const shots = process.env.SHOT_DIR || join(root, "../assistant/.cache/craft-check/shots");
mkdirSync(shots, { recursive: true });
const webCommands = argAfter("--commands-out") || join(shots, "../web-commands");
mkdirSync(webCommands, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, check, timeout = 60_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(300);
  }
  throw new Error(`等不到：${what}`);
};

const CASES = [
  { app: "gridcraft", fixture: "sales.xlsx", name: "销售分析.xlsx" },
  { app: "wordcraft", fixture: "report.docx", name: "经营月报.docx" },
  { app: "deckcraft", fixture: "review.pptx", name: "经营回顾.pptx" },
].filter((c) => targets[c.app]);


const HOST = `<!doctype html><meta charset="utf-8"><title>craft-check</title>
<style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%}</style>
<iframe id="f" allow="clipboard-read; clipboard-write"></iframe>
<script>
const q = new URLSearchParams(location.search), app = q.get("app"), f = document.getElementById("f");
window.host = { ready: false, failed: null, saves: [] };
addEventListener("message", (e) => {
  if (e.source !== f.contentWindow || e.origin !== location.origin) return;
  const m = e.data || {}, kind = String(m.type || "").split(":")[1];
  if (kind === "ready") host.ready = true;
  else if (kind === "failed") host.failed = String(m.error);
  else if (kind === "save") {
    const b = new Uint8Array(m.bytes); let s = "";
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    host.saves.push({ name: m.name, b64: btoa(s) });
    if (m.id != null) f.contentWindow.postMessage({ type: app + ":saved", id: m.id }, location.origin);
  }
});
window.openFile = async (name, url) => {
  const bytes = await (await fetch(url)).arrayBuffer();
  f.contentWindow.postMessage({ type: app + ":open", name, bytes }, location.origin, [bytes]);
};
window.addFont = async (url, name) => {
  const b = new Uint8Array(await (await fetch(url)).arrayBuffer()); let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return f.contentWindow[app].execute("font.add", { data: btoa(s), name });
};
f.src = "/craft/" + app + "@" + q.get("ver") + "/index.html?host=parent&chrome=notitlebar&author=check";
</script>`;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
  ".css": "text/css",
  ".json": "application/json",
  ".otf": "font/otf",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (path === "/host.html") {
    res.writeHead(200, { "content-type": TYPES[".html"] });
    return res.end(HOST);
  }
  let file = null;
  const headers = {};
  if (path.startsWith("/craft/")) {
    file = join(root, "public", normalize(path).replace(/^\/+/, ""));
    Object.assign(headers, {
      "content-security-policy": csp,
      "x-content-type-options": "nosniff",
    });
  } else if (path.startsWith("/fixtures/"))
    file = join(fixtures, normalize(path.slice(10)).replace(/^\/+/, ""));
  if (!file || !existsSync(file) || !(file.startsWith(root) || file.startsWith(fixtures))) {
    res.writeHead(404);
    return res.end();
  }
  headers["content-type"] = TYPES[extname(file)] || "application/octet-stream";
  res.writeHead(200, headers);
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

const xmlText = async (b64) => {
  const zip = await JSZip.loadAsync(Buffer.from(b64, "base64"));
  const parts = await Promise.all(
    Object.values(zip.files)
      .filter((f) => f.name.endsWith(".xml"))
      .map((f) => f.async("string")),
  );
  return parts.join("\n");
};

let browser;
const failures = [];
try {
  browser = await chromium.launch({

    executablePath:
      process.env.SHOT_CHROME ||
      (existsSync("/opt/google/chrome/chrome") ? "/opt/google/chrome/chrome" : undefined),
    args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
  });
  for (const c of CASES) {
    const ver = targets[c.app];
    const tag = `${c.app}@${ver}`;
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "zh-CN",
    });

    await context.addInitScript(() =>
      document.addEventListener("securitypolicyviolation", (e) =>
        console.error(`CSP-VIOLATION ${e.violatedDirective} ${e.blockedURI}`),
      ),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    const external = [];
    const problems = [];
    page.on("request", (r) => {
      const url = r.url();
      if (!/^(data|blob|about):/.test(url) && !url.startsWith(origin)) external.push(url);
    });
    page.on("console", (m) => {
      if (/CSP-VIOLATION|Content Security Policy/.test(m.text())) problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(`页面报错：${e.message}`));
    const shot = (step) => page.screenshot({ path: join(shots, `${tag}-${step}.png`) });
    const frame = () => page.frames().find((f) => f.url().includes(`/craft/${tag}/`));
    const exec = (id, params = {}) =>
      frame().evaluate(([a, id, p]) => window[a].execute(id, p), [c.app, id, params]);
    const inspect = () => frame().evaluate((a) => window[a].docInspect(), c.app);
    try {
      const t0 = Date.now();
      await page.goto(`${origin}/host.html?app=${c.app}&ver=${ver}`);
      await until("ready", () => page.evaluate(() => window.host.ready || window.host.failed));
      const failed = await page.evaluate(() => window.host.failed);
      assert.equal(failed, null, `启动失败：${failed}`);
      const commands = await frame().evaluate(
        async (a) => (await window[a].commands()).map((x) => x.id),
        c.app,
      );
      if (commands.includes("app.language.set")) await exec("app.language.set", { language: "zh" });
      if (c.app !== "gridcraft")
        await page.evaluate(
          ([u, n]) => window.addFont(u, n),
          [`/craft/fonts/${gen.font.file}`, gen.font.file],
        );
      await page.evaluate(([n, u]) => window.openFile(n, u), [c.name, `/fixtures/${c.fixture}`]);
      const stem = c.name.replace(/\.[^.]+$/, "");
      await until("文件打开", async () => {
        const doc = await inspect().catch(() => null);
        return (
          doc &&
          (c.app === "wordcraft"
            ? (doc.blocks ?? []).length > 0
            : JSON.stringify(doc).includes(stem))
        );
      });
      log(tag, `打开好了（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
      await sleep(1500);
      await shot("1-open");


      const protocol = await frame().evaluate(
        async ([a, grid]) => {
          const api = window[a];
          if (!api.request) return { error: "没有 request（控制协议）" };
          const tries = [["ui.key", { key: "Escape" }]];
          if (grid) {
            const ui = await api.uiInspect();
            const [x, y, w, h] = ui.grid ?? [];
            if (!w) return { error: `uiInspect 没有 grid：${JSON.stringify(ui).slice(0, 200)}` };
            tries.push(["ui.click", { x: x + Math.min(200, w / 2), y: y + Math.min(200, h / 2) }]);
          }
          const bogus = await api.request("ui.noSuchMethod", {}).then(
            () => false,
            () => true,
          );
          if (!bogus)
            return { error: "控制协议对不认识的方法也不报错，探不出 ui.key / ui.click 在不在" };
          const ok = [];
          for (const [method, params] of tries)
            await api.request(method, params).then(
              () => ok.push(method),
              (e) => console.warn(`控制协议 ${method}：${e?.message ?? e}`),
            );
          return { ok };
        },
        [c.app, c.app === "gridcraft"],
      );
      assert.ok(!protocol.error, protocol.error);
      log(tag, `控制协议认得：${protocol.ok.join("、") || "（都不认）"}`);

      writeFileSync(
        join(webCommands, `${tag}.json`),
        `${JSON.stringify([...commands, ...protocol.ok].sort(), null, 1)}\n`,
      );
      if (c.app === "wordcraft") {

        const { missing = [] } = await exec("font.missing", {});
        const bad = missing.filter((m) => !(m.shownAs ?? []).some((f) => /CJK/.test(f)));
        assert.deepEqual(bad, [], `这些字体里的中文没有退回到中文字体：${JSON.stringify(bad)}`);
      }


      const box = await page.locator("iframe").boundingBox();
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
        const slide = await exec("slide.inspect", { index: 0 });
        const shape = slide.shapes.find((s) => typeof s.text === "string" && s.text);
        assert.ok(shape, "演示第 1 页没有带文字的元素");
        await exec("text.edit", { id: shape.id, end: true });
        await page.keyboard.insertText(text);
        await page.keyboard.press("Escape");
      }
      await sleep(500);
      await shot("2-typed");
      await exec("file.save", {});
      await until("save 回来", () => page.evaluate(() => window.host.saves.length > 0), 30_000);
      const saved = await page.evaluate(() => window.host.saves.at(-1));
      assert.ok(
        (await xmlText(saved.b64)).includes(text),
        `存回来的 ${saved.name} 里没有「${text}」`,
      );
      log(tag, `保存往返：${saved.name} 里有「${text}」`);
      await sleep(500);
      assert.deepEqual(external, [], "有对外请求");
      assert.deepEqual(problems, [], "CSP 违规 / 页面报错");
      log(tag, "通过");
    } catch (error) {
      await shot("fail").catch(() => null);
      failures.push(`${tag}：${error.message.split("\n")[0]}`);
      log(tag, "失败", error.message);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  server.close();
}
if (failures.length) {
  console.error(`Craft 浏览器冒烟失败：\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
log(`Craft 浏览器冒烟通过（截图在 ${shots}）`);
