
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1500, height: 1000 },
});
const page = await context.newPage();
page.setDefaultTimeout(30000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const name = "目录验收-" + Date.now();
let folderId, spaceId;
async function api(path, options = {}) {
  const r = await context.request.fetch(base + "/api/v1" + path, options);
  assert.ok(r.ok(), await r.text());
  return r.status() === 204 ? null : r.json();
}
try {
  await page.goto(base + "/graphic-walker");
  spaceId = (await api("/spaces")).find((s) => s.kind === "personal").id;
  await page.getByRole("button", { name: "新建文件夹", exact: true }).click();
  await page.getByLabel("名称", { exact: true }).fill(name);
  await page.getByRole("button", { name: "确定", exact: true }).click();
  await page.locator("tbody").getByRole("button", { name, exact: true }).click();
  await page.waitForURL("**/*?folder=*");
  folderId = new URL(page.url()).searchParams.get("folder");
  assert.ok(folderId);
  for (const [route, tool] of [
    ["graphic-walker", "graphic"],
    ["perspective", "perspective"],
  ]) {
    await page.goto(base + "/" + route + "?folder=" + folderId);
    await page.getByRole("button", { name: "新建报表", exact: true }).click();
    await page
      .getByRole("radio", { name: tool === "graphic" ? "可视化图表" : "交互式表格", exact: true })
      .click();
    await page.getByLabel("名称", { exact: true }).fill("分析-" + tool);
    await page.getByRole("button", { name: "确定", exact: true }).click();


    await page
      .getByRole("button", { name: /选择数据源/ })
      .last()
      .click();
    await page.getByRole("dialog").getByRole("combobox").click();
    await page.getByRole("option", { name: "APM 估值取数", exact: true }).click();
    await page.getByRole("button", { name: "使用这个数据源", exact: true }).click();
    await page.getByRole("button", { name: "保存版本", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "已保存版本 v1" }).waitFor();
    const fid = new URL(page.url()).searchParams.get("file");
    assert.ok(fid);
    const endpoint = `/spaces/${spaceId}/files/${fid}`;
    const first = await api(endpoint);
    assert.equal(first.latest_version, 1);
    if (tool === "graphic") {
      const from = await page
        .locator('[data-rbd-draggable-id="dimension_bu"]')
        .first()
        .boundingBox();
      const to = await page.locator('[data-rbd-droppable-id="color"]').first().boundingBox();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 5 });
      await page.waitForTimeout(150);
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 30 });
      await page.waitForTimeout(250);
      await page.mouse.up();
    } else
      await page
        .locator("perspective-viewer")
        .evaluate(async (v) => v.restore({ group_by: ["bu"] }));
    let draft;
    for (let i = 0; i < 30; i++) {
      draft = await api(endpoint);
      if (JSON.stringify(draft.document.config) !== JSON.stringify(first.document.config)) break;
      await page.waitForTimeout(300);
    }
    assert.notDeepEqual(
      draft.document.config,
      first.document.config,
      "Native changes must autosave",
    );
    assert.equal(draft.latest_version, 1);
    await page.getByRole("button", { name: "发布", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "已发布 v2" }).waitFor();
    const published = await api(endpoint + "?published=true");
    assert.equal(published.published_version, 2);
    const fresh = await browser.newContext({
      locale: "zh-CN",
      viewport: { width: 1500, height: 1000 },
    });
    const reopened = await fresh.newPage();
    await reopened.goto(base + "/" + route + "?file=" + fid);
    await reopened.getByRole("button", { name: "保存版本", exact: true }).waitFor();
    if (tool === "graphic")
      await reopened
        .locator('[data-rbd-droppable-id="color"]')
        .getByText("业务单元", { exact: true })
        .waitFor();
    else {
      await reopened.locator("perspective-viewer").waitFor();
      for (let i = 0; i < 30; i++) {
        const config = await reopened.locator("perspective-viewer").evaluate(async (v) => v.save());
        if (config.group_by?.includes("bu")) break;
        if (i === 29) throw Error("Perspective configuration was not restored");
        await reopened.waitForTimeout(300);
      }
    }
    await fresh.close();
    await page.getByRole("button", { name: "版本历史", exact: true }).click();
    await page.getByRole("button", { name: "恢复此版本", exact: true }).last().click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const restored = await api(endpoint);
    assert.equal(restored.latest_version, 4);
    assert.deepEqual(
      (await api(endpoint + "?published=true")).document.config,
      published.document.config,
    );
    await page.getByRole("button", { name: "返回文件夹", exact: true }).click();

    await page
      .locator("tbody")
      .getByRole("button", { name: "操作 分析-" + tool, exact: true })
      .click();
    await page.getByRole("menuitem", { name: "重命名", exact: true }).click();
    await page.getByLabel("名称", { exact: true }).fill("重命名-" + tool);
    await page.getByRole("button", { name: "确定", exact: true }).click();
    await page
      .locator("tbody")
      .getByText("重命名-" + tool, { exact: true })
      .waitFor();
    await page
      .locator("tbody")
      .getByRole("button", { name: "操作 重命名-" + tool, exact: true })
      .click();
    await page.getByRole("menuitem", { name: "删除", exact: true }).click();

    await page.getByRole("dialog").getByRole("button", { name: "确认删除", exact: true }).click();
    await page.getByRole("button", { name: "删除并放入回收站", exact: true }).click();
    await page.getByRole("button", { name: "回收站", exact: true }).click();

    await page
      .getByRole("row", { name: new RegExp("重命名-" + tool) })
      .last()
      .getByRole("button", { name: "恢复", exact: true })
      .click();
    await page.getByRole("button", { name: "确定", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal((await api(endpoint)).parent_id, folderId);
    assert.deepEqual(errors, []);
    console.log(
      tool +
        ": create/native autosave/checkpoint/publish/new browser restore/history/rename/trash/restore PASS",
    );
  }
  await page.goto(base + "/graphic-walker?folder=" + folderId);
  await page.locator("tbody").getByText("重命名-graphic", { exact: true }).waitFor();
  await page.locator("tbody").getByText("重命名-perspective", { exact: true }).waitFor();
  assert.equal(await page.locator("tbody tr").count(), 2);
  for (const viewport of [
    { width: 1024, height: 600 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1));
  }
} finally {
  if (folderId && spaceId) {
    const endpoint = `/spaces/${spaceId}/files/${folderId}`;
    const folder = await api(endpoint);
    await api(endpoint, { method: "DELETE", data: { expected_revision: folder.revision } });
  }
  await browser.close();
}
