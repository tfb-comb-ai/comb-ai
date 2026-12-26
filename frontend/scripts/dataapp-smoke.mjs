


import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";
const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1300, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context);
const page = await context.newPage();
const external = [];
page.on("request", (r) => {
  const u = new URL(r.url());
  if (!["127.0.0.1", "localhost"].includes(u.hostname) && !/^(data|blob|about)/.test(u.protocol))
    external.push(r.url());
});
const HTML = `<!doctype html><body><pre id="out">start</pre><script>
const out = document.getElementById("out"); const log = (k, v) => out.textContent += "\\n" + k + "=" + v;
try { log("storage", String(window.parent.localStorage.length)); } catch (e) { log("storage", "blocked"); }
fetch("https://evil.example.com/x").then(() => log("fetch", "ok"), () => log("fetch", "blocked"));
shuzi.query({ model_id: "m", view: "v", query: { measures: ["v.a"], limit: 1 } }).then((r) => log("query", r.data[0]["v.a"]), (e) => log("query", "error:" + e.message));
</script>`;
const file = {
  id: "app1",
  space_id: "s",
  parent_id: null,
  name: "应用",
  kind: "dataapp",
  path: "/应用",
  revision: 1,
  latest_version: 1,
  published_version: null,
  created_by: "u",
  updated_by: "u",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  deleted_at: null,
  expires_at: null,
  trash_root_id: null,
  source_file_id: null,
  document: { kind: "dataapp", binding: null, config: { html: HTML } },
};
let queried = 0;
await page.route("**/api/v1/**", async (route) => {
  const req = route.request();
  const path = new URL(req.url()).pathname.replace("/api/v1", "");
  const json = (b) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
  if (path === "/query" && req.method() === "POST") {
    queried++;
    return json({
      data: [{ "v.a": "123456789012345678.129" }],
      annotation: {},
      release_id: "r",
      snapshot_set_id: "a".repeat(64),
      next_cursor: null,
    });
  }
  if (/^\/spaces\/[^/]+\/files\/app1$/.test(path)) return json(file);
  if (/^\/spaces\/[^/]+\/files\/folders$/.test(path)) return json([]);
  if (/^\/spaces\/[^/]+\/files$/.test(path))
    return json({ items: [file], total: 1, offset: 0, limit: 100 });

  return route.fallback();
});
await page.goto(`${base}/reports`);
await page.waitForLoadState("networkidle");
await page.goto(`${base}/reports?file=app1`);
const frame = page.frameLocator("iframe[title='Data App']");
await frame.locator("#out").waitFor({ timeout: 60000 });
await page.waitForFunction(() => {
  const f = document.querySelector("iframe[title='Data App']");
  return true;
});
for (let i = 0; i < 40; i++) {
  const t = await frame.locator("#out").innerText();
  if (/query=/.test(t) && /fetch=/.test(t)) break;
  await page.waitForTimeout(500);
}
const text = await frame.locator("#out").innerText();
console.log(text);
const sandbox = await page.locator("iframe[title='Data App']").getAttribute("sandbox");
const ok =
  /storage=blocked/.test(text) &&
  /fetch=blocked/.test(text) &&
  /query=123456789012345678\.129/.test(text) &&


  ["allow-scripts", "allow-scripts allow-modals"].includes(sandbox) &&
  queried === 1 &&
  external.length === 0;
console.log(
  ok ? "dataapp sandbox: OK" : `FAIL sandbox=${sandbox} queried=${queried} external=${external}`,
);
await browser.close();
process.exit(ok ? 0 : 1);
