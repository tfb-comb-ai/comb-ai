




















import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = `${process.env.API_BASE || "http://127.0.0.1:8000"}/api/v1`;
const assistant = `${process.env.ASSISTANT_BASE || "http://127.0.0.1:8001"}/api/v1/assistant`;
const shots = process.env.SHOT_DIR || join(process.cwd(), "office-presence-shots");
mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, check, timeout = 60_000, every = 100) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(every);
  }
  throw new Error(`等不到：${what}`);
};
const fixture = (name) =>
  readFileSync(join(process.cwd(), "../assistant/tests/fixtures/office", name));
const assistantDir = resolve(process.cwd(), "..", "assistant");
const dbUrl =
  process.env.ASSISTANT_DATABASE_URL ||
  /^DATABASE_URL=(.+)$/m.exec(
    readFileSync(resolve(process.cwd(), "..", "backend/.env"), "utf8"),
  )?.[1];
assert.ok(dbUrl, "要 ASSISTANT_DATABASE_URL（或 backend/.env 里的 DATABASE_URL）");

const user = process.env.SHUZI_USER || "demo_sales_owner";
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
const auth = { authorization: `Bearer ${tokens.access_token}` };
const call = async (root, method, path, body) => {
  const res = await fetch(`${root}${path}`, {
    method,
    headers:
      body && !(body instanceof FormData) ? { ...auth, "content-type": "application/json" } : auth,
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok)
    throw new Error(`${method} ${path} → HTTP ${res.status}\n${(await res.text()).slice(0, 500)}`);
  if (res.status === 204) return null;
  const type = res.headers.get("content-type") || "";
  return type.includes("json") ? res.json() : new Uint8Array(await res.arrayBuffer());
};

const me = await call(api, "GET", "/auth/me");
const space = (await call(api, "GET", "/spaces")).find((s) => s.kind === "team");
assert.ok(space, "没有团队空间");
const session = await call(assistant, "POST", "/sessions", { space_id: space.id });
const sid = session.id;
const made = [];
const filesBefore = new Set(
  (await call(assistant, "GET", `/files?space_id=${space.id}`)).map((f) => f.id),
);
const form = new FormData();
form.append(
  "meta",
  JSON.stringify({ format: "xlsx", name: "在场.xlsx", title: "在场", session_id: sid }),
);
form.append("file", new Blob([fixture("sales.xlsx")]), "在场.xlsx");
const fid = (await call(assistant, "POST", "/files", form)).id;
made.push(fid);
log("文件", fid, "对话", sid);
const detail = () => call(assistant, "GET", `/files/${fid}`);
const fakeTurn = (args, text) =>
  JSON.parse(
    execFileSync(
      join(assistantDir, ".venv/bin/python"),
      ["scripts/fake_office_turn.py", sid, JSON.stringify(args), text],
      { cwd: assistantDir, env: { ...process.env, ASSISTANT_DATABASE_URL: dbUrl } },
    ).toString(),
  );

let browser;
let failed = null;
const errors = [];
try {
  browser = await chromium.launch({
    executablePath: process.env.SHOT_CHROME || "/opt/google/chrome/chrome",
    args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
  });
  const open = async (name) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "zh-CN",
    });
    await context.addInitScript(
      ([access, refresh, spaceId]) => {
        try {
          localStorage.setItem("shuzi.access_token", access);
          localStorage.setItem("shuzi.refresh_token", refresh);
          localStorage.setItem("shuzi.space", spaceId);

          localStorage.setItem("shuzi.office.tier.v1", "standard");
        } catch {

        }
      },
      [tokens.access_token, tokens.refresh_token ?? "", space.id],
    );
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    page.on("pageerror", (error) => errors.push(`${name}: ${error.message}`));
    await page.goto(`${base}/?open=office:${fid}&tab=office:${fid}`, { waitUntil: "load" });
    return { context, page };
  };
  const frame = (p) =>
    p
      .frames()
      .filter((f) => !f.isDetached() && f.url().includes("/craft/gridcraft@"))
      .at(-1);

  const grid = async (p, command, params) => {
    const f = frame(p);
    if (!f) throw new Error("编辑器还没打开");
    return f.evaluate(([c, a]) => window.gridcraft.execute(c, a), [command, params]);
  };
  const cell = (p, ref) =>
    grid(p, "cell.get", { cell: `月度销售!${ref}` })
      .then((c) => String(c?.text ?? ""))
      .catch(() => null);
  const selection = (p) =>
    frame(p)
      .evaluate(() => window.gridcraft.docInspect())
      .then((d) => String(d.selection))
      .catch(() => "");
  const ready = (p) =>
    until("表格打开了", async () =>
      JSON.stringify(
        (await frame(p)
          ?.evaluate(() => window.gridcraft.docInspect())
          .catch(() => null)) ?? "",
      ).includes("月度销售"),
    );
  const avatars = (p) =>
    p.locator('[data-slot="office-presence"] [data-person]').evaluateAll((els) =>
      els.map((el) => ({
        kind: el.getAttribute("data-kind"),
        mine: el.getAttribute("data-mine"),
        label: el.getAttribute("aria-label"),
      })),
    );
  const status = (p) =>
    p.locator('[data-slot="artifact-pane"]').first().getAttribute("data-status");
  const latestVersion = async () => (await detail()).latest_version;

  const stamp = async () => {
    const d = await detail();
    return `${d.latest_version}@${d.updated_at}`;
  };

  const A = await open("A");
  await ready(A.page);
  const B = await open("B");
  await ready(B.page);
  await B.page.evaluate(() => {
    window.__sameFrame = true;
  });
  for (const p of [A.page, B.page])
    await frame(p).evaluate(() => {
      window.__sameFrame = true;
    });


  await until("B 看到 A 的头像", async () => (await avatars(B.page)).length === 1, 10_000);
  const [seen] = await avatars(B.page);
  assert.equal(seen.mine, "true");
  assert.match(seen.label, /另一个标签页/);
  await grid(A.page, "edit.goTo", { reference: "月度销售!B3:C5" });
  let started = Date.now();
  await until(
    "B 的头像提示写着 A 选的区域",
    async () => (await avatars(B.page))[0]?.label.includes("月度销售!B3:C5"),
    10_000,
  );
  log(`位置：${Date.now() - started}ms 后 B 看到“月度销售!B3:C5”`);
  await B.page.locator('[data-slot="office-presence"] [data-person]').first().click();
  await until("点头像跳到那里", async () => (await selection(B.page)).startsWith("B3"), 5_000);
  await A.page.screenshot({ path: join(shots, "1-a.png") });
  await B.page.screenshot({ path: join(shots, "1-b-presence.png") });


  const v0 = await stamp();
  await grid(A.page, "range.setValues", {
    range: "月度销售!H2",
    values: [["A 写的"]],
    parse: false,
  });
  await until("A 自动保存出新的一版", async () => (await stamp()) !== v0, 15_000, 50);
  started = Date.now();
  await until("B 显示 A 写的值", async () => (await cell(B.page, "H2")) === "A 写的", 2_000, 50);
  log(`版本推送：A 存上之后 ${Date.now() - started}ms B 显示新值`);
  assert.equal(
    await frame(B.page).evaluate(() => window.__sameFrame),
    true,
    "B 的编辑器重新加载了",
  );
  await B.page.screenshot({ path: join(shots, "2-b-new-version.png") });


  await until("A 存完", async () => (await status(A.page)) === "saved", 10_000);
  const turn = fakeTurn(
    {
      summary: "写一个 AI 的值",
      artifact_id: fid,
      base_version: await latestVersion(),
      changes: [
        {
          command: "range.setValues",
          params: { range: "月度销售!H3", values: [["AI 写的"]], parse: false },
        },
      ],
    },
    "写一个值",
  );
  let sawAi = false;
  let executed = false;
  const watch = (async () => {
    while (!sawAi && !executed) {
      if ((await avatars(B.page)).some((a) => a.kind === "assistant")) sawAi = true;
      await sleep(100);
    }
  })();
  const exec = await call(assistant, "POST", `/sessions/${sid}/office/${fid}/assistant/execute`, {
    message_id: turn.message_id,
    call_id: turn.call_id,
  });
  executed = true;
  assert.equal(exec.status, "applied", JSON.stringify(exec));
  await until("A、B 都显示 AI 写的值", async () =>
    (await Promise.all([cell(A.page, "H3"), cell(B.page, "H3")])).every((v) => v === "AI 写的"),
  );
  await watch.catch(() => undefined);
  log(sawAi ? "AI 执行期间 B 看到了“AI 助手”头像" : "（执行太快，没赶上看到 AI 头像）");
  await until(
    "执行完 AI 头像没了",
    async () => !(await avatars(B.page)).some((a) => a.kind === "assistant"),
    5_000,
  );
  await B.page.screenshot({ path: join(shots, "3-b-after-ai.png") });


  await B.context.setOffline(true);
  await sleep(2000);
  const v1 = await stamp();
  await grid(A.page, "range.setValues", {
    range: "月度销售!H4",
    values: [["断网时写的"]],
    parse: false,
  });
  await until("A 存上断网时写的", async () => (await stamp()) !== v1, 15_000, 50);
  await sleep(1000);
  assert.notEqual(await cell(B.page, "H4"), "断网时写的", "断网时不该收到");
  await B.context.setOffline(false);
  started = Date.now();
  await until("B 联网后补上", async () => (await cell(B.page, "H4")) === "断网时写的", 15_000);
  log(`断网重连：联网后 ${Date.now() - started}ms 补上断网期间的那一版`);


  await until("A 存完", async () => (await status(A.page)) === "saved", 10_000);
  await B.page.route(`**/api/v1/assistant/files/${fid}`, (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  if (process.env.DEBUG)
    for (const p of [A.page, B.page])
      await p.evaluate(() =>
        window.addEventListener("message", (e) =>
          (window.__msgs ||= []).push(`${e.data?.type}:${e.data?.dirty}`),
        ),
      );
  await grid(B.page, "range.setValues", {
    range: "月度销售!H5",
    values: [["B 的改动"]],
    parse: false,
  });
  await until(
    "B 存不上（还留着改动）",
    async () => {
      const s = await status(B.page);
      if (process.env.DEBUG)
        log(
          "B status",
          s,
          await B.page.evaluate(() => (window.__msgs || []).join(",")),
          await cell(B.page, "H5"),
        );
      return s === "failed";
    },
    15_000,
    500,
  );
  await B.page.unroute(`**/api/v1/assistant/files/${fid}`);
  const v2 = await stamp();
  await grid(A.page, "range.setValues", {
    range: "月度销售!H5",
    values: [["A 的改动"]],
    parse: false,
  });
  if (process.env.DEBUG) log("A H5", await cell(A.page, "H5"), A.page.frames().length);
  await until(
    "A 存上",
    async () => {
      if (process.env.DEBUG)
        log(
          "A status",
          await status(A.page),
          await latestVersion(),
          await A.page.evaluate(() => (window.__msgs || []).join(",")),
        );
      return (await stamp()) !== v2;
    },
    15_000,
    process.env.DEBUG ? 500 : 50,
  );
  await until("B 进冲突", async () => (await status(B.page)) === "conflict", 10_000);
  const bar = B.page.locator('[data-slot="office-conflict"]');
  for (const action of ["copy", "theirs", "discard"])
    assert.equal(await bar.locator(`[data-action="office-conflict-${action}"]`).count(), 1);
  assert.equal(await cell(B.page, "H5"), "B 的改动", "冲突时编辑器里还是 B 的改动");
  await B.page.screenshot({ path: join(shots, "5-b-conflict.png") });
  await bar.locator('[data-action="office-conflict-theirs"]').click();
  await until("看对方那一版", async () => (await cell(B.page, "H5")) === "A 的改动");
  assert.equal(await bar.getAttribute("data-viewing"), "theirs");
  await B.page.screenshot({ path: join(shots, "5-b-theirs.png") });
  await bar.locator('[data-action="office-conflict-mine"]').click();
  await until(
    "回到我的改动",
    async () => {
      const v = await cell(B.page, "H5");
      if (process.env.DEBUG)
        log(
          "back",
          v,
          await status(B.page),
          await bar.getAttribute("data-viewing").catch(() => "-"),
          B.page.frames().length,
        );
      return v === "B 的改动";
    },
    30_000,
    1000,
  );
  await bar.locator('[data-action="office-conflict-copy"]').click();
  let copy;
  await until("另存出副本", async () => {
    const files = await call(assistant, "GET", `/files?space_id=${space.id}`);
    copy = files.find((f) => !filesBefore.has(f.id) && !made.includes(f.id));
    return Boolean(copy);
  });
  made.push(copy.id);
  await until("原文件换成最新一版、冲突解除", async () => (await status(B.page)) !== "conflict");

  await until("副本里是 B 的改动", async () => {
    const p = B.page;
    const frames = p
      .frames()
      .filter((f) => !f.isDetached() && f.url().includes("/craft/gridcraft@"));
    for (const f of frames) {
      const text = await f
        .evaluate(() => window.gridcraft.execute("cell.get", { cell: "月度销售!H5" }))
        .then((c) => String(c?.text ?? ""))
        .catch(() => "");
      if (text === "B 的改动") return true;
    }
    return false;
  });
  log("409：看对方那一版 → 回到我的改动 → 另存为我的副本，副本里是 B 的改动");


  await A.page.locator('[data-slot="artifact-pane"] [data-tool="history"]').first().click();
  await until(
    "版本历史写着谁存的",
    async () =>
      (await A.page.locator('[data-slot="version-actor"]').allTextContents()).some((t) =>
        t.includes(me.display_name || me.name || ""),
      ),
    10_000,
  );
  await A.page.screenshot({ path: join(shots, "6-a-history.png") });


  await B.context.close();
  const C = await open("C");
  await ready(C.page);
  await until("A 看到 C", async () => (await avatars(A.page)).length === 1, 10_000);
  await A.page.screenshot({ path: join(shots, "7-a-with-c.png") });
  await C.context.close();
  started = Date.now();
  await until("C 关掉后头像消失", async () => (await avatars(A.page)).length === 0, 30_000, 200);
  log(`关页签：${Date.now() - started}ms 后 A 的头像没了`);
  await A.page.screenshot({ path: join(shots, "7-a-after-close.png") });

  assert.deepEqual(errors, [], `页面报错：${errors.join("\n")}`);
  log("✅ Office 多人同时编辑 P0 冒烟全过");
} catch (error) {
  failed = error;
} finally {
  await browser?.close();
  if (!process.env.KEEP) {
    for (const id of made)
      await fetch(`${assistant}/files/${id}`, { method: "DELETE", headers: auth }).catch(() => {});
    await fetch(`${assistant}/sessions/${sid}`, { method: "DELETE", headers: auth }).catch(
      () => {},
    );
  }
}
if (failed) {
  console.error(failed);
  process.exit(1);
}
