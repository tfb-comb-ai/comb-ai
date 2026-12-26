






import assert from "node:assert/strict";
import { chromium } from "playwright";
import { reportIdOf } from "./code-fixtures.mjs";
import { loginRealStack, signInContext } from "./real-stack-auth.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = process.env.API_BASE || "http://127.0.0.1:8000";

const { tokens, call } = await loginRealStack(api);

const space = (await call("GET", "/spaces")).find((s) => s.kind === "personal");
assert.ok(space, "没有个人空间");
const code = `/spaces/${space.id}/code`;
const tag = Math.random().toString(36).slice(2, 8);
const app = `smoke_app_${tag}`;
const hadDraft = !!(await call("GET", `${code}/draft`));
const change = (await call("POST", `${code}/draft`)).id;
const html = "<!doctype html><body><h1 id=t>改之前</h1></body>\n";

const multi = `smoke_multi_${tag}`;
const written = [];
for (const [path, content] of Object.entries({
  [`${app}/dataapp.yaml`]: "name: 验收应用\n",
  [`${app}/index.html`]: html,
  [`${multi}/dataapp.yaml`]: "name: 验收多文件应用\n",
  [`${multi}/index.html`]:
    '<!doctype html><body><p id=o></p><script src="app.js"></script></body>\n',
  [`${multi}/app.js`]: "document.getElementById('o').textContent = '来自 app.js';\n",
})) {
  await call("PUT", `${code}/changes/${change}/files`, { path, content, expected_blob: null });
  written.push(path);
}

const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1500, height: 900 },
    locale: "zh-CN",
  });
  await signInContext(context, tokens);
  await context.addInitScript((id) => {
    try {
      localStorage.setItem("shuzi.space", id);
    } catch {

    }
  }, space.id);
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${base}/reports?file=${reportIdOf(space.id, "dataapp", app)}`);
  await page.frameLocator("iframe").getByText("改之前").waitFor();

  await page.getByRole("button", { name: "编辑 HTML", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "数据应用的 HTML" });
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("<p>改之后</p>");

  await page.frameLocator("iframe").getByText("改之后").waitFor();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByText(/已保存到草稿/).waitFor();

  const saved = await call(
    "GET",
    `${code}/file?path=${encodeURIComponent(`${app}/index.html`)}&change=${change}`,
  );
  assert.ok(saved.content.includes("<p>改之后</p>"), saved.content);
  assert.ok(saved.content.includes("改之前"), saved.content);
  await page.goto(`${base}/reports?file=${reportIdOf(space.id, "dataapp", multi)}`);
  await page.frameLocator("iframe").getByText("来自 app.js").waitFor();
  assert.ok(await page.getByRole("button", { name: "编辑 HTML", exact: true }).isDisabled());
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log("dataapp-edit-smoke: PASS（编辑 HTML、即时预览、保存进变更；多文件应用内联渲染）");
} finally {
  await browser.close();

  if (hadDraft)
    for (const path of written)
      await call(
        "DELETE",
        `${code}/changes/${change}/files?path=${encodeURIComponent(path)}`,
      ).catch(() => {});
  else await call("DELETE", `${code}/draft`).catch(() => {});
}
