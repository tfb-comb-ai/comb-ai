



import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createCodeFixture } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const columns = [{ column: "id", type: "string", nullable: false }];
const table = (id, name, inputs = []) => ({
  id,
  name,
  description: "",
  storage_mode: "materialized",
  grain: ["id"],
  columns,
  source: inputs.length
    ? {
        kind: "sql",
        sql: "SELECT id FROM in_a",
        inputs: inputs.map((t) => ({ alias: `in_${t}`, table_id: t })),
      }
    : { kind: "date_table", start: "2026-01-01", end: "2026-01-03" },
});
const draft = {
  id: "smoke_build",
  name: "构建验收",
  description: "",
  space_id: null,
  tables: [table("a", "估值事实"), table("b", "估值汇总", ["a"])],
};
const v1 = {
  id: "s1",
  collection_id: draft.id,
  number: 1,
  definition_revision: 1,
  trigger: "publish",
  status: "ready",
  tables: {
    a: { asset_id: "ta_a", version_id: "v1", rows: 3, origin: "built" },
    b: { asset_id: "ta_b", version_id: "v1", rows: 1, origin: "built" },
  },
  failed_tables: {},
  created_by: "tester",
  created_at: "2026-09-25T00:00:00Z",
  finished_at: "2026-09-25T00:01:00Z",
  current: true,
};
const v2 = {
  ...v1,
  id: "s2",
  number: 2,
  trigger: "manual",
  job_id: "job_2",
  tables: {
    a: { ...v1.tables.a, version_id: "v2", origin: "built" },
    b: { ...v1.tables.b, origin: "reused", from_number: 1 },
  },
};

let phase = "idle";
let refreshBody = null;
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 1000 },
  });

  await installVisualFixtures(context, {
    code: createCodeFixture({
      datasets: { [draft.id]: { ...draft, tables: [...draft.tables, table("c", "草稿新表")] } },
    }),
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname.replace("/api/v1", "");
    const reply = (body) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === `/dataset-collections/${draft.id}`)

      return reply({ draft, draft_revision: 1, published_revision: 1 });
    if (path === `/dataset-collections/${draft.id}/revisions`)
      return reply([{ revision: 1, definition: draft, created_at: v1.created_at }]);
    if (path === `/dataset-collections/${draft.id}/snapshots`)
      return reply(
        phase === "done"
          ? [

              {
                ...v1,
                id: "s4",
                number: 4,
                definition_revision: 2,
                status: "preview",
                current: false,
              },
              {
                ...v1,
                id: "s3",
                number: 3,
                definition_revision: 2,
                status: "staged",
                current: false,
              },
              { ...v2, current: true },
              { ...v1, current: false },
            ]
          : [v1],
      );
    if (path === `/dataset-collections/${draft.id}/active-job`)
      return reply(
        phase === "running"
          ? {
              job_id: "job_2",
              collection_id: draft.id,
              kind: "refresh",
              trigger: "manual",
              status: "running",
              progress: {
                total: 1,
                done: 0,
                current_table: "估值事实",
                current_started_at: new Date().toISOString(),
                rows: 0,
              },
              created_at: v1.created_at,
              cancel_requested: false,
            }
          : null,
      );
    if (path === `/dataset-collections/${draft.id}/refresh` && req.method() === "POST") {
      refreshBody = req.postDataJSON();
      phase = "running";
      return reply({ job_id: "job_2" });
    }
    if (path === "/dataset-collections/binding-candidates") return reply([]);
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) return route.abort();
    return route.fallback();
  });

  await page.goto(`${base}/admin/collections/edit?id=${draft.id}`, { waitUntil: "networkidle" });
  await page.getByText("第 1 版可用", { exact: false }).waitFor();


  await page.getByRole("button", { name: "刷新数据", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: /估值事实/ }).waitFor();
  assert.equal(await dialog.getByRole("checkbox", { name: /草稿新表/ }).count(), 0);
  await dialog.getByRole("checkbox", { name: /估值事实/ }).uncheck();
  await dialog.getByRole("checkbox", { name: /估值汇总/ }).uncheck();
  await dialog.getByRole("checkbox", { name: /估值事实/ }).check();
  await dialog.getByText("因上游「估值事实」刷新而重算").waitFor();
  assert.ok(await dialog.getByRole("checkbox", { name: /估值汇总/ }).isDisabled());
  assert.ok(await dialog.getByRole("checkbox", { name: /估值汇总/ }).isChecked());
  await dialog.getByRole("button", { name: "开始刷新", exact: true }).click();
  assert.deepEqual(refreshBody, { tables: ["a", "b"], retry_of: null });


  await page.getByText(/1\/1 · 正在生成：估值事实（已/).waitFor();
  await page.reload({ waitUntil: "networkidle" });
  await page.getByText(/1\/1 · 正在生成：估值事实（已/).waitFor();
  await page.getByText("可以关闭页面", { exact: false }).waitFor();


  phase = "done";
  await page.getByText("第 2 版已生成", { exact: false }).waitFor({ timeout: 15000 });
  await page.getByText("第 2 版可用", { exact: false }).waitFor();


  await page.getByRole("button", { name: "更多操作", exact: true }).click();
  await page.getByRole("menuitem", { name: "数据版本", exact: true }).click();
  const versions = page.getByRole("dialog");

  await versions.getByText("沿用第 1 版").waitFor();
  await versions.getByText("本次生成").waitFor();
  await versions.getByText("上线中", { exact: true }).waitFor();
  await versions.getByText("预览版本", { exact: true }).waitFor();
  if (process.env.SHOT_DIR)
    await versions.screenshot({ path: `${process.env.SHOT_DIR}/collection-versions.png` });

  assert.deepEqual(errors, []);
  console.log("collection-build-smoke: PASS（刷新确认框锁定下游、进度可恢复、完成提示、版本来源）");
} finally {
  await browser.close();
}
