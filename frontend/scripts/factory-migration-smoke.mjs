










import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const now = new Date().toISOString();
const SPACE = "visual-space";
const actions = ["view", "use", "preview", "edit", "delete", "publish", "export", "manage"];
const collection = {
  draft: { id: "dim_build", name: "维度构建", folder_id: null, space_id: SPACE, tables: [] },
  draft_revision: 2,
  published_revision: 1,
};
const internal = {
  id: "ta_int_9d4c1a",
  name: "SQL 查询",
  description: "",
  table: "ta_int_9d4c1a",
  primary_key: ["park_code"],
  columns: [{ column: "park_code", type: "string", nullable: false }],
  space_id: SPACE,
  folder_id: null,
  enabled: true,
  origin: "dataset_internal",
  owner_dataset_id: "dim_build",
  retention: { keep_all_days: 7, keep_daily_days: 90, keep_monthly_months: 24 },
};

const browser = await chromium.launch();
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1440, height: 900 },
});
await installVisualFixtures(context);
const MODEL = "model_00000000demo0000demo0000demo0000";
const MODEL_NAME = "门店日销售明细（按城市、门店、月份汇总的销售指标和新客明细）";
const calls = { exports: [], imports: [], confirms: [], cancels: [], discards: [], polls: 0 };
let pending = [
  {
    kind: "dataset",
    code: "dim_old",
    table_id: "t",
    rows: 7,
    import_id: "imp-0",
    created_at: now,
    status: "waiting",
    note: "定义和导出时不一样了，这份数据用不上：请重新导出、导入",
  },
];

const LONG_TABLE = "t_0123456789abcdef0123456789abcdef";
const seed = (importId, status, version) => ({
  kind: "dataset",
  code: "dim_build",
  table_id: LONG_TABLE,
  name: "维度构建",
  table_name: "订单明细",
  rows: 3,
  import_id: importId,
  created_at: now,
  status,
  version,
  note: "",
});
await context.route("**/api/v1/**", async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname.replace("/api/v1", "");
  const method = request.method();
  const code = `/spaces/${SPACE}/code`;
  const reply = (json, status = 200) => route.fulfill({ status, json });
  if (path === "/datasets" && method === "GET") return reply([internal]);
  if (path === "/dataset-collections" && method === "GET") return reply([collection]);
  if (path === "/dataset-collections/status") return reply([]);
  if (path === "/semantic-models") return reply([]);
  if (path === "/data-factory/metadata") return reply([]);
  if (path === `/spaces/${SPACE}/files/folders`) return reply([]);
  if (path === `/spaces/${SPACE}/resources`)
    return reply({
      items: [
        {
          kind: "collection",
          id: "dim_build",
          name: "维度构建",
          space_id: SPACE,
          parent_kind: null,
          parent_id: null,
          inherit: true,
          permissions: actions,
          platform_required_actions: [],
          shared: false,
          source_space_id: null,
        },
      ],
      counts: { collection: 1 },
    });
  if (path === `${code}/environments` && method === "GET")
    return reply([
      {
        id: "env-visual",
        name: "production",
        auto_deploy: true,
        connections: {},
        uploads: {},
        row_policies: {},
        deployed_commit: "b".repeat(40),
        deployment: {
          id: "dep-live",
          status: "succeeded",
          commit: "b".repeat(40),
          created_at: now,
        },
        active: null,
        refresh_cron: null,
        revision: 1,
      },
    ]);
  if (path === `${code}/environments/production/deployments`)
    return reply([
      {
        id: "dep-live",
        status: "succeeded",
        commit: "b".repeat(40),
        created_at: now,
        finished_at: now,
      },
    ]);
  if (path === `${code}/factory-export/resources`)
    return reply([
      {
        kind: "collection",
        id: "dim_build",
        code: "dim_build",
        name: "维度构建",
        directory: "财务/dim_build",
      },
      { kind: "model", id: "m1", code: "m1", name: "园区模型", directory: "财务/报表/m1" },
      { kind: "table", id: "raw_x", code: "raw_x", name: "原始表", directory: "raw_x" },
    ]);
  if (path === `${code}/factory-export/tables` && method === "POST")
    return reply([
      {
        kind: "dataset",
        code: "dim_build",
        name: "维度构建",
        table_id: "t",
        table_name: "园区维度",
        rows: 3,
      },
      {
        kind: "dataset",
        code: "dim_build",
        name: "维度构建",
        table_id: "secret",
        table_name: "权限表",
        rows: 2,
      },
    ]);
  if (path === `${code}/factory-export` && method === "POST") {
    const body = request.postDataJSON();
    calls.exports.push(body);
    return reply(
      {
        id: "d1",
        kind: "factory_package",
        title: `${body.title}.zip`,
        format: "zip",
        status: "pending",
        created_at: now,
        size_bytes: null,
        error: null,
        expires_at: null,
      },
      202,
    );
  }
  if (path === `${code}/factory-import` && method === "POST") {
    const body = request.postDataBuffer() ?? Buffer.alloc(0);
    const options = /name="options"\r\n\r\n(.*?)\r\n/s.exec(body.toString("latin1"))?.[1];
    calls.imports.push({ bytes: body.length, options: JSON.parse(options ?? "{}") });
    const id = `imp-${calls.imports.length}`;
    const withModel = calls.imports.at(-1).options.select === null;
    return reply(
      withModel
        ? {
            change_id: id,
            items: [
              {
                kind: "dataset",
                code: "dim_build",
                name: "维度构建",
                action: "replace",
                tables: [{ table_id: LONG_TABLE, name: "订单明细", rows: 3, data: "imported" }],
              },
              { kind: "model", code: MODEL, name: MODEL_NAME, action: "new", tables: [] },
            ],
            blockers: [
              {
                kind: "row_policy",
                message: `模型 ${MODEL} 还没有选择行权限：请有「设置模型的数据权限」权限的人在「代码仓库（高级）」的「部署」里，用环境头部的「模型的数据权限」为它选择规则或标记不受限，之后才能发布`,
                paths: [MODEL],
              },
            ],

            warnings: [
              "数据集「维度构建」用的连接 ds_demo0001 在这个环境里没有：发布时用导入的数据，不受影响；以后要刷新，请仓库管理员先在环境设置里把 ds_demo0001 对应到本环境的连接model_00000000demo0000demo0000demo0000",
            ],
            approval: "none",
            data_only: false,
          }
        : {
            change_id: id,
            items: [
              {
                kind: "dataset",
                code: "dim_build",
                name: "维度构建",
                action: "same",
                tables: [{ table_id: "t", rows: 3, data: "imported" }],
              },
            ],
            blockers: [],
            warnings: [],
            approval: "none",
            data_only: true,
          },
    );
  }
  const confirmed = new RegExp(`^${code}/factory-import/(imp-\\d+)/confirm$`).exec(path);
  if (confirmed && method === "POST") {
    calls.confirms.push({ id: confirmed[1], body: request.postDataJSON() });
    return reply(
      confirmed[1] === "imp-1"
        ? {
            state: "published",
            change_id: "imp-1",
            deployment_id: "dep-1",
            blockers: [],
            warnings: [],
          }
        : {
            state: "building",
            change_id: confirmed[1],
            deployment_id: null,
            blockers: [],
            warnings: [],
          },
    );
  }
  const cancelled = new RegExp(`^${code}/factory-import/(imp-\\d+)$`).exec(path);
  if (cancelled && method === "DELETE") {
    calls.cancels.push(cancelled[1]);
    return route.fulfill({ status: 204 });
  }
  if (path === `${code}/factory-seeds` && method === "GET") {
    const importId = url.searchParams.get("import_id");
    if (!importId) return reply(pending);
    if (importId === "imp-1")
      return reply([calls.polls < 2 ? seed("imp-1", "running") : seed("imp-1", "used", "2")]);
    return reply([seed(importId, "used", "3")]);
  }
  if (path === `${code}/factory-seeds/discard` && method === "POST") {
    calls.discards.push(request.postDataJSON());
    pending = [];
    return route.fulfill({ status: 204 });
  }
  if (path === `${code}/deployments/dep-1`) {
    calls.polls += 1;
    return reply({
      id: "dep-1",
      status: calls.polls < 2 ? "running" : "succeeded",
      phase: calls.polls < 2 ? "build" : "done",
      timings: {
        queued: { work: 0, wall: 1.2 },
        build: { work: 0.4, wall: 3.5 },
        replicas: { work: 0.1, wall: 12.3 },
      },
      error: "",
      kind: "deploy",
      commit: "a".repeat(40),
      created_at: now,
      created_by: "dev",
      started_at: now,
      finished_at: null,
      log: [],
    });
  }
  return route.fallback();
});


const overflowing = (dialog) =>
  dialog.evaluate((root) => {
    const edge = root.getBoundingClientRect().right;
    return [...root.querySelectorAll("*")]
      .filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > edge + 1)
      .map((el) => `${el.tagName} ${(el.textContent ?? "").slice(0, 30)}`);
  });

const page = await context.newPage();
page.setDefaultTimeout(30_000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
  await page.goto(`${base}/data-factory`, { waitUntil: "domcontentloaded" });
  const files = page.getByRole("main", { name: "数据工厂文件" });
  await files.getByRole("button", { name: "SQL 查询", exact: true }).waitFor();


  await files.getByRole("checkbox", { name: "选中 数据资源 SQL 查询" }).check();
  const exportButton = page.getByRole("button", { name: "批量导出" });
  assert.equal(await exportButton.isDisabled(), false, "勾了数据集构建的表也能导出");
  await exportButton.click();
  const wizard = page.getByRole("dialog", { name: "批量导出" });
  const exportTree = wizard.getByRole("tree", { name: "选择导出内容" });

  await exportTree.getByRole("checkbox", { name: "维度构建 dim_build" }).waitFor();
  assert.equal(
    await exportTree
      .getByRole("checkbox", { name: "维度构建 dim_build" })
      .getAttribute("aria-checked"),
    "true",
  );
  await wizard.getByText(/已选 1 项/).waitFor();
  await wizard.getByRole("button", { name: "下一步" }).click();

  await wizard.getByText("维度构建 / 权限表").waitFor();
  await wizard.getByRole("button", { name: "导出", exact: true }).click();
  await page.getByText(/已加入下载中心：dim_build_\d{8}-\d{6}\.zip/).waitFor();
  assert.equal(calls.exports.length, 1);
  assert.deepEqual(calls.exports[0].items, [{ kind: "collection", id: "dim_build" }]);

  assert.match(calls.exports[0].title, /^dim_build_\d{8}-\d{6}$/);
  assert.equal(calls.exports[0].include_data, true);
  assert.deepEqual(calls.exports[0].skip_tables, []);
  assert.equal(calls.exports[0].deployment_id, undefined, "默认导出线上这一版");


  await exportButton.click();
  await exportTree.getByRole("checkbox", { name: "财务", exact: true }).click();
  await wizard.getByText(/已选 2 项/).waitFor();
  await wizard.getByRole("button", { name: "下一步" }).click();
  await wizard.getByRole("radio", { name: /自定义/ }).click();
  await wizard.getByRole("checkbox", { name: "维度构建 园区维度" }).click();
  await wizard.getByRole("button", { name: "导出", exact: true }).click();
  await wizard.waitFor({ state: "detached" });
  assert.equal(calls.exports.length, 2);
  assert.deepEqual(calls.exports[1].items, [
    { kind: "collection", id: "dim_build" },
    { kind: "model", id: "m1" },
  ]);
  assert.deepEqual(calls.exports[1].skip_tables, ["dataset:dim_build:t"]);


  await page.getByRole("button", { name: "导入", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "导入迁移包" });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "不是包.zip",
    mimeType: "application/zip",
    buffer: Buffer.from("not a zip"),
  });
  await dialog.getByText("不是数据工厂导出的迁移包").waitFor();
  assert.equal(await dialog.getByRole("button", { name: "预检" }).isDisabled(), true);
  const manifest = {
    format: "shuzi-factory/2",
    resources: [
      {
        kind: "dataset",
        code: "dim_build",
        name: "维度构建",
        directory: "datasets/dim_build",
        files: {
          "dataset.yaml": "name: 维度构建\n",
          "t.yaml": "name: 园区维度\nstorage: materialized\n",
        },
      },
      {
        kind: "model",
        code: MODEL,
        name: MODEL_NAME,
        directory: `models/${MODEL}`,
        files: {
          "model.yaml": `name: ${MODEL_NAME}\n`,
          "cubes/orders.yml": "dataset: dim_build\ntable: t\n",
        },
      },
    ],
    tables: [
      {
        kind: "dataset",
        code: "dim_build",
        table_id: "t",
        rows: 3,
        included: true,
        file: "data/0.parquet",
      },
    ],
  };
  const zip = zipSync({
    "manifest.json": strToU8(JSON.stringify(manifest)),
    "data/0.parquet": new Uint8Array([1]),
  });
  const upload = {
    name: "dim_build_20261026-173045.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zip),
  };
  await dialog.locator('input[type="file"]').setInputFiles(upload);
  const tree = dialog.getByRole("tree", { name: "选择要导入的内容" });

  await tree
    .getByRole("treeitem", { name: /datasets/ })
    .first()
    .waitFor();
  await tree.getByText("园区维度").waitFor();
  await tree.getByText("3 行").waitFor();
  await tree.getByText("已存在，导入后替换").waitFor();
  const datasetBox = tree.getByRole("checkbox", { name: "维度构建 dim_build" });
  const modelBox = tree.getByRole("checkbox", { name: `${MODEL_NAME} ${MODEL}` });
  assert.equal(await datasetBox.getAttribute("aria-checked"), "true", "默认全选");
  await modelBox.click();
  await datasetBox.click();
  assert.equal(await datasetBox.getAttribute("aria-checked"), "false");
  await modelBox.click();
  assert.equal(await datasetBox.getAttribute("aria-checked"), "true", "模型用到的数据集一起勾上");
  await dialog.getByRole("switch", { name: "保留原来的目录结构" }).click();
  assert.equal(calls.imports.length, 0, "预览只在浏览器里读清单，不上传");
  assert.deepEqual(await overflowing(dialog), [], "勾选页的文字不能超出对话框");

  await dialog.getByRole("button", { name: "预检" }).dblclick();


  const check = page.getByRole("dialog", { name: "导入预检" });
  await check.getByText("还没有上线任何内容，确认之后才执行。").waitFor();
  await check.getByText("覆盖").waitFor();
  await check.getByText("新增").waitFor();
  await check.getByText("3 行 · 用导入的数据").waitFor();
  await check.getByText("订单明细").waitFor();
  assert.equal(await check.getByText(LONG_TABLE).count(), 0, "预检里显示表名，不显示表编码");
  assert.equal(await check.getByTitle(LONG_TABLE).count(), 1, "表编码在悬停提示里");
  await check.getByText("模型还没有选择行权限：").waitFor();
  const skip = check.getByRole("checkbox", { name: "模型先不设行权限" });
  assert.equal(await skip.getAttribute("aria-checked"), "true");

  assert.deepEqual(calls.imports[0].options, {
    select: null,
    keep_directories: false,
    resolutions: {},
  });
  assert.ok(calls.imports[0].bytes > zip.length, "整包上传");
  assert.equal(calls.confirms.length, 0, "预检不执行");
  assert.deepEqual(await overflowing(check), [], "预检页的文字不能超出对话框");

  await skip.click();
  assert.equal(await check.getByRole("button", { name: "导入并上线" }).isDisabled(), true);
  await skip.click();
  await check.getByRole("button", { name: "导入并上线" }).dblclick();


  const done = page.getByRole("dialog", { name: "已导入" });
  await done.getByText("已上线：数据表已经生成，在数据工厂里能看到").waitFor();
  await done.getByText("已上线：第 2 版 · 3 行（导入）").waitFor();
  await done.getByText("维度构建 / 订单明细").waitFor();

  assert.match(await done.getByTestId("import-stage-times").innerText(), /12\.3s/);
  assert.equal(await done.getByText(LONG_TABLE).count(), 0, "回执里显示名字，不显示编码");
  assert.equal(calls.imports.length, 1, "连点预检只上传一次");
  assert.equal(calls.confirms.length, 1, "连点确认只确认一次");
  assert.deepEqual(calls.confirms[0], {
    id: "imp-1",
    body: { mode: "publish", ignore_row_policy: true },
  });
  assert.ok(calls.polls >= 2, "上线进度是盯着部署的");
  assert.deepEqual(await overflowing(done), [], "回执页的文字不能超出对话框");
  await done.getByRole("button", { name: "知道了" }).click();
  await done.waitFor({ state: "detached" });
  assert.deepEqual(calls.cancels, [], "确认过的不取消");


  await page.getByRole("button", { name: "导入", exact: true }).click();
  await dialog.locator('input[type="file"]').setInputFiles(upload);
  await tree.getByRole("checkbox", { name: `${MODEL_NAME} ${MODEL}` }).click();
  await dialog.getByRole("button", { name: "预检" }).click();
  await check.getByText(/定义都和线上一样，只带来了数据/).waitFor();
  assert.equal(await check.getByText("只导入，不上线").count(), 0);
  await check.getByRole("button", { name: "返回修改" }).click();
  assert.deepEqual(calls.cancels, ["imp-2"]);
  assert.deepEqual(calls.imports[1].options, {
    select: ["dataset:dim_build"],
    keep_directories: true,
    resolutions: {},
  });
  await dialog.getByRole("button", { name: "预检" }).click();
  await check.getByRole("button", { name: "导入数据" }).click();
  await done.getByText("已上线：第 3 版 · 3 行（导入）").waitFor();
  assert.deepEqual(calls.confirms[1], {
    id: "imp-3",
    body: { mode: "publish", ignore_row_policy: false },
  });
  await done.getByRole("button", { name: "知道了" }).click();


  await page.getByRole("button", { name: "待用的导入数据 1" }).click();
  const pendingDialog = page.getByRole("dialog", { name: "待用的导入数据" });
  await pendingDialog.getByText(/定义和导出时不一样了/).waitFor();
  await pendingDialog.getByRole("button", { name: "丢弃" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "丢弃" }).click();
  await page.getByRole("button", { name: /待用的导入数据/ }).waitFor({ state: "detached" });
  assert.deepEqual(calls.discards, [{ kind: "dataset", code: "dim_old" }]);

  assert.deepEqual(errors, []);
  console.log(
    "factory-migration-smoke: PASS（导出向导：按目录勾选、数据方式、每张表都能带；导入先预检再确认、逐表回执、返回修改即取消、只带数据直接导入；待用的导入数据可丢弃）",
  );
} catch (error) {
  await page.screenshot({ path: "/tmp/factory-migration-failure.png" });
  console.error(await page.locator("body").innerText());
  throw error;
} finally {
  await browser.close();
}
