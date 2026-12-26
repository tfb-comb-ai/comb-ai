







import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = process.env.API_BASE || "http://127.0.0.1:8000";
const call = async (method, path, body) => {
  const res = await fetch(`${api}/api/v1${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path} → HTTP ${res.status}\n${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};

const space = (await call("GET", "/spaces")).find((s) => s.kind === "personal");
assert.ok(space, "没有个人空间");
const code = `/spaces/${space.id}/code`;
const tag = Math.random().toString(36).slice(2, 8);
const sales = `smoke_ref_${tag}`;
const renamed = `${sales}_v2`;
const change = (await call("POST", `${code}/changes`, { title: `浏览器验收-引用-${tag}` })).id;
const files = {
  [`${sales}/dataset.yaml`]: "name: 验收销售\n",
  [`${sales}/orders.sql`]: "select 1 as id\n",
  [`fin_${tag}/model.yaml`]: "name: 验收财务\n",
  [`fin_${tag}/cubes/orders.yml`]: `# 绑验收销售\nsql_table: ${sales}.orders\ndimensions: []\n`,
};
for (const [path, content] of Object.entries(files))
  await call("PUT", `${code}/changes/${change}/files`, { path, content, expected_blob: null });

const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    locale: "zh-CN",
  });
  await context.addInitScript((id) => localStorage.setItem("shuzi.space", id), space.id);
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${base}/code?change=${change}`);
  await page.getByRole("tab", { name: "改动", exact: true }).waitFor();

  await page.getByRole("region", { name: "影响范围" }).getByText("数据集 · 验收销售").waitFor();


  await page.getByLabel("搜索文件名和内容").fill(`${sales}.orders`);
  const results = page.getByRole("list", { name: "搜索结果" });
  await results.getByRole("button", { name: `fin_${tag}/cubes/orders.yml`, exact: true }).click();
  await page.getByLabel("搜索文件名和内容").fill("");

  await page.getByRole("tab", { name: "资源", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(`验收销售.*${sales}`) }).click();
  await page.getByText("被这些引用：").waitFor();
  await page.getByText("模型 · 验收财务").waitFor();

  await page.getByRole("button", { name: "预览构建", exact: true }).click();
  await page.getByText(/还没上线：第一次部署时会构建它/).waitFor();
  await page.getByRole("button", { name: "改编码", exact: true }).click();
  await page.getByLabel("新编码").fill(renamed);
  await page.getByRole("dialog").getByRole("button", { name: "改编码", exact: true }).click();
  await page.getByText(new RegExp(`已改为 ${renamed}`)).waitFor();




  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: /^问题/ }).click();
  await page.getByText("没有发现问题").waitFor();
  const compile = page.getByRole("region", { name: "模型编译" });
  await compile.getByRole("button", { name: "编译检查", exact: true }).click();
  await compile.getByText(/还没部署到生产/).waitFor();
  await compile.getByRole("button", { name: `fin_${tag}/model.yaml` }).waitFor();

  const cube = await call(
    "GET",
    `${code}/file?path=${encodeURIComponent(`fin_${tag}/cubes/orders.yml`)}&change=${change}`,
  );
  assert.equal(cube.content, `# 绑验收销售\nsql_table: ${renamed}.orders\ndimensions: []\n`);
  const moved = await call(
    "GET",
    `${code}/file?path=${encodeURIComponent(`${renamed}/orders.sql`)}&change=${change}`,
  );
  assert.equal(moved.content, "select 1 as id\n");
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log(
    "code-references-smoke: PASS（影响范围、被引用、改编码连带改模型绑定、注释保留、编译检查、预览构建入口、仓库搜索）",
  );
} finally {
  await browser.close();
  await call("POST", `${code}/changes/${change}/close`).catch(() => {});
}
