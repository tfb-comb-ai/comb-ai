






import assert from "node:assert/strict";
import http from "node:http";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const PORT = 18999;
const SID = "33333333-3333-3333-3333-333333333333";
const VEGA = JSON.stringify({
  $schema: "https://vega.github.io/schema/vega-lite/v5.json",
  data: { values: [{ a: 1 }] },
  mark: "bar",
});


const received = [];
const server = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", base);
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    received.push(JSON.parse(body));
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "x-vercel-ai-ui-message-stream": "v1",
    });
    const send = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const first = received.length === 1;
    send({ type: "start" });
    send({ type: "start-step" });
    send({ type: "text-start", id: "t1" });
    if (first) {
      send({
        type: "text-delta",
        id: "t1",
        delta: "流程如下：\n\n```mermaid\ngraph TD\n  A[开始] --> ",
      });
      await sleep(2500);
      send({ type: "text-delta", id: "t1", delta: "B[结束]\n```\n\n" });
      send({
        type: "text-delta",
        id: "t1",
        delta:
          '```svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><rect width="10" height="10" fill="#c00"/></svg>\n```\n\n',
      });
      send({
        type: "text-delta",
        id: "t1",
        delta: '```html\n<h1 id="hi">你好</h1><script>document.title="x"</script>\n```\n\n',
      });
      send({ type: "text-delta", id: "t1", delta: "```vega-lite\n" + VEGA + "\n```\n\n" });
      send({ type: "text-delta", id: "t1", delta: "```mermaid\ngraph TD; A--\n```\n\n" });
      send({ type: "text-delta", id: "t1", delta: '```python\nprint("hi")\n```\n' });
    } else {
      send({ type: "text-delta", id: "t1", delta: "收到，我来重画。" });
    }
    send({ type: "text-end", id: "t1" });
    send({ type: "finish-step" });
    send({ type: "finish" });
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);
const context = await browser.newContext({ viewport: { width: 1200, height: 1100 } });
await installVisualFixtures(context);
const now = () => new Date().toISOString();
let sessions = [];
const summary = {
  id: SID,
  title: "块",
  title_source: "auto",
  space_id: null,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
};
await context.route("**/api/v1/assistant/**", async (route) => {
  const path = new URL(route.request().url()).pathname.replace("/api/v1/assistant", "");
  const method = route.request().method();
  if (path === "/chat") return route.continue({ url: `http://127.0.0.1:${PORT}/chat` });
  if (path === "/sessions" && method === "GET") return route.fulfill({ json: sessions });
  if (path === "/sessions" && method === "POST") {
    sessions = [summary];
    return route.fulfill({ status: 201, json: summary });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
const dialogs = [];
page.on("dialog", async (d) => (dialogs.push(d.message()), d.dismiss()));

await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
const composer = page.locator('[data-slot="composer-editor"]').first();
await composer.waitFor({ timeout: 180_000 });
await composer.fill("画个流程图");
await composer.press("Enter");


await page.locator('[data-slot="assistant-code"]').first().waitFor({ timeout: 30_000 });
assert.equal(
  await page.locator('[data-slot="assistant-mermaid"]').count(),
  0,
  "围栏没闭合不该渲染",
);

const mermaid = page.locator('[data-slot="assistant-mermaid"]').first();
await mermaid.waitFor({ timeout: 90_000 });
const mermaidSrc = await mermaid.getAttribute("src");
assert.ok(mermaidSrc.startsWith("data:image/svg+xml"), "Mermaid 以 data: 图像显示");
assert.ok(!/<script|foreignObject/i.test(decodeURIComponent(mermaidSrc)), "Mermaid 输出不含脚本");


const svg = page.locator('[data-slot="assistant-svg"]').first();
await svg.waitFor({ timeout: 30_000 });
const svgText = decodeURIComponent(await svg.getAttribute("src"));
assert.ok(!/script|alert/i.test(svgText), "SVG 里的脚本要被去掉");
assert.ok(svgText.includes("<rect"), "合法图形保留");


const frame = page.locator('[data-slot="assistant-preview"][data-kind="html"] iframe');
await frame.waitFor({ timeout: 30_000 });
const sandbox = await frame.getAttribute("sandbox");
assert.equal(sandbox, "allow-scripts allow-modals", `沙盒属性：${sandbox}`);
assert.ok(!sandbox.includes("allow-same-origin"));
await page
  .frameLocator('[data-slot="assistant-preview"][data-kind="html"] iframe')
  .locator("#hi")
  .waitFor();


assert.equal(await page.locator("canvas, .vega-embed").count(), 0, "未绑定查询的规格不能画出来");
const redraw = page.getByRole("button", { name: /Redraw with query results|用查询结果重画/ });
await redraw.waitFor({ timeout: 10_000 });


const repair = page.getByRole("button", { name: /Ask the assistant to fix it|让助手修复/ });
await repair.first().waitFor({ timeout: 60_000 });


assert.ok(
  (await page.locator('[data-slot="assistant-code"]').filter({ hasText: 'print("hi")' }).count()) >=
    1,
);


await redraw.click();
await page.getByText("收到，我来重画。").waitFor({ timeout: 30_000 });
assert.equal(received.length, 2, "应当又发了一条消息");
const text = received[1].messages[0].parts.map((p) => p.text).join("");
assert.ok(
  text.includes("make_chart") && text.includes('"mark":"bar"'),
  `重画消息：${text.slice(0, 120)}`,
);


await repair.first().click();
await page.waitForTimeout(1500);
const fix = received[2]?.messages?.[0]?.parts?.map((p) => p.text).join("") ?? "";
assert.ok(fix.includes("mermaid") && fix.includes("渲染失败"), `修复消息：${fix.slice(0, 120)}`);

if (process.env.SHOT_OUT) await page.screenshot({ path: process.env.SHOT_OUT, fullPage: true });
assert.deepEqual(dialogs, []);
await browser.close();
server.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-blocks-smoke 通过");
