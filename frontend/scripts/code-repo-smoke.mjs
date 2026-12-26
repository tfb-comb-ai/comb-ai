









import assert from "node:assert/strict";
import { chromium } from "playwright";

import { loginRealStack, signInContext } from "./real-stack-auth.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = process.env.API_BASE || "http://127.0.0.1:8000";

const { tokens, call } = await loginRealStack(api);

const space = (await call("GET", "/spaces")).find((s) => s.kind === "personal");
assert.ok(space, "没有个人空间");
const stamp = Date.now();
const title = `浏览器验收-代码仓库-${stamp}`;
const file = `smoke/check_${stamp}.sql`;

const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const errors = [];
let changeId = "";
try {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    locale: "zh-CN",
  });
  await signInContext(context, tokens);
  await context.addInitScript((id) => localStorage.setItem("shuzi.space", id), space.id);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(String(error)));

  page.on("response", (res) => res.status() >= 400 && errors.push(`${res.status()} ${res.url()}`));
  page.on(
    "console",
    (message) =>
      message.type() === "error" &&
      !message.text().startsWith("Failed to load resource") &&
      errors.push(message.text()),
  );

  await page.goto(`${base}/code`);
  await page.getByRole("button", { name: "新建变更" }).click();
  await page.getByLabel("变更标题").fill(title);
  await page.getByRole("button", { name: "确定" }).click();
  await page.waitForURL(/\/code\?change=/);
  changeId = new URL(page.url()).searchParams.get("change");

  await page.getByRole("button", { name: "新建文件" }).click();
  await page.getByLabel("文件路径").fill(file);
  await page.getByRole("button", { name: "确定" }).click();
  const editor = page.getByRole("textbox", { name: file });
  await editor.waitFor();

  await editor.click();
  await page.keyboard.type("select 1 as smoke");
  await page.keyboard.press("ControlOrMeta+s");
  await page.getByRole("button", { name: "保存", exact: true }).waitFor();
  await page.waitForFunction(
    () => !document.querySelector('[role="tab"][aria-selected="true"] [aria-label="未保存"]'),
  );
  assert.ok(
    await page.locator(".cm-content .tok-keyword, .cm-content .ͼb").count(),
    "SQL 没有语法高亮",
  );

  await page.getByRole("button", { name: "提交", exact: true }).click();
  await page.getByLabel("提交说明").fill("浏览器验收提交");
  await page.getByRole("button", { name: "确定" }).click();
  await page.getByText("已提交", { exact: true }).first().waitFor();

  const panel = page.getByRole("complementary", { name: "变更详情" });
  await panel.getByRole("tab", { name: "改动" }).click();
  await panel.getByRole("button", { name: `A ${file}` }).click();
  const diff = page.getByRole("dialog");
  await diff.getByRole("textbox", { name: `${file} 的改动` }).waitFor();
  assert.ok(
    await diff.locator(".cm-changedLine, .cm-insertedLine").count(),
    "diff 里没有标出新增的行",
  );
  await page.keyboard.press("Escape");


  await page.getByRole("button", { name: "新建文件" }).click();
  await page.getByLabel("文件路径").fill(`smoke_${stamp}/dataset.yaml`);
  await page.getByRole("button", { name: "确定" }).click();
  const manifest = page.getByRole("textbox", { name: `smoke_${stamp}/dataset.yaml` });
  await manifest.waitFor();
  await manifest.click();

  await page.keyboard.type("name: a: b");
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(
    () => !document.querySelector('[role="tab"][aria-selected="true"] [aria-label="未保存"]'),
  );
  await panel.getByRole("tab", { name: /问题/ }).click();
  await panel.getByText(/YAML 语法错误/).waitFor();

  await panel.getByRole("tab", { name: "历史" }).click();
  await panel.getByRole("button", { name: /浏览器验收提交/ }).waitFor();

  await panel.getByRole("tab", { name: "部署" }).click();
  await panel.getByText("生产环境").waitFor();

  const unexpected = errors.filter(
    (text) => !/favicon|ResizeObserver loop|\/api\/v1\/users\/me\//i.test(text),
  );
  assert.deepEqual(unexpected, [], `控制台有错误：\n${unexpected.join("\n")}`);
  console.log("code repo page: change → file → save → commit → diff ok");
} finally {
  if (changeId)
    await call("POST", `/spaces/${space.id}/code/changes/${changeId}/close`).catch(() => {});
  await browser.close();
}
