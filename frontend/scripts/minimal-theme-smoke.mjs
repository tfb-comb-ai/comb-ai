
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const out = process.env.SHOT_OUT ?? "../screenshots/minimal-checks";
const locales = ["zh-CN", "en", "de", "ja", "ko", "fr", "es", "pt-BR"];
const errors = [];
const results = [];
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
try {
  for (const locale of locales) {
    const context = await browser.newContext({ locale, viewport: { width: 390, height: 844 } });
    await installVisualFixtures(context);
    await context.route("**/api/v1/users/me/preferences", (route) =>
      route.fulfill({ json: { locale } }),
    );
    await context.addInitScript(() => localStorage.setItem("shuzi.design-theme", "minimal"));
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    const labels = JSON.parse(
      await readFile(new URL(`../i18n/locales/${locale}/host.json`, import.meta.url)),
    );
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${base}/workflows/edit?id=visual`, { waitUntil: "networkidle" });
      await page.waitForFunction((language) => document.documentElement.lang === language, locale);
      const buttons = page.locator(".workflow-actions").getByRole("button");
      assert.ok((await buttons.count()) >= 6);
      for (const button of await buttons.all()) {
        const bounds = await button.boundingBox();
        assert.ok(
          bounds && bounds.x >= -1 && bounds.x + bounds.width <= width + 1,
          `${locale} ${width}: 操作按钮被裁切 ${await button.innerText()}`,
        );
        if (await button.isEnabled()) {
          const hit = await button.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return element.contains(
              document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
            );
          });
          assert.ok(hit, `${locale} ${width}: 操作按钮被其他层遮挡`);
        }
      }
      const publish = page.getByRole("button", { name: labels.m_b61f333b91b2, exact: true });
      await publish.click();
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.activeElement?.matches(".workflow-actions button"));
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      await page.screenshot({ path: `${out}/workflow-${locale}-${width}.png` });
      results.push({ locale, width, route: "workflow", passed: true });
    }
    await context.close();
  }
  const context = await browser.newContext({ locale: "zh-CN" });
  await installVisualFixtures(context);
  await context.addInitScript(() => localStorage.setItem("shuzi.design-theme", "minimal"));
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  for (const mode of ["light", "dark"])
    for (const width of [1440, 834, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${base}/login`, { waitUntil: "networkidle" });
      await page.evaluate(
        (dark) => document.documentElement.classList.toggle("dark", dark),
        mode === "dark",
      );
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2),
        `login ${mode} ${width}: 整页溢出`,
      );
      const appearance = page.getByRole("button", { name: "外观", exact: true });
      const bounds = await appearance.boundingBox();
      assert.ok(
        bounds && bounds.x + bounds.width <= width + 1,
        `login ${mode} ${width}: 外观按钮越界`,
      );
      results.push({ mode, width, route: "login", passed: true });
    }
  const palettes = {
    default: ["#473982", "#f5c0c0"],
    azure: ["#1f5bb8", "#8abbff"],
    jade: ["#17775f", "#43d59d"],
    amber: ["#965800", "#f0b54a"],
    plum: ["#5b3fd0", "#b9a8ff"],
    crimson: ["#b3262f", "#f5a0a8"],
  };
  for (const [preset, colors] of Object.entries(palettes))
    for (let dark = 0; dark < 2; dark++) {
      const primary = await page.evaluate(
        ({ preset, dark }) => {
          const root = document.documentElement;
          root.dataset.preset = preset;
          root.classList.toggle("dark", !!dark);
          return getComputedStyle(root).getPropertyValue("--primary").trim();
        },
        { preset, dark },
      );
      assert.equal(primary, colors[dark], `简约配色未生效 ${preset} ${dark}`);
      results.push({ preset, dark: !!dark, route: "palette", passed: true });
    }
  await context.close();
  assert.deepEqual(errors, []);
  console.log(
    `PASS ${results.length} scenarios: 8-language mobile toolbar hit targets and focus; login boundaries; 12 palettes`,
  );
} finally {
  await browser.close();
  await writeFile(`${out}/report.json`, JSON.stringify({ errors, results }, null, 2));
}
