import assert from "node:assert/strict";
import { chromium } from "playwright";
import yaml from "js-yaml";



const installModelFixtures = (context, id, { mutate, ...options } = {}) =>
  installFixtures(context, id, {
    ...options,
    mutate: (draft) => {
      draft.space_id = "visual-space";
      mutate?.(draft);
    },
  });
import { installModelFixtures as installFixtures } from "./semantic-model-fixtures.mjs";



const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
const browser = await chromium.launch();


function issues(body) {
  const out = [];
  const views = body.native.views ?? [];
  for (const cube of body.native.cubes ?? [])
    for (const join of cube.joins ?? [])
      if (!join.relationship)
        out.push({
          severity: "error",
          code: "join_relationship",
          path: ["cubes", cube.name, "joins", join.name],
          message: `${cube.name} → ${join.name} 请选择基数`,
        });
  if (!views.length)
    out.push({ severity: "error", code: "view_none", path: [], message: "至少建一个视图" });
  if (!views.some((v) => (v.cubes ?? []).some((p) => p.join_path.split(".").includes("customers"))))
    out.push({
      severity: "warning",
      code: "cube_unused",
      path: ["cubes", "customers"],
      message: "customers 不在任何视图里",
    });
  return out;
}

async function drag(page, from, to) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
}
const shot = async (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png` });

try {
  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  const state = await installModelFixtures(context, "canvas_drag", {
    issues,
    extraCollections: 2,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/models/edit?id=canvas_drag", { waitUntil: "networkidle" });
  const node = (id) => page.locator(`.react-flow__node[data-id="${id}"]`);
  const handle = (id, col, side) => node(id).locator(`[data-handleid="${col}:${side}"]`);
  await node("orders").waitFor();
  await page.waitForTimeout(600);


  const badge = page.getByRole("button", { name: /^检测结果：/ });
  await page.waitForFunction(() =>
    document.querySelector('[aria-label^="检测结果：1 个错误，1 个警告"]'),
  );
  await shot(page, "10-overview");


  const panel = page.locator('[data-workspace-panel="resources"]');
  assert.equal(await panel.getByText("估值 · 成员集 0").count(), 0, "没挂的数据集不该摊在左栏");
  assert.ok(await panel.getByRole("button", { name: /从模型移除数据集 销售数据集/ }).isDisabled());
  await panel.getByRole("button", { name: "添加数据集" }).click();
  await page.getByRole("option", { name: /估值 · 成员集 0/ }).click();
  await panel.getByRole("button", { name: "估值 · 成员集 0 r1", exact: true }).waitFor();
  assert.equal(await panel.getByText("估值 · 成员集 1").count(), 0, "只挂用户选的那一个");
  await panel.getByRole("button", { name: /从模型移除数据集 估值 · 成员集 0/ }).click();
  await panel
    .getByRole("button", { name: "估值 · 成员集 0 r1", exact: true })
    .waitFor({ state: "detached" });



  assert.equal(
    await node("orders")
      .getByRole("button", { name: /其余 \d+ 列/ })
      .count(),
    0,
  );
  await drag(
    page,
    handle("orders", "customer_id", "right"),
    handle("customers", "customer_id", "left"),
  );
  const edge = page.locator(".react-flow__edge").first();
  await edge.waitFor();
  assert.match(await page.locator(".react-flow__edgelabel-renderer").innerText(), /N:1/);
  assert.ok(await edge.locator("path[marker-end]").count(), "关联线要有箭头");
  await page.getByText("基数（从 订单 读）").waitFor();

  for (const cube of ["orders", "customers"])
    await node(cube).locator("[data-highlighted]", { hasText: "customer_id" }).waitFor();
  await page.getByText("推荐").waitFor();
  await shot(page, "11-join-inspector");


  await drag(page, handle("orders", "order_id", "right"), handle("orders", "customer_id", "left"));
  await page.getByRole("alertdialog").getByText("不能自己关联自己").waitFor();
  await page.getByRole("button", { name: "取消" }).click();


  await badge.click();
  await page.getByRole("button", { name: /customers 不在任何视图里/ }).click();
  await page.getByRole("tab", { name: /维度/ }).waitFor();

  const inspector = page.locator('[data-slot="table-page"]');
  await page
    .locator('section[aria-label="模型中的表"] button[aria-current="true"]', {
      hasText: "customers",
    })
    .waitFor();



  await page
    .locator('section[aria-label="模型中的表"]')
    .getByRole("button", { name: /^订单/ })
    .click();
  await page.getByRole("tab", { name: /度量/ }).click();
  await inspector.getByText("线上订单数").first().waitFor();
  await inspector.getByText("由 rows_online 算出").waitFor();
  assert.match(await page.getByRole("tab", { name: /度量/ }).innerText(), /2\+1/);
  assert.equal(await inspector.locator("tr[data-member]").count(), 2, "中间量默认收起");
  await page.getByRole("button", { name: /不公开的度量（1）/ }).click();
  await page.getByText(/计数 · channel = 'online'/).waitFor();


  await page.getByRole("button", { name: "新建视图" }).click();
  const dialog = page.getByRole("dialog", { name: "新建视图" });
  await dialog.getByLabel("显示名").fill("销售明细");

  const roots = dialog.getByRole("list", { name: "根表" });

  for (const box of await roots.getByRole("checkbox").all())
    if ((await box.getAttribute("aria-checked")) === "true") await box.click();
  await dialog.getByText("至少勾选一张根表。").waitFor();
  assert.equal(await dialog.getByText(/模型里还没有表/).count(), 0);

  const ordersRow = roots
    .getByRole("listitem")
    .filter({ hasText: /orders/ })
    .first();
  await ordersRow.locator("label").click();
  assert.equal(
    await ordersRow.getByRole("checkbox").getAttribute("aria-checked"),
    "true",
    "点整行都能勾选根表",
  );
  await dialog.getByRole("button", { name: /创建/ }).click();

  await page.getByRole("region", { name: "成员" }).waitFor();
  assert.equal(await page.getByRole("tab", { name: "试查询" }).count(), 1, "只剩工具栏的试查询");

  await page.getByRole("button", { name: "展开 orders.customers" }).click();
  await page.locator('[data-view-member="orders.customers|region"]').click();
  await shot(page, "12-view-editor");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes("已保存到草稿"));
  const saved = state.puts.at(-1);
  const view = saved.native.views[0];
  assert.equal(view.name, "orders_view");
  assert.ok(
    view.cubes.some(
      (p) => p.join_path === "orders.customers" && JSON.stringify(p.includes).includes("region"),
    ),
    "路径树勾选要写成 join_path + includes",
  );
  assert.ok(!JSON.stringify(view).includes('"*"'), "视图永不写 *");
  const savedJoin = saved.native.cubes.find((c) => c.name === "orders").joins[0];
  assert.deepEqual(
    [savedJoin.name, savedJoin.relationship, savedJoin.sql],
    ["customers", "many_to_one", '{CUBE}."customer_id" = {customers}."customer_id"'],
  );


  await page.getByRole("tab", { name: "代码" }).click();
  const editor = page.locator(".cm-content");
  await editor.waitFor();
  const setText = async (text) => {
    await editor.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(text);
  };
  const withGhost = structuredClone(saved.native);
  withGhost.cubes.push({ name: "ghost", dimensions: [], measures: [] });
  await setText(yaml.dump(withGhost));
  await page.getByText("有未应用的代码修改").waitFor();
  await page.getByRole("button", { name: "应用", exact: true }).click();
  await page.getByText(/ghost 没有数据绑定/).waitFor();
  const retitled = structuredClone(saved.native);
  retitled.cubes[0].title = "订单明细";
  await setText(yaml.dump(retitled));
  await page.getByRole("button", { name: "应用", exact: true }).click();
  await page.getByRole("tab", { name: "画布" }).click();
  await node("orders").getByText("订单明细").waitFor();



  await page.locator('[data-slot="model-crumbs"]').getByRole("button", { name: "关系图" }).click();
  await page.locator('[data-slot="view-columns"]').waitFor({ state: "detached" });
  const before = await node("orders").boundingBox();
  await page.mouse.move(before.x + 90, before.y + 20);
  await page.mouse.down();
  const samples = [];
  for (let step = 1; step <= 8; step++) {
    await page.mouse.move(before.x + 90 + (70 * step) / 8, before.y + 20 + (25 * step) / 8);
    samples.push((await node("orders").boundingBox()).x);
  }
  await page.mouse.up();
  assert.ok(
    samples.every((x, i) => i === 0 || x >= samples[i - 1] - 1),
    "连续拖动时表节点不应回跳",
  );
  assert.ok((await node("orders").boundingBox()).x > before.x + 45, "表节点应跟随鼠标移动");
  await page.getByRole("button", { name: "便签", exact: true }).click();
  const note = node("note:one");
  await note.waitFor();
  await note.getByRole("textbox", { name: "便签内容" }).fill("两人讨论后的记录");
  const savedNote = page.waitForResponse(
    (r) => r.url().endsWith("/notes/one") && r.request().method() === "PUT",
  );
  await note.getByRole("textbox", { name: "便签内容" }).blur();
  await savedNote;
  await page.getByRole("button", { name: "整理节点" }).click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForTimeout(500);
  const arranged = state.puts.at(-1);
  assert.ok(arranged.layout.customers.x > arranged.layout.orders.x, "整理后被关联的表排在右侧");
  assert.equal(arranged.native.cubes[0].title, "订单明细");
  assert.deepEqual(errors, []);
  await context.close();


  const narrow = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1024, height: 800 },
  });
  await installModelFixtures(narrow, "canvas_drag", { issues });
  const small = await narrow.newPage();
  await small.goto(base + "/models/edit?id=canvas_drag", { waitUntil: "networkidle" });

  await small.locator('.react-flow__node[data-id="orders"]').click();
  assert.ok(await small.locator('.react-flow__node[data-id="orders"]').isVisible(), "单击不切栏");
  await small.locator('.react-flow__node[data-id="orders"]').dblclick();
  await small.locator('[data-slot="table-page"]').getByRole("tab", { name: /维度/ }).waitFor();
  await narrow.close();


  const imported = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  const importedState = await installModelFixtures(imported, "canvas_drag", {
    issues,
    mutate: (draft) => {
      draft.native.cubes.push({ name: "ghost", dimensions: [], measures: [] });
      draft.bindings.ghost = { collection_id: "col_gone", definition_revision: 1, table_id: "t" };
    },
  });
  const importedPage = await imported.newPage();
  await importedPage.goto(base + "/models/edit?id=canvas_drag", { waitUntil: "networkidle" });


  await importedPage.locator("code", { hasText: "col_gone" }).first().waitFor();
  await importedPage.getByText(/这些数据集还没部署上线/).waitFor();
  await imported.close();


  const twoWay = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
  });
  await installModelFixtures(twoWay, "canvas_drag", {
    issues,
    mutate: (draft) => {
      const cube = (name) => draft.native.cubes.find((c) => c.name === name);
      cube("orders").joins = [
        {
          name: "customers",
          relationship: "many_to_one",
          sql: '{CUBE}."customer_id" = {customers}."customer_id"',
        },
      ];
      cube("customers").joins = [
        {
          name: "orders",
          relationship: "one_to_many",
          sql: '{CUBE}."customer_id" = {orders}."customer_id"',
        },
      ];
    },
  });
  const twoWayPage = await twoWay.newPage();
  await twoWayPage.goto(base + "/models/edit?id=canvas_drag", { waitUntil: "networkidle" });
  const lines = twoWayPage.locator(".react-flow__edge");
  await lines.first().waitFor();
  assert.equal(await lines.count(), 1, "正反两条并成一条线");
  assert.ok(await lines.first().locator("path[marker-start]").count(), "两头都有箭头");
  assert.match(
    await twoWayPage.locator(".react-flow__edgelabel-renderer").innerText(),
    /N:1 · 双向/,
  );
  await twoWay.close();


  if (shots) {
    const dark = await browser.newContext({
      locale: "zh-CN",
      viewport: { width: 1440, height: 900 },
    });
    await dark.addInitScript(() => localStorage.setItem("shuzi.color-mode", "dark"));
    await installModelFixtures(dark, "canvas_drag", { issues });
    const darkPage = await dark.newPage();
    await darkPage.goto(base + "/models/edit?id=canvas_drag", { waitUntil: "networkidle" });
    await darkPage.locator('.react-flow__node[data-id="orders"]').click();
    await darkPage.waitForTimeout(600);
    await shot(darkPage, "13-dark");
    await dark.close();
  }
  console.log(
    "语义模型连线建关联、自关联拦截、问题定位、视图路径树、代码模式、窄屏、拖动与便签通过",
  );
} finally {
  await browser.close();
}
