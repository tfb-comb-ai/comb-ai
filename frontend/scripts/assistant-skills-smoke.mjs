







import assert from "node:assert/strict";
import { chromium } from "playwright";

import { captureDownloadUploads } from "./download-center-capture.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const now = () => new Date().toISOString();
const GLOSSARY = `---
name: valuation-glossary
description: 解释估值口径
---
# 估值口径
账面价值是账上的价值。
`;


const until = async (check, what) => {
  const end = Date.now() + 10_000;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};


const calls = [];
let skills = [];

let memories = { general: null, work: [], enabled: true, notice: null };
const memoryOut = (fields) => ({
  id: crypto.randomUUID(),
  kind: "work",
  title: "",
  description: "",
  body: "",
  enabled: true,
  version: 1,
  bindings: [],
  use_count: 0,
  last_used_at: null,
  updated_at: now(),
  source: { via: "settings", actor_id: "u1" },
  ...fields,
});
let nextId = 1;
const parse = (markdown) => {
  const header = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(markdown);
  if (!header) return { error: "缺少头部：文件要以 --- 开头的 YAML 头（name、description）开始" };
  const name = /^name:\s*(.+)$/m.exec(header[1])?.[1]?.trim();
  const description = /^description:\s*(.+)$/m.exec(header[1])?.[1]?.trim();
  if (!name) return { error: "头部缺少 name" };
  if (!description) return { error: "头部缺少 description" };
  return { name, description, body: header[2].trim() };
};
const render = (skill, v) =>
  `---\nname: ${skill.name}\ndescription: ${v.description}\n---\n${v.body}\n`;
const current = (skill) => skill.versions[0];
const summary = (skill) => ({
  id: skill.id,
  scope: skill.scope,
  name: skill.name,
  description: current(skill).description,
  enabled: skill.enabled,
  version: current(skill).version,
  updated_at: now(),
});
const detail = (skill) => ({
  ...summary(skill),
  body: current(skill).body,
  markdown: render(skill, current(skill)),
  note: current(skill).note,
  created_by: "visual-review",
});
const addVersion = (skill, parsed, note) =>
  skill.versions.unshift({
    version: skill.versions.length + 1,
    description: parsed.description,
    body: parsed.body,
    note,
    created_at: now(),
    created_by: "visual-review",
  });

const makeContext = async (browser, role) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  if (role !== "admin")
    await context.route("**/api/v1/auth/me", (route) =>
      route.fulfill({ json: { actor_id: "u1", display_name: "张三", actor_type: "user", role } }),
    );
  await context.route("**/api/v1/admin/ai-provider", (route) =>
    route.fulfill({
      json: {
        base_url: "",
        model: "",
        has_key: false,
        max_steps: 6,
        context_window: 128000,
        daily_token_quota: null,
      },
    }),
  );
  await context.route("**/api/v1/assistant/sessions**", (route) => route.fulfill({ json: [] }));
  await context.route("**/api/v1/assistant/memories**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/assistant/memories", "");
    const method = request.method();
    if (path === "" && method === "GET") return route.fulfill({ json: memories });
    if (path === "/general" && method === "PUT") {
      const body = request.postDataJSON();
      calls.push(["PUT general", body]);
      const general = memoryOut({
        kind: "general",
        body: body.body,
        version: (memories.general?.version ?? 0) + 1,
      });
      memories = { ...memories, general };
      return route.fulfill({ json: general });
    }
    if (path === "" && method === "POST") {
      const body = request.postDataJSON();
      calls.push(["POST memory", body]);
      const note = memoryOut({ ...body });
      delete note.note;
      memories = { ...memories, work: [...memories.work, note] };
      return route.fulfill({ status: 201, json: note });
    }
    return route.fulfill({ status: 404, json: { error: { message: `未桩：${method} ${path}` } } });
  });
  await context.route("**/api/v1/assistant/config/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1/assistant/config", "");
    const method = request.method();
    if (path === "/skills" && method === "GET") {
      const scope = url.searchParams.get("scope");
      calls.push(["GET skills", scope]);
      return route.fulfill({ json: skills.filter((s) => s.scope === scope).map(summary) });
    }
    if (path === "/skills" && method === "POST") {
      const body = request.postDataJSON();
      calls.push(["POST skill", body]);
      const parsed = parse(body.markdown);
      if (parsed.error)
        return route.fulfill({
          status: 422,
          json: { error: { code: "INVALID_SKILL", message: parsed.error } },
        });
      const skill = {
        id: `s${nextId++}`,
        scope: body.scope,
        name: parsed.name,
        enabled: false,
        versions: [],
      };
      addVersion(skill, parsed, body.note);
      skills.push(skill);
      return route.fulfill({ status: 201, json: summary(skill) });
    }
    const match = /^\/skills\/([^/]+)(\/.*)?$/.exec(path);
    const skill = match && skills.find((s) => s.id === match[1]);
    if (match && skill) {
      const rest = match[2] ?? "";
      if (rest === "" && method === "GET") return route.fulfill({ json: detail(skill) });
      if (rest === "" && method === "PUT") {
        const body = request.postDataJSON();
        calls.push(["PUT skill", body]);
        const parsed = parse(body.markdown);
        if (parsed.error)
          return route.fulfill({
            status: 422,
            json: { error: { code: "INVALID_SKILL", message: parsed.error } },
          });
        addVersion(skill, parsed, body.note);
        return route.fulfill({ json: summary(skill) });
      }
      if (rest === "" && method === "PATCH") {
        const body = request.postDataJSON();
        calls.push(["PATCH skill", body]);
        skill.enabled = body.enabled;
        return route.fulfill({ json: summary(skill) });
      }
      if (rest === "" && method === "DELETE") {
        calls.push(["DELETE skill", skill.id]);
        skills = skills.filter((s) => s !== skill);
        return route.fulfill({ status: 204, body: "" });
      }
      if (rest === "/versions")
        return route.fulfill({
          json: skill.versions.map((v) => ({
            version: v.version,
            description: v.description,
            note: v.note,
            created_by: v.created_by,
            created_at: v.created_at,
          })),
        });
      const versionMatch = /^\/versions\/(\d+)$/.exec(rest);
      if (versionMatch) {
        const v = skill.versions.find((x) => x.version === Number(versionMatch[1]));
        return route.fulfill({ json: { ...v, markdown: render(skill, v) } });
      }
      if (rest === "/rollback") {
        const body = request.postDataJSON();
        calls.push(["POST rollback", body]);
        const old = skill.versions.find((v) => v.version === body.version);
        addVersion(skill, old, body.note);
        return route.fulfill({ json: summary(skill) });
      }
      if (rest === "/export")
        return route.fulfill({
          status: 200,
          headers: { "content-type": "text/markdown; charset=utf-8" },
          body: render(skill, current(skill)),
        });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
  return context;
};

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const problems = [];
const watch = (page) => {
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
};


{
  const context = await makeContext(browser, "admin");
  const nextUpload = await captureDownloadUploads(context);
  const page = await context.newPage();
  watch(page);
  await page.goto(`${base}/settings/ai-provider`, {
    waitUntil: "domcontentloaded",
    timeout: 180_000,
  });
  await page.getByRole("tab", { name: /^(技能|Skills)$/ }).click({ timeout: 120_000 });
  await page.getByText(/暂无技能|No skills yet/).waitFor();


  await page.getByRole("button", { name: /导入技能|Import skill/ }).click();
  const box = page.getByRole("textbox", { name: "SKILL.md" });
  await box.fill("---\nname: valuation-glossary\n---\n没有描述");
  await page.getByRole("button", { name: /^(导入|Import)$/ }).click();
  await page
    .locator('[data-slot="skill-error"]')
    .getByText(/缺少 description/)
    .waitFor();
  assert.equal(skills.length, 0);

  await page.locator('[data-slot="skill-file"]').setInputFiles({
    name: "valuation-glossary.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(GLOSSARY, "utf8"),
  });
  assert.equal(await box.inputValue(), GLOSSARY);
  await page.getByRole("button", { name: /^(导入|Import)$/ }).click();
  await page.locator('[data-skill="valuation-glossary"]').waitFor();
  assert.equal(calls.find((c) => c[0] === "POST skill")[1].scope, "tenant");


  const row = page.locator('[data-skill="valuation-glossary"]');
  await row.getByRole("switch").click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-skill="valuation-glossary"] [role=switch]')
        ?.getAttribute("aria-checked") === "true",
  );
  assert.deepEqual(calls.find((c) => c[0] === "PATCH skill")[1], { enabled: true });


  await row.getByRole("button", { name: /查看全文|View full text/ }).click();
  const editor = page.getByRole("textbox", { name: "SKILL.md" });
  await editor.waitFor();
  await page.waitForFunction(() =>
    document.querySelector('textarea[aria-label="SKILL.md"]')?.value.includes("账面价值"),
  );
  await editor.fill(
    GLOSSARY.replace("账面价值是账上的价值。", "账面价值是账上的价值。\n公允价值是市场价。"),
  );
  await page.locator('[data-slot="diff-view"] [data-kind="add"]').first().waitFor();
  await page.getByPlaceholder(/这次改了什么|What changed/).fill("补公允价值");
  await page.getByRole("button", { name: /保存为新版本|Save as new version/ }).click();
  await page.locator('[data-slot="skill-versions"] li').nth(1).waitFor();
  assert.deepEqual(calls.find((c) => c[0] === "PUT skill")[1].note, "补公允价值");
  const versions = page.locator('[data-slot="skill-versions"] li');
  assert.equal(await versions.count(), 2);
  await versions
    .nth(1)
    .getByRole("button", { name: /回滚到此版本|Roll back to this version/ })
    .click();
  await page.getByRole("button", { name: /^(回滚|Roll back)$/ }).click();
  await versions.nth(2).waitFor();
  assert.equal(calls.find((c) => c[0] === "POST rollback")[1].version, 1);
  await page.keyboard.press("Escape");


  const upload = nextUpload();
  await row.getByRole("button", { name: /^(导出|Export)：/ }).click();
  const exported = await upload;
  assert.equal(exported.title, "valuation-glossary.md");
  assert.equal(exported.text, GLOSSARY, "回滚后导出的是第 1 版的内容，格式与导入的一致");


  await row.getByRole("button", { name: /^(删除|Delete)：/ }).click();
  await page.getByRole("button", { name: /^(删除|Delete)$/ }).click();
  await page.getByText(/暂无技能|No skills yet/).waitFor();
  assert.ok(calls.some((c) => c[0] === "DELETE skill"));
  await context.close();
}


{
  calls.length = 0;
  skills = [];
  const context = await makeContext(browser, "viewer");
  const page = await context.newPage();
  watch(page);
  await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.locator('[data-slot="personal-settings-button"]:visible').click({ timeout: 120_000 });
  const dialog = page.getByRole("dialog");
  const prefs = dialog.getByRole("textbox", { name: /通用说明|General instructions/ });
  await prefs.fill("叫我老师，回答简短");
  await dialog
    .locator('[data-slot="general-note"]')
    .getByRole("button", { name: /保存为新版本|Save as new version/ })
    .click();
  const savedPrompt = await until(() => calls.find((c) => c[0] === "PUT general"), "保存通用说明");
  assert.deepEqual(savedPrompt[1], { body: "叫我老师，回答简短", note: "" });
  assert.equal(
    await dialog.getByPlaceholder(/这次改了什么|What changed/).count(),
    0,
    "通用说明不要变更说明",
  );

  await dialog.getByRole("button", { name: /新建工作说明|New work note/ }).click();
  const noteDialog = page.getByRole("dialog").last();
  await noteDialog.getByLabel(/^(标题|Title)$/).fill("销售口径");
  await noteDialog.getByLabel(/^(描述|Description)$/).fill("讲销售口径；问销售额时用");
  await noteDialog.getByLabel(/^(正文|Content)$/).fill("销售额含税");
  await noteDialog.getByRole("button", { name: /保存为新版本|Save as new version/ }).click();
  const created = await until(() => calls.find((c) => c[0] === "POST memory"), "新建工作说明");
  assert.equal(created[1].title, "销售口径");
  assert.equal(created[1].body, "销售额含税");
  await page.locator('[data-memory="销售口径"]').waitFor();

  await dialog.getByRole("tab", { name: /个人技能|My skills/ }).click();
  await dialog.getByRole("button", { name: /导入技能|Import skill/ }).click();
  const importDialog = page.getByRole("dialog").last();
  await importDialog
    .getByRole("textbox", { name: "SKILL.md" })
    .fill(GLOSSARY.replace("valuation-glossary", "my-notes"));
  await importDialog.getByRole("button", { name: /^(导入|Import)$/ }).click();
  await page.locator('[data-skill="my-notes"]').waitFor();
  assert.equal(calls.find((c) => c[0] === "POST skill")[1].scope, "user");
  assert.ok(
    calls.filter((c) => c[0] === "GET skills").every((c) => c[1] === "user"),
    "普通用户不请求租户技能",
  );

  await page.keyboard.press("Escape");
  await page.locator('[data-slot="personal-settings-button"]:visible').click();
  await page
    .getByRole("dialog")
    .getByRole("textbox", { name: /通用说明|General instructions/ })
    .waitFor();
  await page.waitForFunction(
    () => document.querySelector("[role=dialog] textarea")?.value === "叫我老师，回答简短",
  );
  await context.close();
}

await browser.close();
const blocking = problems.filter((p) => !/Failed to load resource|favicon|422/i.test(p));
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
console.log("✅ assistant-skills-smoke 通过");
