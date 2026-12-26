
import { chromium, webkit } from "playwright";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { installVisualFixtures } from "./visual-fixtures.mjs";
const BASE = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const OUT = resolve(process.env.SHOT_OUT ?? "../screenshots");
const fixtures = process.env.SHOT_FIXTURES === "1";
const engine = process.env.SHOT_BROWSER === "webkit" ? webkit : chromium;
const pages = readdirSync(resolve("app"), { recursive: true })
  .filter((p) => p.endsWith("page.tsx"))
  .map((p) => "/" + p.replace(/\(app\)\//g, "").replace(/\/?page.tsx$/, ""))
  .sort();
const variants = process.env.SHOT_VARIANTS
  ? process.env.SHOT_VARIANTS.split(",")
  : process.env.SHOT_MATRIX === "full"
    ? [
        "minimal-light",
        "minimal-dark",
        "apple-light",
        "apple-dark",
        "classic-light",
        "classic-dark",
      ]
    : ["minimal-light"];
for (const variant of variants)
  if (!/^(minimal|apple|classic)-(light|dark)$/.test(variant))
    throw new Error(`无效的截图外观：${variant}`);
const sizes = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 834, height: 1112 },
  mobile: { width: 390, height: 844 },
};
mkdirSync(OUT, { recursive: true });
const browser = await engine.launch();
const report = [];
try {
  for (const variant of variants)
    for (const [device, viewport] of Object.entries(sizes)) {
      const context = await browser.newContext({
        viewport,
        locale: "zh-CN",
        hasTouch: device !== "desktop",
        isMobile: device === "mobile",
      });
      if (fixtures) await installVisualFixtures(context);
      const [theme, mode] = variant.split("-");
      await context.addInitScript(
        ({ theme, mode, token }) => {
          localStorage.setItem("shuzi.design-theme", theme);
          localStorage.setItem("shuzi.color-mode", mode);
          if (token) localStorage.setItem("shuzi.access_token", token);
        },
        { theme, mode, token: process.env.SHOT_TOKEN },
      );
      const page = await context.newPage();
      let errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("dialog", (d) => d.accept());
      for (const path of pages) {
        errors = [];
        let target = path;
        if (path === "/workflows/edit")
          target += "?id=" + encodeURIComponent(process.env.SHOT_FLOW_ID ?? "visual");
        await page.goto(BASE + target, { waitUntil: "networkidle" });
        if (path !== "/login" && new URL(page.url()).pathname === "/login")
          throw new Error(`鉴权失败：${path} 被重定向到登录页。提供有效 SHOT_TOKEN。`);
        await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
        await page.screenshot({
          path: resolve(OUT, `${variant}-${device}-${path.replaceAll("/", "_") || "console"}.png`),
          fullPage: true,
        });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth + 2,
        );
        report.push({ variant, device, path, errors: [...errors], overflow });
      }
      await context.close();
    }
} finally {
  await browser.close();
  writeFileSync(
    resolve(OUT, "report.json"),
    JSON.stringify({ fixtures, results: report }, null, 2),
  );
}
const failures = report.filter((r) => r.errors.length || r.overflow);
console.log(JSON.stringify({ screenshots: report.length, failures }, null, 2));
if (failures.length) process.exitCode = 1;
