import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";
const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const browser = await chromium.launch();
const context = await browser.newContext({ locale: "zh-CN" });
await installVisualFixtures(context);
const page = await context.newPage();
try {
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  const contrasts = [];
  for (const theme of ["简约", "苹果", "经典"]) {
    await page.getByRole("button", { name: "外观", exact: true }).click();
    await page.getByRole("radio", { name: theme, exact: true }).click();
    for (const mode of ["浅色", "深色"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      await page.waitForFunction(
        (dark) => document.documentElement.classList.contains("dark") === dark,
        mode === "深色",
      );
      const values = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d");
        const luminance = (token) => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = style.getPropertyValue(token).trim();
          ctx.fillRect(0, 0, 1, 1);
          const rgb = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((x) => {
            x /= 255;
            return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          });
          return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
        };
        return [
          ["--foreground", "--background"],
          ["--muted-foreground", "--background"],
          ["--primary-foreground", "--primary"],
          ["--popover-foreground", "--popover"],
        ].map(([a, b]) => {
          const x = luminance(a),
            y = luminance(b);
          return { pair: a + " / " + b, ratio: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) };
        });
      });
      for (const value of values)
        assert.ok(value.ratio >= 4.5, `${theme} ${mode} ${value.pair}: ${value.ratio}`);
      contrasts.push({ theme, mode, values });
    }
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.textContent?.includes("外观"));
  }
  await page.getByRole("button", { name: "外观", exact: true }).click();
  const dialogContent = page.getByRole("dialog");
  await dialogContent.waitFor({ state: "visible" });
  const scaleOf = (matrix) => {
    if (matrix === "none") return 1;
    const values = matrix
      .match(/matrix\(([^)]+)\)/)?.[1]
      .split(", ")
      .map(Number);
    return values ? values[0] : 1;
  };
  const normalTransform = await dialogContent.evaluate((el) => getComputedStyle(el).transform);
  assert.notEqual(
    scaleOf(normalTransform),
    1,
    `正常模式下弹窗打开瞬间应该处于缩放动效中途，实际 transform=${normalTransform}`,
  );
  await page.keyboard.press("Escape");
  await dialogContent.waitFor({ state: "hidden" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const duration = await page
    .getByRole("button", { name: "外观", exact: true })
    .evaluate((el) => getComputedStyle(el).transitionDuration);
  assert.ok(duration.split(",").every((v) => parseFloat(v) <= 0.001));
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await dialogContent.waitFor({ state: "visible" });
  const reducedTransform = await dialogContent.evaluate((el) => getComputedStyle(el).transform);
  assert.ok(
    Math.abs(scaleOf(reducedTransform) - 1) < 0.01,
    `reduced-motion 下弹窗不应该有缩放动效，实际 transform=${reducedTransform}`,
  );
  await page.keyboard.press("Escape");
  console.log(
    JSON.stringify(
      { result: "PASS", checks: "主题文字对比度、对话框键盘关闭与焦点返回、减少动态", contrasts },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
