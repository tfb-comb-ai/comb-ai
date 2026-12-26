














import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { loginPassword, loginRealStack, signInContext } from "./real-stack-auth.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const api = process.env.API_BASE || "http://127.0.0.1:8000";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

async function until(what, read, seconds = 240) {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const value = await read();
    if (value) return value;
    assert.ok(Date.now() < deadline, `等了 ${seconds} 秒还没有：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

const admin = await loginRealStack(api);
assert.equal(
  (await admin.call("GET", "/auth/me")).role,
  "admin",
  "要平台管理员的 SHUZI_TOKEN：要建第二个账号",
);


const stamp = Date.now().toString(36);
const password = crypto.randomUUID();
const login = `inbox.${stamp}`;
await admin.call("POST", "/users", { code: login, display_name: "走查申请人", password });
const writer = await loginPassword(api, login, password);
const writerId = (await writer.call("GET", "/auth/me")).actor_id;

const team = `通知走查${stamp}`;
const space = await admin.call("POST", "/spaces", { name: team, kind: "team" });
const code = `/spaces/${space.id}/code`;
const roles = await admin.call("GET", `/spaces/${space.id}/roles`);
await admin.call("PUT", `/spaces/${space.id}/members/${writerId}`, {
  actions: [],
  role_ids: [roles.find((r) => r.system === "data_analyst").id],
});
const settings = (required_approvals) =>
  admin.call("PUT", `${code}/settings`, {
    required_approvals,
    require_code_owner_review: false,
    allow_self_approval: false,
  });
await admin.call("GET", code);
await settings(0);
const [production] = await admin.call("GET", `${code}/environments`);
await admin.call("PUT", `${code}/environments/production`, {
  auto_deploy: true,
  row_policies: {},
  expected_revision: production.revision,
});

const dataset = `inbox_${stamp}`;
const NAME = "走查订单";
const resource = `${code}/resources/dataset/${dataset}`;

const FIRST = 'select "day" as id from calendar where "day" = 1';
const GOOD = 'select "day" as id from calendar';
const DUPLICATED = 'select "month" as id from calendar';
const definition = (sql) => ({
  id: dataset,
  name: NAME,
  space_id: space.id,
  tables: [
    {
      id: "calendar",
      name: "日历",
      source: { kind: "date_table", start: "2026-01-01", end: "2026-01-02", grain: "day" },
      grain: ["date_key"],
      storage_mode: "materialized",
      columns: [
        { column: "date_key", type: "date", nullable: false },
        { column: "month", type: "integer" },
        { column: "day", type: "integer" },
      ],
    },
    {
      id: "orders",
      name: "订单",
      source: { kind: "sql", sql, inputs: [{ alias: "calendar", table_id: "calendar" }] },
      grain: ["id"],
      storage_mode: "materialized",
      columns: [{ column: "id", type: "integer", nullable: false }],
    },
  ],
});

const first = {
  kind: "dataset",
  code: dataset,
  op: "save",
  definition: definition(FIRST),
  base: {},
  directory: dataset,
};
const check = await admin.call("POST", `${code}/apply/check`, { items: [first] });
assert.deepEqual(check.blockers, []);
const made = await admin.call("POST", `${code}/apply`, {
  idempotency_key: crypto.randomUUID(),
  items: [first],
  check_id: check.check_id,
});
const landed = await until("第一版上线", async () => {
  const record = await admin.call("GET", `${code}/applies/${made.id}`);
  return !["checked", "queued", "building"].includes(record.state) && record;
});
assert.equal(landed.state, "applied", landed.error);
await settings(1);
console.log("✓ 准备好空间、申请人和线上的数据集");


const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
});
const crashes = [];
let shotNo = 0;
async function person(who, tokens) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
    locale: "zh-CN",
  });
  await signInContext(context, tokens);
  await context.addInitScript((id) => {
    try {
      localStorage.setItem("shuzi.space", id);
    } catch {

    }
  }, space.id);
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (error) => crashes.push(`${who}：${error.message}`));

  const visible = (id) => page.getByTestId(id).filter({ visible: true });
  return {
    page,
    visible,
    bell: visible("inbox-button"),
    dot: visible("inbox-dot"),
    panel: page.getByTestId("inbox-panel"),
    shot: async (name) => {
      if (!shots) return;
      shotNo += 1;
      await page.waitForTimeout(400);
      await page.screenshot({
        path: join(shots, `${String(shotNo).padStart(2, "0")}-${who}-${name}.png`),
      });
    },
  };
}
const applicant = await person("申请人", writer.tokens);
const approver = await person("管理员", admin.tokens);

const mine = async () =>
  (await writer.call("GET", "/inbox")).notices.filter((n) => n.space_id === space.id);
const submitIn = async (who, name) => {
  const box = who.page.getByTestId("apply-dialog");
  const submit = box.getByTestId("apply-submit");
  await until(`${name}：确认键可点`, () => submit.isEnabled(), 90).catch(async (error) => {
    throw new Error(`${error.message}\n${(await box.innerText()).slice(0, 600)}`);
  });
  await who.shot(name);
  await submit.click();
  await box.waitFor({ state: "detached" });
};


async function named(box) {
  const shown = await box.innerText();
  assert.ok(shown.includes(NAME) && !shown.includes(dataset), `应当显示名称：${shown}`);
}


async function requestAndDecide(sql, label, reason = "") {
  const live = await writer.call("GET", resource);
  await writer.call("DELETE", `${code}/stash/dataset/${dataset}`).catch(() => {});
  await writer.call("PUT", `${code}/stash/dataset/${dataset}`, {
    definition: definition(sql),
    base: live.files,
  });
  await applicant.page.goto(`${base}/admin/collections/edit?id=${dataset}`);
  await applicant.visible("dataset-apply").click();
  await submitIn(applicant, `${label}-提交审批`);
  const todo = await until(
    "管理员的待处理里有这条申请",
    async () =>
      (await admin.call("GET", "/inbox")).items.find(
        (i) => i.kind === "approve" && i.space_id === space.id,
      ),
    30,
  );
  assert.equal(todo.title, NAME);

  await approver.page.goto(`${base}/data-factory`);
  await approver.visible("inbox-count").waitFor();
  await approver.bell.click();
  const row = approver.panel.getByRole("region", { name: team }).getByTestId("inbox-item");
  await row.waitFor();
  await named(row);
  await approver.shot(`${label}-待我批准`);
  await row.click();
  const box = approver.page.getByTestId("apply-dialog");
  await named(box.getByRole("heading").first());
  if (reason) {
    await box.getByRole("textbox").fill(reason);
    await approver.shot(`${label}-退回`);
    await box.getByTestId("apply-return").click();
    await box.waitFor({ state: "detached" });
  } else await submitIn(approver, `${label}-批准`);
  await until(
    "这条申请从管理员的待处理里消失",
    async () => !(await admin.call("GET", "/inbox")).items.some((i) => i.id === todo.id),
    30,
  );
  return todo.id;
}

const liveSql = async () =>
  (await writer.call("GET", resource)).definition.tables
    .find((t) => t.id === "orders")
    .source.sql.trim();

async function openNotices() {
  await applicant.page.goto(`${base}/data-factory`);
  await applicant.dot.waitFor();
  assert.match(await applicant.bell.getAttribute("aria-label"), /有未读通知/);
  await applicant.bell.click();
  await applicant.panel.getByRole("tab", { name: "通知" }).click();
}
const noticeRow = (kind) =>
  applicant.panel.locator(`[data-testid="inbox-notice"][data-kind="${kind}"]`);

async function readByClick(kind, id) {
  await noticeRow(kind).first().click();
  await applicant.page.waitForURL((url) => url.searchParams.get("id") === dataset);
  await until("点过的那条已读", async () => (await mine()).find((n) => n.id === id).read, 30);
}

try {

  const request = await requestAndDecide(GOOD, "上线");
  const live = await until("「已上线」通知", async () => {
    const all = await mine();
    const failed = all.find((n) => n.kind === "live_failed");
    assert.ok(!failed, `没上线：${failed?.detail}`);
    return all.find((n) => n.kind === "live");
  });
  const approved = (await mine()).find((n) => n.kind === "approved");
  assert.equal(approved.ref_id, request);
  assert.deepEqual([approved.title, live.title], [NAME, NAME]);
  assert.deepEqual(live.resources, [{ kind: "dataset", code: dataset }]);
  assert.ok(!live.read && !approved.read);
  assert.equal(await liveSql(), GOOD);


  const theirs = (await admin.call("GET", "/inbox")).notices.map((n) => n.id);
  assert.ok(!theirs.includes(live.id) && !theirs.includes(approved.id));
  await admin.call("POST", "/inbox/read", { ids: [live.id, approved.id] });
  assert.ok(
    (await mine()).every((n) => !n.read),
    "别人能替申请人标已读",
  );

  await openNotices();
  await noticeRow("approved").waitFor();
  await noticeRow("live").waitFor();
  await named(noticeRow("approved"));
  await named(noticeRow("live"));
  assert.equal(await applicant.panel.locator("[data-unread]").count(), 2);
  await applicant.shot("上线-通知");
  await readByClick("live", live.id);
  assert.equal((await mine()).find((n) => n.id === approved.id).read, false, "没点的也成了已读");
  await openNotices();
  await applicant.panel.getByTestId("inbox-read-all").click();
  await applicant.dot.waitFor({ state: "detached" });
  await until("全部已读", async () => (await mine()).every((n) => n.read), 30);
  await applicant.shot("上线-全部已读");
  console.log("✓ 申请 → 批准 → 上线 → 收到通知 → 标已读");


  await requestAndDecide(DUPLICATED, "失败");
  const failed = await until("「上线失败」通知", async () =>
    (await mine()).find((n) => n.kind === "live_failed"),
  );
  assert.ok(failed.detail, "没有写失败原因");
  assert.equal(failed.title, NAME);
  assert.equal((await mine()).filter((n) => n.kind === "live").length, 1, "失败的也报了已上线");
  assert.equal(await liveSql(), GOOD, "失败了线上应当还是上一份");
  await openNotices();
  await noticeRow("live_failed").getByText(failed.detail, { exact: true }).waitFor();
  await applicant.shot("失败-通知");
  await readByClick("live_failed", failed.id);
  console.log(`✓ 部署失败 → 收到通知：${failed.detail}`);


  const reason = "先别改，口径还没定";
  const refused = await requestAndDecide(FIRST, "退回", reason);
  const returned = await until("「申请被退回」通知", async () =>
    (await mine()).find((n) => n.kind === "returned"),
  );
  assert.deepEqual([returned.ref_id, returned.title, returned.detail], [refused, NAME, reason]);
  assert.equal(await liveSql(), GOOD, "退回的不该上线");
  await openNotices();
  await named(noticeRow("returned"));
  await noticeRow("returned").getByText(reason, { exact: true }).waitFor();
  await applicant.shot("退回-通知");
  console.log("✓ 退回 → 收到通知和原因");

  assert.deepEqual(crashes, []);
} finally {
  await browser.close();
}
console.log("通知的真栈走查通过");
