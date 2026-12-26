








import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const apiBase = process.env.API_BASE || "http://127.0.0.1:8000";
const tag = Math.random().toString(36).slice(2, 8);
const APP = `smoke_app_${tag}`;
const FOLDER = "验收文件夹";
const CONFIRM = new URLSearchParams({ recycle: "false", confirmation: "确认删除" });
const call = async (method, path, body) => {
  const res = await fetch(`${apiBase}/api/v1${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path} → HTTP ${res.status}\n${text.slice(0, 600)}`);
  return text ? JSON.parse(text) : null;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitDeployment(code, count) {
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const history = await call("GET", `${code}/environments/production/deployments`);
    if (history.length >= count && !["queued", "running"].includes(history[0].status)) {
      assert.equal(history[0].status, "succeeded", history[0].error);
      return;
    }
    await sleep(2000);
  }
  assert.fail("部署超时");
}

async function merge(code, change) {
  await call("POST", `${code}/changes/${change}/commit`, {});
  await call("POST", `${code}/changes/${change}/submit`);
  await call("POST", `${code}/changes/${change}/merge`);
}

const space = await call("POST", "/spaces", { kind: "team", name: `浏览器验收-报表目录-${tag}` });
const sid = space.id;
const code = `/spaces/${sid}/code`;
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const errors = [];
try {
  await call("PUT", `${code}/settings`, {
    required_approvals: 0,
    require_code_owner_review: false,
    allow_self_approval: true,
  });
  const env = (await call("GET", `${code}/environments`))[0];
  await call("PUT", `${code}/environments/production`, {
    auto_deploy: true,
    expected_revision: env.revision,
  });
  const change = (await call("POST", `${code}/changes`, { title: "验收：文件夹里的数据应用" })).id;
  for (const [path, content] of Object.entries({
    [`${FOLDER}/${APP}/dataapp.yaml`]: "name: 验收应用\n",
    [`${FOLDER}/${APP}/index.html`]: "<!doctype html><body>验收</body>\n",
  }))
    await call("PUT", `${code}/changes/${change}/files`, { path, content, expected_blob: null });
  await merge(code, change);
  await waitDeployment(code, 1);
  const folder = (await call("GET", `/spaces/${sid}/files/folders`)).find((f) => f.name === FOLDER);
  assert.ok(folder, "部署后目录里应该自动建出「验收文件夹」");

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
  });
  await context.addInitScript((id) => {
    try {
      localStorage.setItem("shuzi.space", id);
    } catch {

    }
  }, sid);
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${base}/reports?folder=${folder.id}`);
  await page.getByRole("button", { name: "操作 验收应用", exact: true }).click();
  await page.getByRole("menuitem", { name: /^移动/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/移动会存进草稿/).waitFor();
  assert.equal(await dialog.getByLabel("名称").count(), 0, "代码报表的移动不改名");
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "/ 根目录", exact: true }).click();
  await dialog.getByRole("button", { name: "确定", exact: true }).click();
  await page.getByText(/里移动，部署后报表会进新文件夹/).waitFor();

  const opened = (await call("GET", `${code}/changes`)).filter((c) => c.status === "open");
  assert.equal(opened.length, 1, "移动写进一个新变更");
  const moved = await call(
    "GET",
    `${code}/file?path=${encodeURIComponent(`${APP}/dataapp.yaml`)}&change=${opened[0].id}`,
  );
  assert.equal(moved.content, "name: 验收应用\n");
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log("report-folders-smoke: PASS（部署按仓库目录建文件夹、目录页移动写进变更）");
} finally {
  await browser.close();
  try {
    for (const c of await call("GET", `${code}/changes`))
      if (c.status === "open" || c.status === "review")
        await call("POST", `${code}/changes/${c.id}/close`);
    const cleanup = (await call("POST", `${code}/changes`, { title: "验收：清理" })).id;
    const doc = await call("GET", `${code}/changes/${cleanup}/resources/dataapp/${APP}`);
    await call("DELETE", `${code}/changes/${cleanup}/resources/dataapp/${APP}`, {
      base: doc.files,
    });
    await merge(code, cleanup);
    await waitDeployment(code, 2);

    const library = `/spaces/${sid}/files`;
    for (const item of (await call("GET", `${library}?trash=true&limit=200`)).items)
      await call("DELETE", `${library}/${item.id}?${CONFIRM}`, {
        expected_revision: item.revision,
      });
    for (const item of await call("GET", `${library}/folders`))
      await call("DELETE", `${library}/${item.id}?${CONFIRM}`, {
        expected_revision: item.revision,
      });
    for (const item of await call("GET", "/recycle"))
      if (item.space_id === sid) await call("DELETE", `/recycle/${item.id}?${CONFIRM}`);
    const archived = await call("PATCH", `/spaces/${sid}`, {
      expected_revision: space.revision,
      archived: true,
    });
    await call("DELETE", `/spaces/${sid}`, {
      expected_revision: archived.revision,
      confirmation_name: archived.name,
    });
  } catch (error) {
    console.error(`清理空间 ${sid}（${space.name}）没做完，请手工删除：${error.message}`);
  }
}
