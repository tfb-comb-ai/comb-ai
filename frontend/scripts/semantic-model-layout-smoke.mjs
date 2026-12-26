import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";



const installModelFixtures = (context, id, { mutate, ...options } = {}) =>
  installFixtures(context, id, {
    ...options,
    mutate: (draft) => {
      draft.space_id = "visual-space";
      mutate?.(draft);
    },
  });
import { installModelFixtures as installFixtures } from "./semantic-model-fixtures.mjs";

const browser = await chromium.launch();
const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
try {
  for (const width of [1440, 1024, 390]) {
    const context = await browser.newContext({ locale: "zh-CN", viewport: { width, height: 844 } });
    await installModelFixtures(context, "layout_model");
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(base + "/models/edit?id=layout_model", { waitUntil: "networkidle" });
    const canvas = page.locator('[data-workspace-panel="canvas"]');
    await canvas.waitFor();
    if (width === 1440) {
      const before = (await canvas.boundingBox()).width;
      assert.ok(before > 600, `桌面画布太窄：${before}px`);


      const header = page.locator("header").filter({ hasText: "保存" });
      assert.equal(await header.getByRole("button", { name: /切换.*面板/ }).count(), 0);
      const leftToggle = canvas.getByRole("button", { name: "切换资源面板" });
      const rightToggle = canvas.getByRole("button", { name: "切换配置面板" });
      const canvasBox = await canvas.boundingBox();
      for (const [toggle, side, icon] of [
        [leftToggle, "left", ".lucide-panel-left"],
        [rightToggle, "right", ".lucide-panel-right"],
      ]) {
        const box = await toggle.boundingBox();
        assert.ok(box.y - canvasBox.y < 12, `${side} 按钮在中间区域顶部：${box.y - canvasBox.y}`);
        const edge =
          side === "left"
            ? box.x - canvasBox.x
            : canvasBox.x + canvasBox.width - (box.x + box.width);
        assert.ok(
          edge >= 0 && edge < 16,
          `${side} 按钮靠${side === "left" ? "左" : "右"}：${edge}`,
        );
        assert.ok(box.width >= 24 && box.height >= 24, `${side} 是个正常大小的按钮`);
        assert.ok(await toggle.locator(icon).isVisible(), `${side} 用原来的图标`);
        assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      }

      const connect = canvas.getByRole("button", { name: "连接" });
      const connectBox = await connect.boundingBox();
      const rightBox = await rightToggle.boundingBox();
      assert.ok(connectBox.y >= rightBox.y + rightBox.height, "「连接」在按钮那一条下面");
      await leftToggle.click();
      await page.waitForFunction(
        (previous) =>
          document.querySelector('[data-workspace-panel="canvas"]').getBoundingClientRect().width >
          previous + 150,
        before,
      );
      const leftClosed = (await canvas.boundingBox()).width;
      assert.ok(leftClosed > before + 150);
      assert.equal(await leftToggle.getAttribute("aria-expanded"), "false");
      await rightToggle.click();
      await page.waitForFunction(
        (previous) =>
          document.querySelector('[data-workspace-panel="canvas"]').getBoundingClientRect().width >
          previous + 200,
        leftClosed,
      );
      const bothClosed = (await canvas.boundingBox()).width;
      assert.ok(bothClosed > leftClosed + 200);
      assert.equal(await rightToggle.getAttribute("aria-expanded"), "false");

      await leftToggle.click();
      await page.waitForFunction(
        (previous) =>
          document.querySelector('[data-workspace-panel="canvas"]').getBoundingClientRect().width <
          previous - 150,
        bothClosed,
      );
      assert.equal(await leftToggle.getAttribute("aria-expanded"), "true");
      await page
        .locator('[data-workspace-panel="resources"]')
        .getByRole("button", { name: "添加数据集" })
        .waitFor();
      await page.setViewportSize({ width: 1024, height: 844 });
      await page.getByRole("button", { name: "配置", exact: true }).click();

      assert.ok(
        await page.locator('[data-slot="field-tree"]').isVisible(),
        "桌面收起面板后缩到窄屏，配置仍须可见",
      );
    } else {
      assert.ok(await page.getByRole("navigation", { name: "工作区视图" }).isVisible());
      assert.ok((await canvas.boundingBox()).width > width * 0.7);
      await page.getByRole("button", { name: "资源", exact: true }).click();
      await page.getByRole("button", { name: "添加数据集" }).waitFor();
      await page.getByRole("button", { name: "配置", exact: true }).click();

      await page.locator('[data-slot="field-tree"]').waitFor();
      await page.getByRole("button", { name: "画布", exact: true }).click();
      await page.getByRole("button", { name: "模型设置" }).click();
      await page.locator("#model-name").fill(`model_${width}`);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      assert.ok(await canvas.isVisible());
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    await context.close();
  }

  const crowded = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 844 },
  });
  await installModelFixtures(crowded, "crowded", { extraCollections: 14, mountExtra: true });
  const page = await crowded.newPage();
  await page.goto(base + "/models/edit?id=crowded", { waitUntil: "networkidle" });
  const panel = page.locator('[data-workspace-panel="resources"]');
  await panel.getByRole("button", { name: "估值 · 成员集 13 r1", exact: true }).waitFor();
  await panel.locator('section[aria-label="模型中的表"]').waitFor();

  const { treeBottom, outlineTop } = await page.evaluate(() => {
    const root = document.querySelector('[data-workspace-panel="resources"]');
    const last = [...root.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "估值 · 成员集 13 r1",
    );
    const outline = root.querySelector('section[aria-label="模型中的表"]');
    return {
      treeBottom: last.getBoundingClientRect().bottom,
      outlineTop: outline.getBoundingClientRect().top,
    };
  });
  assert.ok(outlineTop >= treeBottom, `大纲（y=${outlineTop}）压在数据集树（底 ${treeBottom}）上`);
  await crowded.close();
  console.log("语义模型桌面、1024px 与手机画布布局及面板切换通过");
} finally {
  await browser.close();
}
