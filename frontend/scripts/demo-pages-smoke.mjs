







import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";

let SPACES = [];

const browser = await chromium.launch();
const context = await browser.newContext({
  locale: "zh-CN",
  viewport: { width: 1500, height: 1000 },
});
const page = await context.newPage();
page.setDefaultTimeout(120000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

async function api(path) {
  const r = await context.request.get(base + "/api/v1" + path);
  assert.ok(r.ok(), `${path}: ${r.status()} ${await r.text()}`);
  return r.json();
}

async function useSpace(id) {
  await page.goto(base + "/reports");
  await page.evaluate(
    (id) => [localStorage, sessionStorage].forEach((s) => s.setItem("shuzi.space", id)),
    id,
  );
  await page.goto(base + "/reports");
}

try {
  SPACES = (await api("/spaces"))
    .filter((s) => s.kind === "team" && s.name.startsWith("演示 · "))
    .map((s) => [s.id, s.name]);
  assert.ok(SPACES.length >= 10, `演示空间不足 10 个：${SPACES.map((s) => s[1])}`);
  for (const [id, title] of SPACES) {
    await useSpace(id);
    const banner = page.locator('[data-slot="space-readme"]');
    await banner.getByRole("heading", { name: title }).waitFor();

    await banner.locator('a[href^="/reports?file="]').first().click();
    await page.waitForURL(/[?&]file=/);


    const apps = (
      await api(`/spaces/${id}/files?recursive=true&kind=dataapp&limit=200`)
    ).items.filter((item) => item.kind === "dataapp");
    assert.ok(apps.length >= 2, `${title}：HTML 报告不足 2 个`);
    for (const app of apps) {
      await page.goto(`${base}/reports?file=${app.id}`);

      const frame = page.frameLocator("iframe:visible").first();


      await frame.locator("[data-sz]").first().waitFor({ state: "attached" });
      const settled = async () =>
        frame
          .locator("[data-sz]")
          .evaluateAll((els) =>
            els.every((e) => /^(ready|empty|error)$/.test(e.getAttribute("data-sz-state") ?? "")),
          );
      for (let i = 0; i < 60 && !(await settled()); i++) await page.waitForTimeout(1000);
      const states = await frame
        .locator("[data-sz]")
        .evaluateAll((els) =>
          els.map((e) => `${e.getAttribute("data-card")}:${e.getAttribute("data-sz-state")}`),
        );
      const bad = states.filter((s) => !s.endsWith(":ready"));
      assert.deepEqual(bad, [], `${title} / ${app.name} 有图卡没画出来`);

      await page.waitForTimeout(1500);
      for (const card of await frame.locator("[data-card]:not([data-sz])").all()) {
        const id = await card.getAttribute("data-card");
        assert.equal(
          await card.locator(".sz-error, .sz-empty").count(),
          0,
          `${title} / ${app.name} / ${id} 报错或没数`,
        );
        assert.ok(
          (await card.locator("canvas").count()) > 0,
          `${title} / ${app.name} / ${id} 没画出图`,
        );
      }
      assert.deepEqual(
        await frame.locator(".sz-error").allTextContents(),
        [],
        `${title} / ${app.name} 有报错`,
      );
      console.log(`ok ${title} / ${app.name}（${states.length} 张组件图卡）`);
    }
  }


  await page.route("**/code/readme", (route) =>
    route.fulfill({
      json: {
        commit: "a".repeat(40),
        content: '# 说明\n\n<img src="x" onerror="window.__xss=1">\n\n正文',
        truncated: false,
      },
    }),
  );
  await useSpace(SPACES[0][0]);
  const banner = page.locator('[data-slot="space-readme"]');
  await banner.getByRole("heading", { name: "说明" }).waitFor();
  assert.equal(await banner.locator("img").count(), 0);
  assert.equal(await page.evaluate(() => window.__xss), undefined);

  assert.deepEqual(errors, []);
  console.log("demo pages smoke: ok");
} finally {
  await browser.close();
}
