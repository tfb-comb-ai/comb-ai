















import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const repo = fileURLToPath(new URL("../../", import.meta.url));

const user = process.env.SHUZI_USER || "demo_valuation_owner";
const credentials = JSON.parse(
  readFileSync(
    process.env.SHUZI_CREDENTIALS || join(homedir(), ".local/state/shuzi-demo/credentials.json"),
    "utf8",
  ),
);
const account = credentials.accounts.find((a) => a.code === user);
assert.ok(account, `凭据文件里没有账号 ${user}`);
const login = await fetch(`${api}/auth/password`, {
  method: "POST",
  body: new URLSearchParams({ username: account.code, password: account.password }),
});
assert.ok(login.ok, `登录失败：HTTP ${login.status}`);
const tokens = await login.json();
const call = async (root, method, path, body) => {
  const res = await fetch(`${root}${path}`, {
    method,
    headers: { authorization: `Bearer ${tokens.access_token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → HTTP ${res.status}\n${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
};
const me = await call(api, "GET", "/auth/me");

let space = null;
for (const candidate of await call(api, "GET", "/spaces")) {
  if (process.env.SMOKE_SPACE && candidate.id !== process.env.SMOKE_SPACE) continue;
  const repo = await call(api, "GET", `/spaces/${candidate.id}/code`);
  if (repo.apply_ready && ["edit", "review", "admin"].includes(repo.level)) {
    space = candidate;
    break;
  }
}
assert.ok(
  space,
  `${user} 没有能直接应用报表的空间（演示数据里 demo_valuation_owner 的个人空间可以）`,
);


const stamp = Date.now().toString(36);
const PAGE = (extra = "") => `<!doctype html><html><head><meta charset="utf-8"></head>
<body><main style="padding:24px;font-family:sans-serif">
<h1>冒烟 ${stamp}</h1><p class="note">这一段用来测拾取和编辑。</p>
<table><tr><td>华北</td><td>运行时取数</td></tr></table>${extra}
</main></body></html>`;
function seed(title, content, amount) {
  const code = `
import asyncio, json, os, sys, uuid
from datetime import datetime, timezone
sys.path.insert(0, ${JSON.stringify(join(repo, "assistant"))})
from shuzi_assistant.db import Database
from shuzi_assistant.models import QueryRunRow, SessionRow
from shuzi_assistant import store
tenant, user, space, title, content, amount = sys.argv[1:7]
url = [l.split("=", 1)[1].strip() for l in open(${JSON.stringify(join(repo, "backend/.env"))}) if l.startswith("DATABASE_URL=")][0]
async def main():
    db = Database(url)
    async with db.session() as s:
        row = SessionRow(tenant_id=tenant, user_id=user, space_id=space, title=title)
        s.add(row); await s.flush()
        art = await store.create_artifact(s, row.id, "html", title, content)
        if amount:
            s.add(QueryRunRow(session_id=row.id, query_id="smoke-q", request={}, columns=[], row_count=1,
                llm_text=json.dumps({"data": [{"v.amount": amount}]}), executed_at=datetime.now(timezone.utc)))
        print(row.id, art.id)
    await db.dispose()
asyncio.run(main())
`;
  const out = execFileSync(
    join(repo, "assistant/.venv/bin/python"),
    ["-c", code, me.tenant_id, me.actor_id, space.id, title, content, amount ?? ""],
    { encoding: "utf8" },
  ).trim();
  const [sid, aid] = out.split(/\s+/);
  sessions.push(sid);
  return { sid, aid };
}


const sessions = [];
let browser;
const untested = [];
let savedCode = null;
let failed = null;
let page;
try {
  const pageA = seed(`冒烟页面 ${stamp}`, PAGE());
  const pageB = seed(`写死数值 ${stamp}`, PAGE("<p>合计 565,503.71</p>"), "565503.71");
  log("造好了两个对话：", pageA.sid, pageB.sid);
  browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-gpu"],
    ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1680, height: 1000 },
    locale: "zh-CN",
  });
  await context.addInitScript(
    ([access, refresh, spaceId]) => {
      try {
        localStorage.setItem("shuzi.access_token", access);
        localStorage.setItem("shuzi.refresh_token", refresh);
        localStorage.setItem("shuzi.space", spaceId);
      } catch {

      }
    },
    [tokens.access_token, tokens.refresh_token ?? "", space.id],
  );

  const canAsk = (await call(assistant, "GET", "/options")).models.length > 0;
  const liveOpened = async (scope, where) => {
    await scope
      .locator("iframe:visible")
      .contentFrame()
      .getByRole("heading", { name: `冒烟 ${stamp}` })
      .waitFor({ timeout: 120_000 });
    if (canAsk) return scope.locator('[data-slot="live-page"]').waitFor();

    await scope.locator('[data-slot="live-page"]').waitFor({ state: "detached" });
    assert.equal(await scope.locator('[data-tool="pick"]').count(), 0);
    untested.push(`${where}的「请求修改」`);
  };
  page = await context.newPage();
  page.setDefaultTimeout(60_000);


  await page.goto(`${base}/`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const group = page.locator('[data-group="my-artifacts"]');
  await group.waitFor({ timeout: 180_000 });
  const leaf = group.locator(`[data-asset="artifact:${pageA.aid}"]`);
  await leaf.waitFor();
  assert.equal(await leaf.getAttribute("data-session"), pageA.sid);

  const search = page.locator('[data-slot="studio-assets"] input').first();
  await search.fill(`写死数值 ${stamp}`);
  await group.locator(`[data-asset="artifact:${pageB.aid}"]`).waitFor();
  assert.equal(await leaf.count(), 0, "搜索之后不相干的产物应该不在了");
  await search.fill("");
  await shot(page, "1-left-artifacts");
  await leaf.click();
  const toolbar = page.locator('[data-slot="page-toolbar"]');
  await toolbar.waitFor();
  await page.waitForFunction((sid) => location.search.includes(sid), pageA.sid);
  log("① 左侧列出产物，点开切到了那个对话、右侧开了页签");


  const pick = toolbar.locator('[data-tool="pick"]');
  assert.equal(await pick.isDisabled(), false);
  await toolbar.locator('[data-tool="edit"]').click();
  await page.waitForTimeout(1500);
  const frame = page.frameLocator('[data-slot="page-area"] iframe').first();
  await frame.locator("p.note").click();
  await page.waitForTimeout(600);
  await page.keyboard.press("Delete");
  await page.waitForTimeout(200);
  await pick.click();
  await page.waitForTimeout(2500);
  const detailA = await call(assistant, "GET", `/sessions/${pageA.sid}/artifacts/${pageA.aid}`);
  assert.equal(detailA.latest_version, 2, "退出编辑应该把删掉的那段存成第 2 版");
  assert.equal(await pick.getAttribute("aria-pressed"), "true", "存出新版本后拾取被关掉了");
  await page.getByText("选中内容并提出修改要求").waitFor();
  await shot(page, "2-pick-after-edit");
  await page.keyboard.press("Escape");
  log("② 编辑后点「请求修改」，拾取开着");


  const save = page.locator('[data-action="save-page"]');
  await save.waitFor();
  assert.equal((await save.textContent()).trim(), "保存到平台");
  await save.click();
  const dialog = page.locator('[data-save-dialog="page"]');
  await dialog.waitFor();
  await dialog.locator("#save-page-name").fill(`冒烟数据应用 ${stamp}`);
  assert.equal(await dialog.locator("#save-page-code").count(), 0, "编码不给填");
  assert.equal(await dialog.locator('[data-slot="save-page-hardcoded"]').count(), 0);
  await shot(page, "3-save-dialog");
  await dialog.locator('[data-action="save-page-confirm"]').click();
  await page.getByText(`已保存为数据应用「冒烟数据应用 ${stamp}」，已经上线`).waitFor();
  await page.locator('[data-slot="page-saved"]').waitFor();
  await page.waitForFunction(
    () => document.querySelector('[data-action="save-page"]')?.textContent?.trim() === "更新到平台",
  );

  await search.fill(`冒烟数据应用 ${stamp}`);
  const reportLeaf = page.locator('[data-group="space"] [data-asset^="dataapp:"]');
  await reportLeaf.first().waitFor({ timeout: 60_000 });
  const reportKey = await reportLeaf.first().getAttribute("data-asset");
  await page.locator(`[data-group="my-artifacts"] [data-slot="artifact-saved"]`).count();
  await shot(page, "3-saved-left-report");
  await search.fill("");
  const savedMark = (await call(assistant, "GET", `/sessions/${pageA.sid}/artifacts/${pageA.aid}`))
    .saved_to;
  savedCode = savedMark.code;
  assert.match(savedCode, /^app_maoyanshujuyingyong[a-z0-9]*_[a-z0-9]{4}$/);
  assert.equal(savedMark.state, "live");
  log("③ 存成数据应用：", reportKey, "左侧报表里出现，按钮变成「更新到平台」");



  await call(assistant, "POST", `/sessions/${pageA.sid}/artifacts/${pageA.aid}/rollback`, {
    version: 1,
  });
  await page.goto(
    `${base}/?session=${pageA.sid}&open=artifact:${pageA.aid}&tab=artifact:${pageA.aid}`,
  );
  await page.locator('[data-slot="page-saved"][title*="还没更新到平台"]').waitFor();
  await save.click();
  await dialog.waitFor();
  await dialog.locator('[data-action="save-page-confirm"]').click();
  await page
    .getByText(`已更新数据应用「冒烟数据应用 ${stamp}」`)
    .waitFor({ timeout: 30_000 })
    .catch(async (error) => {
      console.log("更新时的提示：", await page.locator("[data-sonner-toast]").allTextContents());
      throw error;
    });
  const liveDoc = await call(
    api,
    "GET",
    `/spaces/${space.id}/code/resources/dataapp/${encodeURIComponent(savedCode)}`,
  );
  assert.match(liveDoc.definition.config.html, /这一段用来测拾取/, "线上应该换成了第 3 版");
  const resources = await call(api, "GET", `/spaces/${space.id}/code/resources`);
  assert.equal(resources.filter((r) => r.code.startsWith(savedCode)).length, 1, "更新不该多出一份");
  log("③ 再点是更新到同一份");


  const openSaved = page.locator('[data-action="open-saved-report"]');
  await openSaved.waitFor();
  await openSaved.click();
  const savedTab = page.locator(`[data-tab="${reportKey}"]`);
  await savedTab.waitFor();
  assert.equal(await savedTab.getAttribute("aria-selected"), "true", "数据应用页签该是当前页签");
  await liveOpened(page.locator(`[data-asset-tab="${reportKey}"]`), "「打开」之后数据应用");
  assert.equal(
    await page.locator(`[data-tab="artifact:${pageA.aid}"]`).count(),
    1,
    "产物页签不该被关掉",
  );
  await shot(page, "3-open-saved-report");
  log("③ 「打开」在工作台开了数据应用页签");


  await page.goto(
    `${base}/?session=${pageB.sid}&open=artifact:${pageB.aid}&tab=artifact:${pageB.aid}`,
  );
  await page.locator('[data-action="save-page"]').click();
  await dialog.waitFor();
  const warn = dialog.locator('[data-slot="save-page-hardcoded"]');
  await warn.waitFor();
  assert.match(await warn.textContent(), /565,503\.71/);
  assert.equal(await dialog.locator('[data-action="save-page-confirm"]').isDisabled(), true);
  await dialog.locator('[data-slot="save-page-ack"]').click();
  await page.waitForFunction(
    () => !document.querySelector('[data-action="save-page-confirm"]')?.hasAttribute("disabled"),
  );
  await shot(page, "4-hardcoded-warning");
  await page.keyboard.press("Escape");
  log("④ 写死的数被标出来，勾了“我知道”才能存");


  const reportId = reportKey.slice("dataapp:".length);
  await page.goto(`${base}/?open=dataapp:${reportId}&tab=dataapp:${reportId}`);
  const inStudio = page.locator(`[data-asset-tab="${reportKey}"]`);
  const tryPick = async (scope) => {
    const livePick = scope.locator('[data-slot="live-page"] [data-tool="pick"]');
    assert.equal(await livePick.getAttribute("aria-disabled"), null);
    await livePick.click();
    await page.getByText("选中内容并提出修改要求").waitFor();
  };
  await liveOpened(inStudio, "工作台页签里数据应用");
  if (canAsk) await tryPick(inStudio);
  await shot(page, canAsk ? "5-studio-dataapp-pick" : "5-studio-dataapp-no-model");
  await page.keyboard.press("Escape");
  await page.goto(`${base}/reports?file=${encodeURIComponent(reportId)}`);
  const inReports = page.locator("body");
  await liveOpened(inReports, "报表页里数据应用");
  if (canAsk) await tryPick(inReports);
  await shot(page, canAsk ? "5-reports-page-pick" : "5-reports-page-no-model");
  log(
    canAsk
      ? "⑤ 工作台页签和报表页里「请求修改」都能用"
      : "⑤ 没有可用的大模型：两处都能打开数据应用，按规则不给「请求修改」",
  );
} catch (error) {
  failed = error;
  if (page) {
    await shot(page, "failed");
    console.log("页面上的提示：", await page.locator("[data-sonner-toast]").allTextContents());
  }
} finally {

  await browser?.close();
  if (process.env.KEEP) {
    log("KEEP=1：留着对话", sessions.join(" "), savedCode ? `和数据应用 ${savedCode}` : "");
  } else {
    for (const sid of sessions)
      await call(assistant, "DELETE", `/sessions/${sid}`).catch((error) =>
        console.warn("收尾没删掉对话", sid, String(error).slice(0, 200)),
      );
  }
  if (savedCode && !process.env.KEEP) {
    try {
      const doc = await call(
        api,
        "GET",
        `/spaces/${space.id}/code/resources/dataapp/${encodeURIComponent(savedCode)}`,
      );
      await call(api, "POST", `/spaces/${space.id}/code/apply`, {
        idempotency_key: `smoke-${stamp}-cleanup`,
        note: "",
        items: [{ kind: "dataapp", code: savedCode, op: "delete", base: doc.files }],
        discard_draft: false,
      });
      log("⑥ 已删掉", savedCode);
    } catch (error) {
      console.warn("收尾没删掉", savedCode, String(error).slice(0, 300));
    }
  }
}
if (failed) throw failed;
for (const what of untested) console.log(`::warning::没测到：${what}（这套环境没有可用的大模型）`);
log(untested.length ? `走到的都通过，有 ${untested.length} 项没测到（见上）` : "全部通过");
