






import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const shots = process.env.SHOT_DIR || join(process.cwd(), "office-shots");
mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const user = process.env.SHUZI_USER || "demo_sales_owner";
const credentials = JSON.parse(
  readFileSync(
    process.env.SHUZI_CREDENTIALS || join(homedir(), ".local/state/shuzi-demo/credentials.json"),
    "utf8",
  ),
);
const account = credentials.accounts.find((a) => a.code === user);
const login = await fetch(`${api}/auth/password`, {
  method: "POST",
  body: new URLSearchParams({ username: account.code, password: account.password }),
});
assert.ok(login.ok, `登录失败：HTTP ${login.status}`);
const tokens = await login.json();
const auth = { authorization: `Bearer ${tokens.access_token}` };
const get = async (path) => {
  const res = await fetch(`${api}${path}`, { headers: auth });
  if (!res.ok) throw new Error(`GET ${path} → HTTP ${res.status}`);
  const type = res.headers.get("content-type") || "";
  return type.includes("json") ? res.json() : new Uint8Array(await res.arrayBuffer());
};

const space = (await get("/spaces")).find((s) => s.kind === "team");
const files = await get(`/spaces/${space.id}/files?recursive=true&limit=200`);
const dashboard = files.items.find((i) => i.kind === "dashboard" && i.published_version);
assert.ok(dashboard, "团队空间里没有已发布的看板");
const document = (await get(`/spaces/${space.id}/files/${dashboard.id}?published=true`)).document;
const tiles = document.config.tiles.length;
log("看板", dashboard.name, `${tiles} 个图块`);

let browser;
try {
  browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-gpu"],
    ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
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
  page.setDefaultTimeout(180_000);
  const before = new Set((await get("/downloads?limit=50")).items.map((d) => d.id));
  await page.goto(`${base}/reports?file=${dashboard.id}&published=1`, { waitUntil: "load" });
  await page.getByText(dashboard.name, { exact: true }).first().waitFor();
  await sleep(3000);

  await page.getByTestId("dashboard-header-menu").click();
  await page.getByRole("menuitem", { name: /导出看板/ }).click();
  await page
    .getByRole("radio", { name: "PPT" })
    .click({ force: true })
    .catch(async () => {
      await page.getByText("PPT", { exact: true }).click();
    });
  await page.screenshot({ path: join(shots, "dashboard-pptx-1-modal.png") });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /导出看板/ })
    .click();
  let item = null;
  for (let i = 0; i < 240 && !item; i++) {
    await sleep(1000);
    item = (await get("/downloads?limit=50")).items.find(
      (d) => !before.has(d.id) && d.status === "done" && /\.pptx$/.test(d.title),
    );
  }
  assert.ok(item, "下载中心里没有 pptx");
  const bytes = await get(`/downloads/${item.id}/file`);
  const zip = await JSZip.loadAsync(bytes);
  const slides = Object.keys(zip.files).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p));
  const media = Object.keys(zip.files).filter((p) => /^ppt\/media\/.+/.test(p));
  if (process.env.SHOT_DIR)
    for (const p of media)
      writeFileSync(
        join(shots, `dashboard-pptx-${p.split("/").pop()}`),
        await zip.file(p).async("uint8array"),
      );
  log(`pptx：${slides.length} 页、${media.length} 张图`, item.title);
  assert.ok(slides.length >= 2, "至少一页封面 + 一页图块");
  log("媒体", media.join(", "));
  for (const path of slides.filter((p) => p !== "ppt/slides/slide1.xml")) {
    const xml = await zip.file(path).async("string");
    assert.match(xml, /<p:pic>/, `${path} 没有图块截图`);
  }
  const titles = [];
  for (const path of slides.sort().filter((p) => p !== "ppt/slides/slide1.xml"))
    titles.push(/<a:t>([^<]*)<\/a:t>/.exec(await zip.file(path).async("string"))?.[1] ?? "");
  log("各页标题", titles);
  assert.ok(titles.every(Boolean), "每页都有标题");
  const first = await zip.file("ppt/slides/slide1.xml").async("string");
  assert.ok(first.includes(dashboard.name), "封面是看板名");
  await page.screenshot({ path: join(shots, "dashboard-pptx-2-done.png") });
  log("通过");
} finally {
  await browser?.close();
}
