







import { chromium } from "playwright-core";
import fs from "node:fs";

const [listFile, base = "http://127.0.0.1:8080"] = process.argv.slice(2);
const boards = fs
  .readFileSync(listFile, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => line.split("\t"));
if (!boards.length) throw new Error("看板清单是空的");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 2400 } });
const bad = [];
page.on("response", (r) => {
  if (r.status() >= 500) bad.push(`${r.status()} ${r.request().method()} ${r.url()}`);
});

await page.goto(`${base}/`, { waitUntil: "networkidle", timeout: 120000 });
if (new URL(page.url()).pathname.startsWith("/login")) throw new Error(`首页跳到了登录页：${page.url()}`);
await page.waitForSelector('[data-sidebar="sidebar"]', { timeout: 60000 });
console.log(`ok: 首页 ${await page.title()}`);



function drawnTiles() {
  const chrome = 'button, a, [role="button"], [role="menu"], [class*="Loader"], [class*="loader"], [class*="Skeleton"]';
  return [...document.querySelectorAll(".react-grid-item")].map((el) => {

    const paths = [...el.querySelectorAll("svg path")].filter(
      (p) => !p.closest(chrome) && !/icon/i.test(p.closest("svg").getAttribute("class") || ""),
    ).length;
    const bigNumber = [...el.querySelectorAll('[data-testid="big-number-value"]')].some((n) => /\d/.test(n.innerText));
    return {
      text: el.innerText.slice(0, 200).replace(/\s+/g, " "),
      drawn: el.querySelectorAll("canvas").length + paths + el.querySelectorAll("table td").length + (bigNumber ? 1 : 0),
    };
  });
}

const failed = [];
for (const [id, space, name] of boards) {


  await page.evaluate((s) => {
    sessionStorage.setItem("shuzi.space", s);
    localStorage.setItem("shuzi.space", s);
  }, space);
  await page.goto(`${base}/reports/library?file=${encodeURIComponent(id)}`, {
    waitUntil: "networkidle",
    timeout: 120000,
  });
  await page.waitForSelector(".react-grid-item", { timeout: 60000 }).catch(() => {});

  let tiles = [];
  let empty = [];
  for (let waited = 0; waited <= 60000; waited += 2000) {
    await page.waitForTimeout(2000);
    tiles = await page.evaluate(drawnTiles);
    empty = tiles.filter((t) => !t.drawn || /没有数据|No data|错误|Error|失败|查询引擎|HTTP [45]\d\d/.test(t.text));
    if (tiles.length && !empty.length) break;
  }
  const ok = tiles.length > 0 && empty.length === 0;
  console.log(`${ok ? "ok" : "FAIL"}: ${name}：${tiles.length} 个图块，${empty.length} 个没画出来`);
  for (const t of empty) console.log(`    ${t.text.slice(0, 120)}`);
  if (!ok) failed.push(name);
}
await browser.close();
if (bad.length) bad.slice(0, 20).forEach((b) => console.log(`5xx: ${b}`));
if (failed.length || bad.length) {
  console.error(`失败：${failed.length} 个看板没画出来，${bad.length} 个 5xx`);
  process.exit(1);
}
console.log(`全部通过：${boards.length} 个看板都画出来了`);
