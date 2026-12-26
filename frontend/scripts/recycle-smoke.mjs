import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();


const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 950 },
});
await installVisualFixtures(context);
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const stamp = new Date().toISOString();


const spaceId = "visual-space";
let workflow = {
  space_id: spaceId,
  id: "fixture_recycle",
  name: "回收测试工作流",
  updated_at: stamp,
  enabled: true,
  node_count: 2,
};
let trash = [];
const calls = [];
await page.route("**/api/v1/**", async (route) => {
  const req = route.request(),
    url = new URL(req.url()),
    path = url.pathname.replace("/api/v1", "");
  const reply = (body, status = 200) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: status === 204 ? "" : JSON.stringify(body),
    });
  if (path === `/spaces/${spaceId}/resources` && req.method() === "GET") {
    return reply({
      counts: {},
      items: [
        ...(workflow
          ? [
              {
                kind: "workflow",
                id: workflow.id,
                name: workflow.name,
                space_id: spaceId,
                parent_kind: null,
                parent_id: null,
                inherit: true,
                permissions: ["view", "edit", "delete", "manage"],
                platform_required_actions: [],
                shared: false,
                source_space_id: null,
              },
            ]
          : []),
      ],
    });
  }
  if (path === "/flows") return reply(workflow ? [workflow] : []);
  if (path === "/recycle") return reply(trash);
  if (path.endsWith("/files") && url.searchParams.get("trash") === "true")
    return reply({ items: [], total: 0, offset: 0, limit: 200 });
  if (path === "/flows/fixture_recycle" && req.method() === "DELETE") {
    calls.push(Object.fromEntries(url.searchParams));
    if (url.searchParams.get("recycle") === "true")
      trash = [
        {
          id: "fixture_trash",
          kind: "workflow",
          resource_id: workflow.id,
          name: workflow.name,

          space_id: spaceId,
          deleted_at: stamp,
          expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
          error: "",
        },
      ];
    workflow = null;
    return reply(null, 204);
  }
  if (path === "/recycle/fixture_trash/restore") {
    workflow = {
      space_id: spaceId,
      id: "fixture_recycle",
      name: trash[0].name,
      updated_at: stamp,
      enabled: true,
    };
    trash = [];
    return reply(null, 204);
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.abort();
  return route.fallback();
});

const deleteWorkflow = async () => {
  await page
    .getByRole("main", { name: "工作流" })
    .getByRole("button", { name: "操作 工作流 回收测试工作流", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
};
try {
  await page.goto(base + "/workflows");
  await deleteWorkflow();
  let dialog = page.getByRole("dialog");
  assert.equal(await dialog.getByRole("checkbox").getAttribute("data-state"), "checked");
  assert.equal(await dialog.getByRole("button", { name: "删除并放入回收站" }).isEnabled(), false);
  await dialog.getByPlaceholder("请输入：确认删除").fill("错误文本");
  assert.equal(await dialog.getByRole("button", { name: "删除并放入回收站" }).isEnabled(), false);
  await dialog.getByRole("button", { name: "确认删除", exact: true }).click();
  assert.equal(await dialog.getByPlaceholder("请输入：确认删除").inputValue(), "确认删除");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(calls.length, 0);
  await deleteWorkflow();
  await dialog.getByRole("button", { name: "确认删除", exact: true }).click();
  await page.screenshot({
    path: (process.env.SHOT_OUT ?? "/tmp") + "/recycle-confirm-desktop.png",
  });
  await dialog.getByRole("button", { name: "删除并放入回收站" }).click();
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  assert.deepEqual(calls[0], { recycle: "true", confirmation: "确认删除" });
  await page.goto(base + "/recycle");
  await page.getByRole("button", { name: "恢复", exact: true }).click();
  await page.getByText("回收站为空", { exact: true }).waitFor();
  await page.goto(base + "/workflows");
  await deleteWorkflow();
  await dialog.getByRole("checkbox").click();
  await dialog.getByRole("button", { name: "确认删除", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: (process.env.SHOT_OUT ?? "/tmp") + "/recycle-confirm-mobile.png" });
  await dialog.getByRole("button", { name: "彻底删除", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  assert.deepEqual(calls[1], { recycle: "false", confirmation: "确认删除" });
  assert.deepEqual(errors, []);
  console.log(
    "PASS: default recycle, typed/click-to-fill confirmation, cancel sends nothing, restore, permanent deletion and mobile; all writes intercepted",
  );
} finally {
  await browser.close();
}
