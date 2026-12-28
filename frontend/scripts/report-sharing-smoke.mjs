import assert from "node:assert/strict";
import { chromium } from "playwright";
import { reportFixture } from "./report-fixture.mjs";
const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const browser = await chromium.launch();
const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1500, height: 1000 } });
page.setDefaultTimeout(30000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let source, team, personal, sourceId, teamChange;
const ownCreated = [];
async function api(path, method = "GET", data) {
  const response = await page.request.fetch(base + "/api/v1" + path, { method, data });
  assert.ok(response.ok(), await response.text());
  return response.status() === 204 ? null : response.json();
}
async function useSpace(id, query = "") {
  await page.evaluate(
    (id) => [localStorage, sessionStorage].forEach((s) => s.setItem("shuzi.space", id)),
    id,
  );
  await page.goto(base + "/reports" + query);
  await page.getByRole("heading", { name: "报表&图表开发", exact: true }).waitFor();
}
try {
  await page.goto(base + "/reports");
  personal = (await api("/spaces")).find((s) => s.kind === "personal");
  team = await api("/spaces", "POST", { name: "共享验收-" + Date.now(), kind: "team" });


  source = await reportFixture(page, "graphic");
  sourceId = new URL(source.url).searchParams.get("file");
  let file = await api(`/spaces/${personal.id}/files/${sourceId}`);
  assert.ok(file.published_version);
  await useSpace(personal.id);
  await page.getByRole("button", { name: "新建文件夹", exact: true }).click();
  await page.getByLabel("名称", { exact: true }).fill(file.name);
  await page.getByRole("button", { name: "确定", exact: true }).click();
  await page.getByRole("button", { name: "保留两份", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  const folder = (
    await api(`/spaces/${personal.id}/files?search=${encodeURIComponent(file.name)}`)
  ).items.find((f) => f.kind === "folder");
  assert.equal(folder.name, file.name + " (2)");
  ownCreated.push(folder.id);

  await page
    .locator("tbody")
    .getByRole("button", { name: "操作 " + file.name, exact: true })
    .click();
  await page.getByRole("menuitem", { name: "跨空间共享", exact: true }).click();
  await page.getByRole("combobox", { name: "共享给", exact: true }).click();
  await page.getByRole("option", { name: team.name, exact: true }).click();
  await page.getByRole("checkbox", { name: "允许接收方另存独立副本" }).check();
  await page.getByRole("button", { name: "确认共享", exact: true }).click();
  await page.getByRole("button", { name: "撤销共享", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await useSpace(team.id, "?inbox=1");
  await page.getByRole("button", { name: "添加到我的目录", exact: true }).click();
  await page.getByLabel("名称", { exact: true }).fill("财务月报引用");
  await page.getByRole("button", { name: "确定", exact: true }).click();
  await page.waitForURL("**/reports?file=*");


  const sourceButton = page.getByRole("button", { name: /demo_trade/ });
  await sourceButton.waitFor();
  assert.equal(await sourceButton.isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "保存", exact: true }).count(), 0);
  await useSpace(team.id, "?inbox=1");

  await page.getByRole("button", { name: "另存为副本", exact: true }).click();
  await page.getByLabel("名称", { exact: true }).fill("独立月报");
  await page.getByRole("button", { name: "确定", exact: true }).click();
  await page
    .getByText(/^已保存到草稿/)
    .first()
    .waitFor();
  await page.getByRole("button", { name: "保存", exact: true }).waitFor();
  teamChange = await page.evaluate(
    (suffix) =>
      Object.entries(localStorage).find(
        ([key]) => key.startsWith("code.current-change.") && key.endsWith(suffix),
      )?.[1],
    "." + team.id,
  );
  const teamCode = `/spaces/${team.id}/code/changes/${teamChange}/resources`;
  await useSpace(personal.id);

  await page
    .locator("tbody")
    .getByRole("button", { name: "操作 " + file.name, exact: true })
    .click();
  await page.getByRole("menuitem", { name: "跨空间共享", exact: true }).click();
  await page.getByRole("button", { name: "撤销共享", exact: true }).click();
  await page.getByText("尚未共享", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await useSpace(team.id, "?inbox=1");
  await page
    .getByText("暂无匹配的共享报表。此处显示共享给当前空间的已发布报表。", { exact: true })
    .waitFor();
  const refs = await api(`/spaces/${team.id}/files`);
  const ref = refs.items.find((f) => f.source_file_id);
  await page.goto(base + "/reports?file=" + ref.id);
  await page.getByText("共享已撤销或源文件不可访问", { exact: true }).waitFor();

  const copy = (await api(teamCode)).find((r) => r.kind === "graphic" && r.name === "独立月报");
  const copied = await api(`${teamCode}/graphic/${encodeURIComponent(copy.code)}`);
  assert.deepEqual(copied.definition.binding, file.document.binding);
  assert.deepEqual(errors, []);
  console.log(
    "UI: keep both, share, shared inbox, alias read-only, independent copy and revoke passed.",
  );
} finally {
  if (team) {
    if (teamChange) await api(`/spaces/${team.id}/code/changes/${teamChange}/close`, "POST");
    for (const item of (await api(`/spaces/${team.id}/files`)).items)
      await api(`/spaces/${team.id}/files/${item.id}`, "DELETE", {
        expected_revision: item.revision,
      });
    await api(`/spaces/${team.id}`, "PATCH", { expected_revision: team.revision, archived: true });
  }
  if (personal) {
    for (const id of ownCreated) {
      const f = await api(`/spaces/${personal.id}/files/${id}`);
      await api(`/spaces/${personal.id}/files/${id}`, "DELETE", { expected_revision: f.revision });
    }
    await page.evaluate(
      (id) => [localStorage, sessionStorage].forEach((s) => s.setItem("shuzi.space", id)),
      personal.id,
    );
  }
  if (source) await source.cleanup();
  await browser.close();
}
