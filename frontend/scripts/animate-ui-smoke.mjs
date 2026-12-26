







import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

import { installModelFixtures } from "./semantic-model-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR ?? "/tmp/animate-ui";
mkdirSync(shots, { recursive: true });

const SETTLE = 1200;
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});

const space = "visual-space";
const tables = Array.from({ length: 12 }, (_, i) => ({
  id: `fixture_table_${i}`,
  name: `销售明细 ${i + 1}`,
  columns: [{ column: "id", type: "string", nullable: false }],
  primary_key: ["id"],
  space_id: space,
  folder_id: null,
}));
const collection = {
  draft: { id: "fixture_collection", name: "销售数据集", folder_id: null, space_id: space },
  draft_revision: 1,
  published_revision: null,
};

async function factoryRoutes(context) {
  await installVisualFixtures(context);
  await context.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
    const reply = (body) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/datasets") return reply(tables);
    if (path === "/dataset-collections") return reply([collection]);
    if (
      [
        "/dataset-collections/status",
        "/dataset-collections/binding-candidates",
        "/semantic-models",
        "/data-factory/metadata",
        `/spaces/${space}/files/folders`,
      ].includes(path)
    )
      return reply([]);
    if (path === `/spaces/${space}/resources`) {
      const entry = (kind, { id, name }) => ({
        kind,
        id,
        name,
        space_id: space,
        parent_kind: null,
        parent_id: null,
        inherit: true,
        permissions: ["view", "use", "preview", "edit", "delete", "publish", "export", "manage"],
        platform_required_actions: [],
        shared: false,
        source_space_id: null,
      });
      return reply({
        items: [...tables.map((t) => entry("table", t)), entry("collection", collection.draft)],
        counts: { table: tables.length, collection: 1 },
      });
    }
    return route.fallback();
  });
}


async function slidePositions(page, group, click) {
  await group.evaluate((el) => {
    window.__positions = new Set();
    const until = performance.now() + 1000;
    const tick = () => {
      const slider = el.querySelector('[data-slot="motion-highlight"]');
      if (slider) window.__positions.add(Math.round(slider.getBoundingClientRect().left));
      if (performance.now() < until) requestAnimationFrame(tick);
    };
    tick();
  });
  await click();
  await page.waitForTimeout(SETTLE);
  return page.evaluate(() => window.__positions.size);
}


const sliderOnSelected = (group) =>
  group.evaluate((el) => {
    const sliders = el.querySelectorAll('[data-slot="motion-highlight"]');
    const item = el.querySelector('[aria-selected="true"], [aria-checked="true"]');
    if (sliders.length !== 1 || !item) return false;
    const a = sliders[0].getBoundingClientRect();
    const b = item.getBoundingClientRect();
    return (
      Math.abs(a.left - b.left) <= 2 &&
      Math.abs(a.right - b.right) <= 2 &&
      getComputedStyle(sliders[0]).opacity === "1"
    );
  });


const shownNumber = (number) =>
  number.evaluate((el) => {
    const middle = (node) => {
      const r = node.getBoundingClientRect();
      return r.top + r.height / 2;
    };
    return Number(
      [...el.querySelectorAll('[data-slot="sliding-number-roller"]')]
        .map((roller) => {
          const digits = [...roller.querySelectorAll('[data-slot="sliding-number-display"]')];
          const distance = (d) => Math.abs(middle(d) - middle(roller));
          return digits.sort((a, b) => distance(a) - distance(b))[0]?.textContent ?? "?";
        })
        .join(""),
    );
  });

async function shot(page, locator, name) {
  const box = await locator.boundingBox();
  const { width, height } = page.viewportSize();
  const x = Math.max(0, box.x - 24);
  const y = Math.max(0, box.y - 24);
  await page.screenshot({
    path: `${shots}/${name}.png`,
    clip: {
      x,
      y,
      width: Math.min(width, box.x + box.width + 24) - x,
      height: Math.min(height, box.y + box.height + 24) - y,
    },
  });
}

async function open(scheme, routes, path) {

  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: scheme,
    reducedMotion: "no-preference",
  });
  await routes(context);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {

    if (
      message.type() === "error" &&
      /React|Unknown event handler|Maximum update/.test(message.text())
    )
      errors.push(message.text());
  });
  await page.goto(base + path, { waitUntil: "networkidle" });
  return { context, page, errors };
}

async function factory(scheme) {
  const { context, page, errors } = await open(scheme, factoryRoutes, "/data-factory?kind=table");
  const files = page.getByRole("main", { name: "数据工厂文件" });
  await files.getByRole("button", { name: "销售明细 1", exact: true }).waitFor({ timeout: 60_000 });
  const dark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  check(dark === (scheme === "dark"), `${scheme}：页面用的是这套明暗`);


  const number = page.locator('[data-slot="workspace-statusbar"] [data-slot="sliding-number"]');
  const rows = files.locator("tbody tr");
  await page.waitForTimeout(SETTLE);
  const before = await shownNumber(number);
  check(before === (await rows.count()), `${scheme}：滚动数字显示 ${before}，等于列表行数`);
  await shot(page, page.locator('[data-slot="workspace-statusbar"]'), `${scheme}-rolling-number`);


  const boxes = files.locator('tbody [role="checkbox"]');
  await boxes.first().click();
  await page.waitForTimeout(SETTLE);
  check(
    (await boxes.first().getAttribute("data-state")) === "checked" &&
      (await boxes.first().locator('[data-slot="checkbox-indicator"]').isVisible()) &&
      (await boxes.nth(1).getAttribute("data-state")) === "unchecked",
    `${scheme}：勾选框只勾上点的那一行，对勾看得见`,
  );
  await shot(page, files, `${scheme}-checkbox`);
  await files.locator('thead [role="checkbox"]').click();
  await page.waitForTimeout(300);
  check(
    (await files.locator('tbody [role="checkbox"][data-state="checked"]').count()) ===
      (await boxes.count()),
    `${scheme}：表头勾选框全选`,
  );
  await files.locator('thead [role="checkbox"]').click();


  const tabs = page.getByRole("tablist", { name: "数据工厂工作区" });
  check(await sliderOnSelected(tabs), `${scheme}：打开时页签滑块在选中的页签上`);
  const tab = tabs.getByRole("tab", { name: "数据集", exact: true });
  const tabSteps = await slidePositions(page, tabs, () => tab.click());
  check((await tab.getAttribute("aria-selected")) === "true", `${scheme}：页签切过去了`);
  check(await sliderOnSelected(tabs), `${scheme}：页签滑块停在新页签上`);
  check(tabSteps > 2, `${scheme}：页签滑块是滑过去的（途中 ${tabSteps} 个位置）`);
  await shot(page, tabs, `${scheme}-tabs`);
  const after = await shownNumber(number);
  check(
    after !== before && after === (await rows.count()),
    `${scheme}：换页签后滚动数字 ${before} → ${after}，等于列表行数`,
  );


  const card = page.getByRole("radio", { name: "卡片视图", exact: true });
  const toggle = page.locator('[data-slot="toggle-group"]').filter({ has: card });
  const toggleSteps = await slidePositions(page, toggle, () => card.click());
  check((await card.getAttribute("aria-checked")) === "true", `${scheme}：分段切换切过去了`);
  check(await sliderOnSelected(toggle), `${scheme}：分段切换的滑块停在卡片视图上`);
  check(toggleSteps > 2, `${scheme}：分段切换是滑过去的（途中 ${toggleSteps} 个位置）`);
  await shot(page, toggle, `${scheme}-toggle-group`);

  check(!errors.length, `${scheme}：数据工厂没有页面报错 ${errors.join("\n")}`);
  await context.close();
}

async function modelSwitch(scheme) {
  const id = "animate_ui_smoke";
  const { context, page, errors } = await open(
    scheme,
    (ctx) =>
      installModelFixtures(ctx, id, {
        mutate: (draft) => {
          draft.space_id = space;
          draft.native.views = [
            { name: "sales", cubes: [{ join_path: "orders", includes: ["channel"] }] },
          ];
        },
      }),
    `/models/edit?id=${id}`,
  );
  await page
    .locator('section[aria-label="视图"]')
    .getByRole("button", { name: "编辑 sales" })
    .click({ timeout: 60_000 });
  const settings = page.getByRole("dialog", { name: "视图设置" });
  const control = settings.locator("#view-editor-public");
  await control.waitFor();
  await page.waitForTimeout(SETTLE);

  const thumbRight = () =>
    control.evaluate((el) => {
      const a = el.getBoundingClientRect();
      const b = el.querySelector('[data-slot="switch-thumb"]').getBoundingClientRect();
      return b.left + b.width / 2 > a.left + a.width / 2;
    });
  check(
    (await control.getAttribute("data-state")) === "checked" && (await thumbRight()),
    `${scheme}：开关打开时滑块在右边`,
  );
  await control.click();
  await page.waitForTimeout(SETTLE);
  check(
    (await control.getAttribute("data-state")) === "unchecked" && !(await thumbRight()),
    `${scheme}：点一下关上，滑块到左边`,
  );
  await control.click();
  await page.waitForTimeout(SETTLE);
  check(
    (await control.getAttribute("data-state")) === "checked" && (await thumbRight()),
    `${scheme}：再点一下又打开`,
  );
  await shot(page, settings, `${scheme}-switch`);
  check(!errors.length, `${scheme}：模型编辑页没有页面报错 ${errors.join("\n")}`);
  await context.close();
}

try {
  for (const scheme of ["light", "dark"]) {
    for (const [name, step] of Object.entries({ factory, modelSwitch })) {
      try {
        await step(scheme);
      } catch (error) {
        check(false, `${scheme} / ${name} 走不下去：${error.message}`);
        const page = browser.contexts().at(-1)?.pages()[0];
        await page?.screenshot({ path: `${shots}/${scheme}-${name}-failure.png` }).catch(() => {});
      }
    }
  }
} finally {
  await browser.close();
}
assert.deepEqual(failures, [], "Animate UI 走查有不通过的项");
console.log(`PASS：Animate UI 组件走查，截图在 ${shots}`);
