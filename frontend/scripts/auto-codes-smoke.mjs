
















import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { loginRealStack, signInContext } from "./real-stack-auth.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const { tokens, call } = await loginRealStack(process.env.API_BASE || "http://127.0.0.1:8000");
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const TAIL = "_[23456789abcdefghjkmnpqrstuvwxyz]{4}$";
const follows = (code, prefix) => {
  assert.match(code ?? "", new RegExp(`^${prefix}${TAIL}`));
  assert.ok(code.length <= 54, `编码超过 54 位：${code}`);
  return code;
};
async function until(what, read, seconds = 180) {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const value = await read();
    if (value) return value;
    assert.ok(Date.now() < deadline, `等了 ${seconds} 秒还没有：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1500, height: 950 },
  locale: "zh-CN",
});
await context.grantPermissions(["clipboard-read", "clipboard-write"], {
  origin: new URL(base).origin,
});
await signInContext(context, tokens);
const page = await context.newPage();
page.setDefaultTimeout(45_000);
const crashes = [];
page.on("pageerror", (error) => crashes.push(error.message));

let shotNo = 0;
const shot = async (name) => {
  shotNo += 1;
  if (shots)
    await page.screenshot({ path: join(shots, `${String(shotNo).padStart(2, "0")}-${name}.png`) });
};
const failures = [];
async function step(name, run) {
  const started = Date.now();
  try {
    await run();
    console.log(`✓ ${name}（${((Date.now() - started) / 1000).toFixed(0)} 秒）`);
  } catch (error) {
    failures.push(name);
    console.log(`✗ ${name}：${error.message}`);
    console.log("  地址：", page.url());
    console.log("  提示：", await page.locator("[data-sonner-toast]").allInnerTexts());
    await shot(`失败-${name}`).catch(() => {});
  }
}


async function generated(scope) {
  await scope.locator('[data-code-value=""]').first().waitFor();
  const asked = await scope.locator("input:visible, textarea:visible").evaluateAll((inputs) =>
    inputs
      .map((el) =>
        [...(el.labels ?? [])]
          .map((label) => label.textContent)
          .concat(el.getAttribute("aria-label"), el.placeholder)
          .join(" "),
      )
      .filter((text) => /编码|编号/.test(text)),
  );
  assert.deepEqual(asked, [], "新建界面还有编码输入框");
}

async function copyable(scope, code) {
  const shown = scope.locator(`[data-code-value="${code}"]`).first();
  await shown.waitFor();
  assert.equal(await shown.locator("input").count(), 0);
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await shown.getByRole("button", { name: "复制编码" }).click();
  await until(
    `剪贴板里是 ${code}`,
    async () => (await page.evaluate(() => navigator.clipboard.readText())) === code,
    10,
  );
}
const dialog = () => page.getByRole("dialog").last();

async function inSettings(url, code, name) {
  await page.goto(url);
  await page.locator('[data-slot="element-settings"]').first().click();
  await copyable(dialog(), code);
  await shot(name);
  await page.keyboard.press("Escape");
}

async function confirmApply(name) {
  const box = page.getByTestId("apply-dialog");
  await box.waitFor();
  const submit = box.getByTestId("apply-submit");
  await until("应用按钮可点", () => submit.isEnabled(), 60).catch(async (error) => {
    throw new Error(`${error.message}\n${(await box.innerText()).slice(0, 600)}`);
  });
  if (name) await shot(name);
  await submit.click();
  await box.waitFor({ state: "detached" });
}

const NAME = "指标明细";
const PINYIN = "zhibiaomingxi";
const stamp = Date.now().toString(36).slice(-5);
const team = `走查空间${stamp}`;
let space;

await step("建团队空间", async () => {
  await page.goto(`${base}/settings?scope=spaces`);
  const open = page.getByRole("button", { name: "创建团队空间" }).first();
  await open.click();
  await generated(dialog());
  await page.locator("#new-space-name").fill(team);
  await shot("建空间");
  await dialog().getByRole("button", { name: "创建团队空间" }).click();
  await page.waitForURL(/targetSpace=/);
  space = (await call("GET", "/spaces")).find((s) => s.name === team);
  follows(space.code, "ws_zouchakongjian[a-z0-9]*");
  assert.ok(space.code.length <= 28, `空间编码超过 28 位：${space.code}`);

  await page.goto(
    `${base}/settings?scope=spaces&section=general&targetSpace=${encodeURIComponent(space.id)}`,
  );
  await copyable(page, space.code);
  assert.equal(await page.locator("input#space-code").count(), 0);
  await page.locator("#space-name").fill(`${team}改`);
  await page.getByRole("button", { name: "保存", exact: true }).first().click();
  const renamed = await until("空间改名", async () =>
    (await call("GET", "/spaces")).find((s) => s.id === space.id && s.name === `${team}改`),
  );
  assert.equal(renamed.code, space.code, "改名以后空间编码变了");
  await shot("空间编码只读");
});
assert.ok(space, "空间没建出来，后面都没法走");

const code = `/spaces/${space.id}/code`;
const section = (name) => `${base}/settings?scope=spaces&section=${name}&targetSpace=${space.id}`;

await context.addInitScript((id) => {
  try {
    if (!sessionStorage.getItem("smoke.space")) localStorage.setItem("shuzi.space", id);
    sessionStorage.setItem("smoke.space", "1");
  } catch {

  }
}, space.id);
await page.evaluate(
  (id) => [localStorage, sessionStorage].forEach((s) => s.setItem("shuzi.space", id)),
  space.id,
);

const environment = async (rowPolicies = {}) => {
  const env = (await call("GET", `${code}/environments`))[0];
  await call("PUT", `${code}/environments/production`, {
    auto_deploy: true,
    row_policies: rowPolicies,
    expected_revision: env.revision,
  });
};
await call("GET", code);
await call("PUT", `${code}/settings`, {
  required_approvals: 0,
  require_code_owner_review: false,
  allow_self_approval: true,
});
await environment();

const live = async (kind, root = code) =>
  (await call("GET", `${root}/resources`)).filter((r) => r.kind === kind);

const drafted = async (kind) => {
  const draft = await call("GET", `${code}/draft`);
  if (!draft) return [];
  return (await call("GET", `${code}/changes/${draft.id}/resources`)).filter(
    (r) => r.kind === kind,
  );
};

async function renamed(kind, codes, name, read = live) {
  const rows = await until(`${kind} 改名为「${name}」`, async () => {
    const all = await read(kind);
    return all.some((r) => r.name === name) && all;
  });
  for (const one of codes)
    assert.ok(
      rows.some((r) => r.code === one),
      `改名以后 ${one} 不见了`,
    );
  assert.equal(rows.filter((r) => r.name === name).length, 1);
  assert.equal(rows.length, codes.length, "改名多建了一份");
}

async function putLive(kind, id, definition) {
  const current = await call("GET", `${code}/resources/${kind}/${id}`).catch(() => null);
  const item = { kind, code: id, op: "save", definition, base: current?.files ?? {} };
  if (!current) item.directory = id;
  const check = await call("POST", `${code}/apply/check`, { items: [item] });
  assert.deepEqual(check.blockers, []);
  const made = await call("POST", `${code}/apply`, {
    idempotency_key: crypto.randomUUID(),
    items: [item],
    check_id: check.check_id,
  });
  const done = await until(
    `${kind} ${id} 上线`,
    async () => {
      const record = await call("GET", `${code}/applies/${made.id}`);
      return !["checked", "queued", "building"].includes(record.state) && record;
    },
    240,
  );
  assert.equal(done.state, "applied", done.error);
  await call("DELETE", `${code}/stash/${kind}/${id}`).catch(() => {});
}

await step("建数据源", async () => {
  await page.goto(section("connections"));
  const made = async () =>
    (await call("GET", `/connections?space_id=${space.id}`))
      .map((c) => c.spec)
      .filter((s) => s.space_id === space.id);
  for (let i = 1; i <= 2; i++) {
    await page.getByRole("button", { name: "新建数据源" }).click();
    await generated(dialog());
    await page.locator("#c-name").fill(NAME);
    await page.getByRole("tab", { name: "直接写连接串" }).click();
    await page.locator("#c-dsn").fill("postgresql://reader@127.0.0.1:5432/demo");
    if (i === 1) await shot("建数据源");
    await dialog().getByRole("button", { name: "保存", exact: true }).click();
    await until(`第 ${i} 个数据源`, async () => (await made()).length === i, 30);
    await dialog()
      .waitFor({ state: "detached" })
      .catch(() => {});
  }
  const codes = (await made()).map((s) => s.code || s.id);
  codes.forEach((c) => follows(c, `ds_${PINYIN}`));
  assert.notEqual(codes[0], codes[1], "重名的数据源编码相同");
  await page
    .getByRole("button", { name: new RegExp(`· ${NAME}$`) })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "编辑" }).click();
  const shown = await page.locator("#c-id").getAttribute("data-code-value");
  await copyable(dialog(), shown);
  await page.locator("#c-name").fill(`${NAME}改`);
  await shot("数据源编码只读");
  await dialog().getByRole("button", { name: "保存", exact: true }).click();
  const after = await until(
    "数据源改名",
    async () => {
      const rows = await made();
      return rows.some((s) => s.name === `${NAME}改`) && rows;
    },
    30,
  );
  assert.deepEqual(after.map((s) => s.code || s.id).sort(), [...codes].sort());
  assert.equal(after.find((s) => s.name === `${NAME}改`).code, shown);
});

await step("建凭证", async () => {
  await page.goto(section("credentials"));
  const refs = () =>
    page
      .locator('[data-code-value^="{{secret."]')
      .evaluateAll((all) => all.map((el) => el.dataset.codeValue));
  const before = await page
    .getByRole("button", { name: "新建凭证" })
    .waitFor()
    .then(async () => {
      await page.waitForTimeout(1500);
      return refs();
    });
  for (let i = 1; i <= 2; i++) {
    await page.getByRole("button", { name: "新建凭证" }).click();
    await dialog().locator("#c-name").waitFor();
    assert.equal(await page.locator("input#c-code").count(), 0, "新建凭证还有编码输入框");
    await page.locator("#c-name").fill(NAME);
    await page.locator("#c-secret").fill("smoke-only");
    if (i === 1) await shot("建凭证");
    await dialog().getByRole("button", { name: "保存" }).click();
    await until(`第 ${i} 条凭证`, async () => (await refs()).length === before.length + i, 30);
  }
  const mine = (await refs()).filter((ref) => !before.includes(ref));
  mine.forEach((ref) => follows(ref.slice("{{secret.".length, -2), `sec_${PINYIN}`));
  assert.notEqual(mine[0], mine[1], "重名的凭证编码相同");
  const row = page.getByRole("row").filter({ has: page.locator(`[data-code-value="${mine[0]}"]`) });
  await copyable(row, mine[0]);
  await row.getByRole("button", { name: "编辑" }).click();
  await page.locator("#c-code").waitFor();
  await page.locator("#c-name").fill(`${NAME}改`);
  await shot("凭证引用写法只读");
  await dialog().getByRole("button", { name: "保存" }).click();
  await row.getByText(`${NAME}改`).waitFor();
});


async function factoryCreate(tab, button, label) {
  await page.goto(`${base}/data-factory?kind=${tab}`);
  await page.getByRole("button", { name: button }).first().click();
  await generated(dialog());
  await page.locator("#factory-create-name").fill(NAME);
  if (label) await shot(label);
  await dialog().getByRole("button", { name: "确定" }).click();
  await page.waitForURL(/\/edit\?id=/);
  return new URL(page.url()).searchParams.get("id");
}
async function factoryRename(tab, kind, codes, name) {
  await page.goto(`${base}/data-factory?kind=${tab}`);
  await page.locator(`[data-resource-menu-id="${codes[0]}"]`).first().click();
  await page.getByRole("menuitem", { name: "重命名" }).click();
  await page.locator("#factory-name").fill(name);
  await dialog().getByRole("button", { name: "确定" }).click();
  await confirmApply();
  await renamed(kind, codes, name);
}

let dataset;
await step("建数据集", async () => {
  dataset = follows(await factoryCreate("collection", "新建数据集", "建数据集"), `dset_${PINYIN}`);
  const editor = page.url();
  const twin = follows(await factoryCreate("collection", "新建数据集"), `dset_${PINYIN}`);
  assert.notEqual(twin, dataset, "重名的数据集编码相同");
  await putLive("dataset", dataset, {
    id: dataset,
    name: NAME,
    space_id: space.id,
    tables: [
      {
        id: "days",
        name: "日期",
        source: { kind: "date_table", start: "2026-01-01", end: "2026-01-03" },
        grain: ["date_key"],
        storage_mode: "materialized",
        columns: [
          { column: "date_key", type: "date", nullable: false },
          { column: "year", type: "integer", nullable: false },
        ],
      },
    ],
  });
  await factoryRename("collection", "dataset", [dataset], `${NAME}改`);
  await inSettings(editor, dataset, "数据集编码");
});

let model;
await step("建语义模型", async () => {
  model = follows(await factoryCreate("model", "新建语义模型", "建语义模型"), `mdl_${PINYIN}`);
  const editor = page.url();
  await environment({ [model]: { unrestricted: true } });
  await putLive("model", model, {
    id: model,
    name: NAME,
    space_id: space.id,
    native: {
      cubes: [
        {
          name: "days",
          title: "日期表",
          dimensions: [
            {
              name: "date_key",
              title: "走查日期",
              sql: '"date_key"',
              type: "string",
              primary_key: true,
              public: true,
            },
            { name: "year", title: "走查年份", sql: '"year"', type: "number" },
          ],
          measures: [
            { name: "n", title: "走查天数", type: "count" },
            { name: "n2", title: "走查天数二", type: "count" },
          ],
        },
      ],
      views: [
        {
          name: "calendar",
          title: "走查视图",
          cubes: [{ join_path: "days", includes: ["n", "n2", "year"] }],
        },
      ],
    },
    bindings: { days: { collection_id: dataset, definition_revision: 1, table_id: "days" } },
  });
  await factoryRename("model", "model", [model], `${NAME}改`);
  await inSettings(editor, model, "语义模型编码");
});

const TABLE = `${space.code}_tbl_${PINYIN}`;
const tables = [];
await step("建数据表", async () => {
  await page.goto(`${base}/admin/datasets/edit?new=1`);
  await page.locator("#d-name").fill(NAME);
  await generated(page.locator("main").first());

  await page.locator("#d-uploads").click();
  await shot("建数据表");
  await page.getByRole("tab", { name: "表结构" }).click();
  await page.getByPlaceholder("列名", { exact: true }).first().fill("city");
  await shot("建数据表-表结构");
  await page.getByTestId("table-apply").click();
  await confirmApply("建数据表-确认");
  await page.waitForURL(/\/edit\?id=/, { timeout: 180_000 });
  tables.push(follows(new URL(page.url()).searchParams.get("id"), TABLE));
  await page.getByRole("tab", { name: "基本信息" }).click();
  await copyable(page, tables[0]);
  await shot("数据表编码只读");
});

const choose = (file = "走查.csv") =>
  page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: file,
      mimeType: "text/csv",
      buffer: Buffer.from("city,amount\nbeijing,1.5\nshanghai,2.5\n"),
    });
const parsed = () => page.getByRole("cell", { name: "beijing" }).first();


async function heldUpload(before) {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const url = "**/api/v1/uploads/preview";
  await page.route(url, async (route) => {
    await held;
    await route.continue();
  });
  try {
    await page.goto(`${base}/admin/upload`);
    const asked = page.waitForRequest(url);
    await choose();
    await asked;
    await before(page.locator("#u-name"));
    assert.equal(await parsed().count(), 0, "解析已经完成，次序不对，等于没测");
    release();
    await parsed().waitFor();
  } finally {
    release();
    await page.unroute(url);
  }
}

await step("上传：先填好名称，文件后解析完", async () => {
  await heldUpload(async (name) => {
    await name.fill(NAME);
    assert.equal(await name.inputValue(), NAME);
  });
  assert.equal(await page.locator("#u-name").inputValue(), NAME, "填好的名称被文件名盖掉了");
  await shot("上传-先填名称");
});

await step("上传：光标先在名称框里，文件名后带出来", async () => {
  await heldUpload(async (name) => {
    await name.click();
    assert.equal(await name.inputValue(), "");
  });
  const name = page.locator("#u-name");
  assert.equal(await name.inputValue(), "走查", "没有按文件名带出名称");

  await page.keyboard.type(NAME);
  assert.equal(await name.inputValue(), NAME, "接着打的字接在了文件名后面");
  await shot("上传-光标先在名称框");
});

await step("上传文件建表（和上一张重名）", async () => {
  await page.goto(`${base}/admin/upload`);
  await choose();
  await parsed().waitFor();
  assert.equal(await page.locator("#u-name").inputValue(), "走查", "没有按文件名带出名称");
  await page.locator("#u-name").fill(NAME);
  await generated(page.locator("main").first());
  await shot("上传建表");
  await page.getByTestId("upload-apply-table").click();

  await page.getByRole("button", { name: "另建一张" }).click();
  await confirmApply();
  await page.getByText("表已上线：现在可以上传文件了").first().waitFor({ timeout: 180_000 });
  const made = follows(await page.locator("#u-id").getAttribute("data-code-value"), TABLE);
  assert.ok(!tables.includes(made), "重名的表编码相同");
  tables.push(made);

  await choose("第二份.csv");
  await until(
    "名称换成第二份文件的",
    async () => (await page.locator("#u-name").inputValue()) === "第二份",
    20,
  );
  assert.equal(await page.locator("#u-id").getAttribute("data-code-value"), "");
  await shot("上传第二份文件");

  await page.getByRole("button", { name: made }).click();
  await choose();
  await page.getByRole("button", { name: "下一步" }).click();
  await shot("上传建表-确认数据");
  await page.getByRole("button", { name: "确认提交" }).click();

  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "落地完成" })
    .filter({ hasText: "写入 2 行" })
    .waitFor({ timeout: 120_000 });
  await shot("上传建表-落地");
  assert.equal(
    (await call("GET", "/datasets/mine")).find((t) => t.id === made)?.rows,
    2,
    "数据没有进新建的那张表",
  );
  assert.deepEqual((await live("table")).map((t) => t.code).sort(), [...tables].sort());
});

await step("数据表改名", async () => {
  await factoryRename("table", "table", tables, `${NAME}改`);
});

await step("建工作流", async () => {
  const made = [];
  for (let i = 0; i < 2; i++) {
    await page.goto(`${base}/workflows`);
    await page.getByRole("button", { name: "新建工作流" }).first().click();
    await generated(dialog());
    await page.locator("#wf-name").fill(NAME);
    if (!i) await shot("建工作流");
    await page.getByRole("button", { name: "创建并进入画布" }).click();
    await page.waitForURL(/\/workflows\/edit\?id=/);
    made.push(follows(new URL(page.url()).searchParams.get("id"), `wf_${PINYIN}`));
  }
  assert.notEqual(made[0], made[1], "重名的工作流编码相同");
  const editor = page.url();

  await page.goto(`${base}/workflows`);
  await page
    .getByRole("button", { name: new RegExp(`操作.*${NAME}`) })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "重命名" }).click();
  await page.locator("#wf-rename").fill(`${NAME}改`);
  await dialog().getByRole("button", { name: "保存", exact: true }).click();
  const rows = await until("工作流改名", async () => {
    const all = (await call("GET", `${code}/stash`)).filter((s) => s.kind === "workflow");
    return all.some((s) => s.definition.name === `${NAME}改`) && all;
  });
  assert.deepEqual(rows.map((s) => s.code).sort(), [...made].sort(), "改名以后工作流编码变了");
  await page.goto(editor);
  await page.getByTestId("workflow-apply").click();
  await confirmApply("建工作流-确认");
  await until("工作流上线", async () => (await live("workflow")).some((r) => r.code === made[1]));
  await inSettings(editor, made[1], "工作流编码");
});


const library = `${base}/reports/library`;
const REPORTS = [
  ["graphic", "draw-graphic", "gfx"],
  ["perspective", "draw-perspective", "psp"],
  ["dashboard", "draw-dashboard", "dash"],
  ["dataapp", "draw-dataapp", "app"],
];

async function reportForm(kind, radio, title) {
  await page.goto(library);
  await page.getByRole("button", { name: "新建报表" }).first().click();
  await page.locator(`#${radio}`).click();
  if (kind === "dataapp")
    await page.locator("#app-html").setInputFiles({
      name: "index.html",
      mimeType: "text/html",
      buffer: Buffer.from("<!doctype html><html><body><h1>走查</h1></body></html>"),
    });
  await page.locator("#file-name").fill(title);
  assert.equal(await dialog().getByLabel(/编码/).count(), 0, "新建报表还有编码输入框");
}
const submitReport = () => dialog().getByRole("button", { name: "确定" }).click();

async function reportMenu(title, item) {
  await page.goto(library);
  await page
    .getByRole("button", { name: `操作 ${title}`, exact: true })
    .first()
    .click();
  await page.getByRole("menuitem", { name: item }).click();
}
async function renameReport(title) {
  await reportMenu(title, "重命名");
  await page.locator("#report-name").fill(`${title}改`);
  await submitReport();
}

async function reportCode(kind, codes, title) {
  await reportMenu(title, "权限管理");
  const value = dialog().locator("[data-code-value]").first();
  await value.waitFor();
  const shown = await value.getAttribute("data-code-value");
  assert.ok(codes.includes(shown), `权限管理里的编码不是这一份的：${shown}`);
  await copyable(dialog(), shown);
  await shot(`报表编码-${kind}`);
}

async function pickSource(kind, id) {
  await page.getByRole("button", { name: "选择数据源" }).click();
  await page.locator("#pick-dataset").click();
  await page.getByRole("option", { name: NAME, exact: true }).click();
  await page.getByRole("button", { name: "使用这个数据源" }).click();
  await until(
    `${kind} 的数据源存进草稿`,
    async () => {
      const draft = await call("GET", `${code}/draft`);
      const saved = await call("GET", `${code}/changes/${draft.id}/resources/${kind}/${id}`);
      return saved.definition?.binding?.dataset_id === tables[1];
    },
    30,
  );
}

for (const [kind, radio, prefix] of REPORTS.slice(0, 2))

  await step(`建报表：${kind}`, async () => {
    assert.ok(tables[1], "上传的表没建出来，没有数据源可选");

    if (await call("GET", `${code}/draft`)) await call("DELETE", `${code}/draft`);
    const title = `${NAME}${kind}`;
    const codes = [];
    for (let i = 1; i <= 2; i++) {
      await reportForm(kind, radio, title);
      if (i === 1) await shot(`建报表-${kind}`);
      await submitReport();
      await page.waitForURL(/\/reports\/library\?.*file=/);
      const made = await until(
        `草稿里第 ${i} 份 ${kind}`,
        async () => (await drafted(kind)).find((r) => !codes.includes(r.code)),
        30,
      );
      codes.push(follows(made.code, `${prefix}_${PINYIN}${kind}`));
      await pickSource(kind, made.code);
    }
    assert.notEqual(codes[0], codes[1], "重名的报表编码相同");
    await shot(`建报表-${kind}-选好数据源`);

    await renameReport(title);
    await renamed(kind, codes, `${title}改`, drafted);
    const draft = await call("GET", `${code}/draft`);
    const result = await call("POST", `${code}/changes/${draft.id}/publish`, { note: "" });
    assert.equal(result.state, "published", JSON.stringify(result.blockers));
    await until(`${kind} 上线`, async () => {
      const now = await call("GET", `${code}/changes/${draft.id}/publication`);
      assert.notEqual(now.deployment?.status, "failed", "发布以后部署失败");
      return now.live;
    });
    assert.deepEqual(
      (await live(kind)).map((r) => r.code).sort(),
      [...codes].sort(),
      "发布以后编码变了",
    );
    await reportCode(kind, codes, `${title}改`);
  });

for (const [kind, radio, prefix] of REPORTS.slice(2))
  await step(`建报表：${kind}`, async () => {
    const title = `${NAME}${kind}`;
    await reportForm(kind, radio, title);
    await shot(`建报表-${kind}`);
    await submitReport();
    await page.waitForURL(/\/reports\/library\?.*file=/);
    await until(`第 1 份 ${kind}`, async () => (await live(kind)).length === 1, 30);

    await reportForm(kind, radio, title);
    await submitReport();
    const second = `${title} (2)`;
    await dialog()
      .getByRole("alert")
      .filter({ hasText: `可保留两份使用“${second}”` })
      .waitFor();
    await shot(`建报表-${kind}-重名`);
    assert.equal((await live(kind)).length, 1, "重名被拦了却多建了一份");
    await page.locator("#file-name").fill(second);
    await submitReport();
    await page.waitForURL(/\/reports\/library\?.*file=/);
    const rows = await until(
      `第 2 份 ${kind}`,
      async () => {
        const all = await live(kind);
        return all.length === 2 && all;
      },
      30,
    );
    const codeOf = (name) => rows.find((r) => r.name === name)?.code;
    follows(codeOf(title), `${prefix}_${PINYIN}${kind}`);
    follows(codeOf(second), `${prefix}_${PINYIN}${kind}2`);
    const codes = rows.map((r) => r.code);
    await renameReport(title);
    await renamed(kind, codes, `${title}改`);
    await reportCode(kind, codes, `${title}改`);
  });

await step("存图表", async () => {
  await page.goto(`${base}/explore?model=${model}&view=calendar`);
  await page.getByText("走查年份", { exact: true }).first().click();
  await page.getByText("走查天数", { exact: true }).first().click();
  await page.getByTestId("RefreshButton/RunQueryButton").first().click();

  await page
    .getByRole("cell", { name: /^2,?026$/ })
    .first()
    .waitFor({ timeout: 120_000 });
  await page.getByRole("button", { name: "保存图表" }).first().click();

  const next = page.locator('[data-tour-anchor="chart-save-next"]');
  await until("存图表的表单可以填了", () => next.isEnabled(), 45);
  const chartName = page.getByTestId("ChartCreateModal/NameInput");
  await chartName.fill(NAME);
  assert.equal(await dialog().getByLabel(/编码/).count(), 0, "存图表还有编码输入框");
  await shot("存图表");
  assert.equal(await chartName.inputValue(), NAME, "填的图表名称被换掉了");
  await next.click();
  await page.locator('[data-tour-anchor="chart-save-submit"]').click();
  const [made] = await until("图表", async () => {
    const all = await live("chart");
    return all.length && all;
  });
  assert.equal(made.name, NAME, "存下来的图表名称不是填的那个");
  follows(made.code, `cht_${PINYIN}`);
  await renameReport(NAME);
  await renamed("chart", [made.code], `${NAME}改`);
});

await step("登记指标", async () => {
  await page.goto(`${base}/metrics`);
  await page.locator('[data-metric-rail="unregistered"]').first().click();
  await page.locator('[data-unregistered="days.n"]').click();
  await page.locator('[data-unregistered="days.n2"]').click();
  await shot("登记指标");
  await page.getByRole("button", { name: /登记所选/ }).click();
  const mine = async () =>
    (await call("GET", `/metrics?space_id=${space.id}`)).filter((m) => m.model_id === model);
  const made = await until("两个指标", async () => {
    const all = await mine();
    return all.length === 2 && all;
  });
  made.forEach((m) => follows(m.code, "mtr_zouchatianshu[a-z]*"));
  assert.notEqual(made[0].code, made[1].code);
  await page.goto(`${base}/metrics/view?id=${made[0].id}`);
  await copyable(page.locator("[data-metric-detail]"), made[0].code);
  await page.locator('[data-metric-action="edit"]').click();
  assert.equal(await dialog().getByLabel(/编码/).count(), 0, "编辑指标还有编码输入框");
  await page.locator("#mf-name").fill(`${NAME}改`);
  await dialog().getByRole("button", { name: "保存", exact: true }).click();
  const after = await until("指标改名", async () =>
    (await mine()).find((m) => m.name === `${NAME}改`),
  );
  assert.equal(after.code, made[0].code, "改名以后指标编码变了");
  await shot("指标编码只读");
});

await step("复制数据集", async () => {
  await page.goto(`${base}/data-factory?kind=collection`);
  await page.locator(`[data-resource-menu-id="${dataset}"]`).first().click();
  await page.getByTestId("factory-copy").click();
  const box = page.getByTestId("copy-dialog");
  await box.waitFor();
  assert.equal(await box.locator("input#copy-to").count(), 0, "复制还有编码输入框");
  await box.getByTestId("copy-check-button").click();
  await box.getByTestId("copy-check").waitFor();
  const to = follows(
    await box.locator("#copy-to").getAttribute("data-code-value"),
    "dset_[a-z0-9]+",
  );
  assert.notEqual(to, dataset);
  await shot("复制数据集");
  await box.getByTestId("copy-submit").click();
  await until("副本上线", async () => (await live("dataset")).some((r) => r.code === to));
});

const personal = (await call("GET", "/spaces")).find((s) => s.kind === "personal" && !s.via_admin);
let uploaded;
await step("Excel 转成数据表（个人空间）", async () => {
  assert.ok(personal, "没有个人空间");
  await page.goto(`${base}/?go=assets`);
  await page.locator('[data-slot="studio-assets"]').waitFor();
  await page.locator('[data-slot="studio-upload"]').setInputFiles({
    name: "走查明细.xlsx",
    mimeType: "application/octet-stream",
    buffer: readFileSync(
      new URL("../../assistant/tests/fixtures/office/sales.xlsx", import.meta.url),
    ),
  });
  const choice = page.locator('[data-dialog="upload-choice"]');
  await choice.locator('[data-use="table"]').click();
  await choice.locator('[data-slot="upload-choice-confirm"]').click();
  const convert = page.locator('[data-dialog="convert-table"]');
  await convert.locator('[data-slot="convert-space"]').click();
  await page.getByRole("option").filter({ hasText: personal.name }).first().click();
  await convert.locator('[data-slot="convert-sheet"]').first().waitFor();
  assert.equal(await convert.getByLabel(/编码/).count(), 0, "转表还有编码输入框");
  await shot("Excel转表");
  const root = `/spaces/${personal.id}/code`;
  const before = new Set((await live("table", root)).map((t) => t.code));
  await convert.locator('[data-slot="convert-table-confirm"]').click();
  uploaded = await until("转出来的表", async () =>
    (await live("table", root)).find((t) => !before.has(t.code)),
  );

  follows(uploaded.code, `${personal.code}_tbl_[a-z0-9]+`);
  await until("数据导进去", async () =>
    (await call("GET", "/datasets/mine")).some((t) => t.id === uploaded.code && t.rows > 0),
  );
});

await step("从别的页面点菜单「资产库」，面板开着", async () => {
  const panel = page.locator('[data-slot="studio-assets"]');
  const menu = page.locator('[data-nav="studio-assets"]');

  const done = () => page.waitForURL((url) => url.pathname === "/" && !url.searchParams.has("go"));
  await page.goto(base);
  await panel.waitFor();

  await page.locator('a[href^="/reports"]').first().click();
  await page.waitForURL((url) => url.pathname.startsWith("/reports"));
  await panel.waitFor({ state: "hidden" });
  await menu.click();
  await done();
  await panel.waitFor({ timeout: 10_000 });
  await shot("菜单进资产库");

  await menu.click();
  await panel.waitFor({ state: "detached" });
  await done();
});

await step("复制到团队空间", async () => {
  assert.ok(uploaded, "上一步没有转出表");
  await page.goto(`${base}/?go=assets`);
  const row = page.locator(`[data-group="my-tables"] [data-table="${uploaded.code}"]`);
  await row.hover();
  await row.locator('[data-action="my-table-menu"]').click();
  await page.locator('[data-action="my-table-copy"]').click();
  const box = dialog();
  await box.locator('[data-slot="copy-space"]').click();
  await page
    .getByRole("option", { name: new RegExp(team) })
    .first()
    .click();
  await box.locator("#copy-table-name").fill(`${NAME}团队`);
  await generated(box);
  await shot("复制到团队空间");
  await box.locator('[data-slot="copy-confirm"]').click();
  const made = await until("团队空间里的表", async () =>
    (await live("table")).find((t) => t.name === `${NAME}团队`),
  );

  const head = `${space.code}_tbl_`;
  follows(made.code, head + `${PINYIN}tuandui`.slice(0, 54 - head.length - "_xxxx".length));
  await until("数据复制过去", async () =>
    (await call("GET", "/datasets/mine")).some((t) => t.id === made.code && t.rows > 0),
  );
  await shot("复制到团队空间-完成");
});

await browser.close();
if (crashes.length) console.log("页面报错：", [...new Set(crashes)]);
assert.deepEqual(failures, [], "有步骤没通过");
assert.deepEqual(crashes, [], "页面报错");
console.log("✅ auto-codes-smoke 通过");
