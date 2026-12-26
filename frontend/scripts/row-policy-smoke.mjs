













import assert from "node:assert/strict";
import { chromium } from "playwright";
import { loginRealStack, signInContext } from "./real-stack-auth.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = process.env.API_BASE || "http://127.0.0.1:8000";
const shots = process.env.SHOT_DIR;
const { tokens } = await loginRealStack(api);
const request = async (token, method, path, body) => {
  const res = await fetch(`${api}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
};
const call = (method, path, body) => request(tokens.access_token, method, path, body);

const spaces = (await call("GET", "/spaces")).body;
const demo = spaces.find((s) => s.name === "演示 · 资产估值");
assert.ok(demo, "没找到演示空间「演示 · 资产估值」");
const ruleName = `冒烟规则-${Date.now().toString(36)}`;

const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME, args: ["--no-sandbox"] } : {},
);
const context = await browser.newContext({
  viewport: { width: 1500, height: 950 },
  locale: "zh-CN",
});
await signInContext(context, tokens);
await context.addInitScript((id) => localStorage.setItem("shuzi.space", id), demo.id);
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("dialog", (d) => d.accept().catch(() => {}));
const pick = async (combobox, text) => {
  await combobox.click();
  await page.getByRole("option", { name: text }).first().click();
};
const shot = async (name) => shots && (await page.screenshot({ path: `${shots}/${name}.png` }));
const ruleIds = [];
let tempKey = null;

try {


  await page.goto(`${base}/settings?scope=spaces&section=row-policy&targetSpace=${demo.id}`);
  await page.getByRole("button", { name: "新建规则" }).click();
  await page.locator("#rp-name").fill(ruleName);

  const editor = page.locator("[data-row-policy-editor]");
  const boxes = editor.getByRole("combobox");
  await pick(boxes.nth(0), "演示 · 资产主数据");
  await page.waitForTimeout(1500);
  await pick(boxes.nth(1), "portfolio");
  await pick(boxes.nth(3), "sector");
  await shot("rp-editor");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByText(ruleName).first().waitFor({ timeout: 10000 });
  await page
    .getByText(/总行数/)
    .first()
    .waitFor({ timeout: 15000 });
  await shot("rp-report");
  const listed = (await call("GET", `/row-policies?space_id=${demo.id}`)).body;
  const ruleId = listed.find((p) => p.name === ruleName)?.id;
  assert.ok(ruleId, "规则没有保存下来");
  ruleIds.push(ruleId);
  const report = (await call("GET", `/row-policies/${ruleId}/report`)).body;
  assert.equal(report.problem, null);
  assert.ok(
    report.rows > 0 && report.effective_rows === 0,
    "资产表的 portfolio 不是账号：应当一行都不生效",
  );
  assert.ok(await page.getByText("没有生效的行").first().isVisible());


  let keys = (await call("GET", "/row-policies/identity-keys")).body;
  if (!keys.length && process.env.SHUZI_ADMIN_TOKEN) {
    const made = await request(
      process.env.SHUZI_ADMIN_TOKEN,
      "PUT",
      "/admin/identity-keys/default/smoke_key",
      { name: "冒烟键", is_default: false },
    );
    assert.equal(made.status, 200, "建临时权限键失败");
    tempKey = "smoke_key";
    keys = (await call("GET", "/row-policies/identity-keys")).body;
  }
  if (!keys.length) {
    console.log("· 跳过「按权限键建规则」：租户里没有权限键，也没给 SHUZI_ADMIN_TOKEN 去建");
  } else {
    const key = keys[0];
    const keyed = `${ruleName}-键`;
    await page.reload();
    await page.getByRole("button", { name: "新建规则" }).click();
    await page.locator("#rp-name").fill(keyed);
    const box = page.locator("[data-row-policy-editor]").getByRole("combobox");
    await pick(box.nth(0), "演示 · 资产主数据");
    await page.waitForTimeout(1500);
    await pick(box.nth(1), "portfolio");
    const matchBox = box.nth(2);
    await matchBox.click();

    const optionNames = await page.getByRole("option").allInnerTexts();
    assert.ok(
      optionNames.some((t) => t.startsWith(key.name)),
      `匹配方式里没有权限键「${key.name}」：${optionNames.join(" | ")}`,
    );
    for (const builtin of ["工号", "邮箱", "姓名"])
      assert.ok(
        optionNames.some((t) => t.startsWith(builtin)),
        `缺内置匹配方式 ${builtin}`,
      );
    if (keys.some((k) => k.is_default)) {
      const first = optionNames[0] ?? "";
      assert.ok(first.includes("默认"), `默认键应排第一：${first}`);
    }
    await page.getByRole("option", { name: new RegExp(`^${key.name}`) }).click();
    await pick(box.nth(3), "sector");
    await shot("rp-key-editor");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByText(keyed).first().waitFor({ timeout: 10000 });
    const keyedRule = (await call("GET", `/row-policies?space_id=${demo.id}`)).body.find(
      (p) => p.name === keyed,
    );
    assert.ok(keyedRule, "按权限键建的规则没有保存下来");
    ruleIds.push(keyedRule.id);
    assert.equal(keyedRule.user_match, key.id);

    await page
      .getByText(new RegExp(`（${key.name}）`))
      .first()
      .waitFor();



    const card = page.locator(`[data-row-policy="${keyed}"]`);
    assert.equal(await card.getByText("上传新版本").count(), 0);
    assert.match(
      (await card.getByRole("link", { name: "更新数据" }).getAttribute("href")) ?? "",
      /^\/admin\/datasets\/edit\?id=/,
    );
    await card.getByRole("button", { name: "编辑", exact: true }).click();
    const editor2 = page.locator("[data-row-policy-editor]");
    const changeCall = page.waitForResponse((r) =>
      r.url().includes("/match-change?user_match=code"),
    );
    await pick(editor2.getByRole("combobox").nth(2), "工号");
    assert.equal((await changeCall).status(), 200);
    await editor2.getByText(/换成「工号」后/).waitFor();
    await shot("rp-match-change");
    assert.equal(
      (await call("GET", `/row-policies?space_id=${demo.id}`)).body.find(
        (p) => p.id === keyedRule.id,
      ).user_match,
      key.id,
      "只看对比不该改规则",
    );
    await editor2.getByRole("button", { name: "取消" }).click();
  }

  assert.deepEqual(errors, []);
  console.log("✓ 行权限界面冒烟通过");
} finally {
  await browser.close();
  for (const id of ruleIds) {
    const removed = await call("DELETE", `/row-policies/${id}`);
    console.log(`清理临时规则：HTTP ${removed.status}`);
  }
  if (tempKey) {
    const removed = await request(
      process.env.SHUZI_ADMIN_TOKEN,
      "DELETE",
      `/admin/identity-keys/default/${tempKey}`,
    );
    console.log(`清理临时权限键：HTTP ${removed.status}`);
  }
}
