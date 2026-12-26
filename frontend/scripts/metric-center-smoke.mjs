



















import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const now = new Date().toISOString();

const domains = [
  {
    id: "d-ops",
    parent_id: null,
    name: "运营",
    position: 0,
    certifiers: ["u1"],
    certifier_names: { u1: "周敏" },
    count: 0,
    mine: true,
    space_id: null,
  },
  {
    id: "d-lease",
    parent_id: "d-ops",
    name: "出租",
    position: 0,
    certifiers: [],
    certifier_names: {},
    count: 3,
    mine: true,
    space_id: null,
  },

  {
    id: "d-space",
    parent_id: null,
    name: "空间运营",
    position: 0,
    certifiers: [],
    certifier_names: {},
    count: 0,
    mine: false,
    space_id: "visual-space",
  },
];
const summary = (id, name, status, kind, extra = {}) => ({
  id,
  name,
  alias: [],
  status,
  kind,
  unit: "",
  sensitivity: "internal",
  domain_id: "d-lease",
  owner_id: "u1",
  owner_name: "周敏",
  model_id: "leasing",
  model_name: "园区运营",
  view: "leasing",
  field: id,
  lost: false,
  children: 0,
  replaced_by: null,
  updated_at: now,
  name_en: "",
  featured: false,
  compare_type: "normal",
  base_metric_id: null,
  value_type: "number",
  ...extra,
});
const list = [
  summary("occupancy", "出租率", "certified", "composite", {
    alias: ["出租比例"],
    unit: "%",
    name_en: "Occupancy Rate",
    featured: true,
    value_type: "percent",
  }),
  summary("leased", "已租面积", "certified", "atomic", { children: 1 }),
  summary("rent", "租金收入", "review", "atomic"),
  summary("expired", "到期面积", "deprecated", "atomic"),
  summary("rent_yoy", "租金收入同比", "draft", "derived", {
    compare_type: "yoy",
    base_metric_id: "rent",
    value_type: "percent",
  }),
];
const ref = (id, title, kind, status) => ({
  member_lineage: `c.${id}`,
  member: `c.${id}`,
  title,
  kind,
  metric_id: id,
  name: title,
  status,
});
const detail = {
  ...summary("occupancy", "出租率", "draft", "composite"),
  description: "期末时点上，已出租面积占可出租面积的比例。",
  definition: "已出租面积：执行中的合同面积；可出租面积：不含在建、自用。",
  usage_notes: "不能把各园区的出租率相加或平均。",
  tags: [],
  tech_owner_id: null,
  tech_owner_name: "",
  additivity: null,
  additivity_inferred: "non",
  member_lineage: "c.occupancy",
  certified_by: null,
  certified_by_name: "",
  certified_at: null,
  created_by: "u1",
  formula: "[已租面积] / NULLIF([可租面积], 0)",
  binding: {
    model_name: "园区运营",
    space_id: null,
    release_id: "r1",
    cube: "园区月度",
    member: "c.occupancy",
    view: "leasing",
    field: "occupancy",
    aggregation: "number",
    sql: "",
    filters: [],
    qualifiers: [],
    format: "percent",
    source: { collection_id: "ds", table_id: "park_month" },
    source_label: "租赁数据集 / 园区月度",
  },
  parents: [
    ref("leased", "已租面积", "atomic", "certified"),
    ref("gla", "可租面积", "atomic", null),
  ],
  children: [ref("occupancy_mature", "成熟项目出租率", "derived", "review")],
  lost: false,
  fingerprint_changed: false,
  can_edit: true,
  can_certify: true,
  name_en: "Occupancy Rate",
  featured: false,
  compare_type: "normal",
  base_metric_id: null,
  base_metric_name: "",
  value_type: null,
  value_type_inferred: "percent",
};
const unregistered = [
  {
    model_id: "leasing",
    model_name: "园区运营",
    member_lineage: "c.gla",
    member: "c.gla",
    view: "leasing",
    field: "gla",
    title: "可租面积",
    description: "",
    unit: "㎡",
    kind: "atomic",
  },
  {
    model_id: "leasing",
    model_name: "园区运营",
    member_lineage: "c.noi",
    member: "c.noi",
    view: "leasing",
    field: "noi",
    title: "净营业收入",
    description: "",
    unit: "元",
    kind: "atomic",
  },
  {
    model_id: "leasing",
    model_name: "园区运营",
    member_lineage: "c.renew",
    member: "c.renew",
    view: "leasing",
    field: "renew",
    title: "续租率",
    description: "",
    unit: "",
    kind: "composite",
  },
];
const seen = {
  code: [],
  register: null,
  status: [],
  queries: [],
  searches: [],
  lists: [],
  domainLists: [],
  domainSaves: [],
  people: [],
  featured: [],
  patches: [],
};

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context);
const json = (route, body) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
await context.route(
  /\/api\/v1\/(metrics|metric-domains|metric-code|schema|query)(\/|\?|$)/,
  async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1", "");
    if (path === "/metric-domains") {
      if (request.method() === "PUT") seen.domainSaves.push(url.search);
      else seen.domainLists.push(url.search);
      return json(route, domains);
    }
    if (path === "/metrics") {
      if (request.method() === "POST") {
        seen.register = request.postDataJSON();
        return json(route, []);
      }
      const q = url.searchParams.get("q");
      if (q) seen.searches.push(q);
      const status = url.searchParams.get("status");
      const featured = url.searchParams.get("featured");
      const compare = url.searchParams.get("compare_type");
      const valueType = url.searchParams.get("value_type");
      seen.lists.push(url.search);
      return json(
        route,
        list.filter(
          (m) =>
            (!status || m.status === status) &&
            (!q || m.name.includes(q)) &&
            (!featured || m.featured) &&
            (!compare || m.compare_type === compare) &&
            (!valueType || m.value_type === valueType),
        ),
      );
    }
    if (path === "/metrics/unregistered") return json(route, unregistered);
    if (path === "/metrics/people") {
      seen.people.push(url.search);
      return json(route, []);
    }

    if (path === "/metric-code/leasing/check")
      return json(route, [
        {
          severity: "error",
          message: "occupancy：线上模型里没有度量 c.nope",
          metric_id: "occupancy",
        },
      ]);
    if (path === "/metric-code/leasing" && request.method() === "POST") {
      seen.code.push(request.postDataJSON());
      return json(route, { id: "a1", state: "applied", resources: [] });
    }
    if (path === "/metric-code/leasing")
      return json(route, {
        model_id: "leasing",
        model_name: "园区运营",
        space_id: "s1",
        path: "模型/leasing/metrics.yaml",
        exists: true,
        text: "metrics:\n- id: occupancy\n  member: c.occupancy\n  name: 出租率\n",
        base: { "模型/leasing/metrics.yaml": "b1" },
        mode: "apply",
        blocked_reason: "",
        problems: [],
      });
    if (path.endsWith("/usage"))
      return json(route, {
        reports: [{ id: "r1", kind: "dashboard", name: "出租率看板", space_id: "s1", charts: 2 }],
        hidden: 1,
      });
    if (path.endsWith("/revisions"))
      return json(route, [
        { id: "v1", action: "create", actor_id: "u1", reason: "", snapshot: {}, occurred_at: now },
      ]);
    if (path.endsWith("/definition"))
      return json(route, {
        certified_at: now,
        certified: {
          measure: "c.rent",
          members: { "c.rent": { type: "sum", sql: "{CUBE}.rent" } },
          cubes: {},
        },
        current: {
          measure: "c.rent",
          members: { "c.rent": { type: "sum", sql: "{CUBE}.rent * 0.94" } },
          cubes: {},
        },
      });
    if (path.endsWith("/status")) {
      seen.status.push([path, request.postDataJSON()]);
      return json(route, { ...detail, status: request.postDataJSON().to });
    }
    if (path.endsWith("/featured")) {
      seen.featured.push([path, request.postDataJSON()]);
      return json(route, { ...detail, featured: request.postDataJSON().featured });
    }
    if (path.startsWith("/metrics/") && request.method() === "PATCH") {
      seen.patches.push(request.postDataJSON());
      return json(route, { ...detail, ...request.postDataJSON() });
    }
    if (path.startsWith("/metrics/")) {
      const id = decodeURIComponent(path.split("/")[2]);
      return json(route, {
        ...detail,
        ...(id === "rent" ? summary("rent", "租金收入", "review", "atomic") : {}),
        ...(id === "std" ? { id: "std", status: "certified" } : {}),
        ...(id === "left"
          ? {
              id: "left",
              owner_id: "u9",
              owner_left: true,
              acting_level: "manager",
              acting_depth: 2,
              effective_owner_ids: ["u7"],
              effective_owner_names: { u7: "陈卡" },
              can_handover: true,
            }
          : {}),
        ...(id === "coded"
          ? {
              id: "coded",
              model_id: "leasing",
              code_managed: true,
              binding: { ...detail.binding, space_id: "s1" },
            }
          : {}),
      });
    }
    if (path === "/schema")
      return json(route, {
        id: "leasing",
        name: "园区运营",
        semantic_revision: "r",
        views: ["leasing"],
        release_id: "r1",
        artifact_id: "a",
        snapshot_set_id: null,
        members: [
          {
            name: "leasing",
            title: "园区运营",
            measures: [],
            dimensions: [{ name: "month", label: "月份", type: "time" }],
          },
        ],
      });
    if (path === "/query") {
      seen.queries.push(request.postDataJSON());
      const data = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map((m, i) => ({
        "leasing.month.month": `${m}-01T00:00:00.000`,
        "leasing.occupancy": String(0.88 + i * 0.01),
      }));
      return json(route, {
        data,
        annotation: {},
        release_id: "r1",
        snapshot_set_id: "x".repeat(64),
      });
    }
    return route.fallback();
  },
);

const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const shot = async (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });


await page.goto(`${base}/metrics`);
await page.locator("[data-metric-row=occupancy]").waitFor();
assert.equal(await page.locator("[data-metric-row]").count(), 5);
assert.equal(
  await page.locator('[data-metric-row=occupancy] [data-metric-status="certified"]').count(),
  1,
);
await shot("1-catalog");
await page.locator("[data-metric-rail=review]").click();
await page.locator("[data-metric-row=rent]").waitFor();
assert.equal(await page.locator("[data-metric-row]").count(), 1);
await page.locator("[data-metric-rail=all]").click();
await page.locator("[data-metric-search]").fill("出租");
await page.waitForFunction(() => document.querySelectorAll("[data-metric-row]").length === 1);
assert.ok(seen.searches.includes("出租"));

await page.locator("[data-metric-rail=unregistered]").click();
await page.locator('[data-unregistered="c.gla"]').click();
await page.locator('[data-unregistered="c.noi"]').click();
await shot("2-unregistered");
await page.getByRole("button", { name: "登记所选（2）" }).click();
await page.waitForFunction(() => true);
await page.waitForTimeout(300);
assert.deepEqual(
  seen.register.items.map((i) => [i.member_lineage, i.name, i.unit]),
  [
    ["c.gla", "可租面积", "㎡"],
    ["c.noi", "净营业收入", "元"],
  ],
);


await page.goto(`${base}/metrics/view?id=occupancy`);
await page.locator("[data-metric-detail=occupancy]").waitFor();
assert.equal(
  await page.locator("[data-metric-formula]").innerText(),
  "[已租面积] / NULLIF([可租面积], 0)",
);
assert.equal(await page.locator("[data-metric-lineage] > div").count(), 4);
await page.locator("[data-metric-usage] li").first().waitFor();
await page.locator("[data-metric-trend-last]").waitFor();
const query = seen.queries.at(-1);
assert.equal(query.model_id, "leasing");
assert.deepEqual(query.query.measures, ["leasing.occupancy"]);
assert.equal(query.query.timeDimensions[0].granularity, "month");
assert.match(query.query.timeDimensions[0].dateRange[0], /^\d{4}-\d{2}-01$/);
assert.match(await page.locator("[data-metric-trend-last]").innerText(), /92\.00%/);
await shot("3-detail");
await page.locator("[data-metric-action=certify]").click();
await page.getByRole("alertdialog").getByRole("button", { name: "认证为标准" }).click();
await page.waitForFunction(() => true);
await page.waitForTimeout(300);
assert.deepEqual(seen.status.at(-1), ["/metrics/occupancy/status", { to: "certified", note: "" }]);


await page.goto(`${base}/metrics/governance`);
await page.locator("[data-metric-review=rent]").waitFor();
await page
  .locator("[data-metric-review=rent] .cm-deletedChunk, [data-metric-review=rent] .cm-changedLine")
  .first()
  .waitFor();
await shot("4-governance");
await page
  .locator("[data-metric-review=rent]")
  .getByRole("button", { name: "仍然成立，确认" })
  .click();
await page.waitForTimeout(300);
assert.deepEqual(seen.status.at(-1), ["/metrics/rent/status", { to: "certified", note: "" }]);



assert.ok(seen.lists.length && seen.lists.every((q) => q.includes("space_id=visual-space")));
assert.ok(seen.domainLists.every((q) => q.includes("space_id=visual-space")));
await page.locator("[data-metric-domains=space] [data-domain]").first().waitFor();
assert.deepEqual(
  await page
    .locator("[data-metric-domains=space] [data-domain]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-domain"))),
  ["空间运营"],
);
if (await page.locator("[data-domain-scope=platform]").count()) {
  await page.locator("[data-domain-scope=platform]").click();
  await page.locator("[data-metric-domains=platform] [data-domain=运营]").waitFor();
  await page.locator("[data-metric-domains-save]").click();
  await page.waitForTimeout(300);
  assert.equal(seen.domainSaves.at(-1), "", "平台级主题不带空间");
}
await shot("4b-governance-space");


await page.goto(`${base}/metrics`);
await page.locator("[data-metric-row=occupancy]").waitFor();
assert.equal(
  await page.locator("[data-metric-domain-group=space] [data-metric-rail=d-space]").count(),
  1,
);
assert.equal(
  await page.locator("[data-metric-domain-group=platform] [data-metric-rail=d-ops]").count(),
  1,
);
assert.equal(
  await page.locator("[data-metric-row=occupancy] [data-metric-name-en]").innerText(),
  "Occupancy Rate",
);
assert.equal(await page.locator("[data-metric-row=occupancy] [data-metric-featured]").count(), 1);
await page.locator("[data-metric-rail=featured]").click();
await page.waitForFunction(() => document.querySelectorAll("[data-metric-row]").length === 1);
assert.ok(seen.lists.some((s) => s.includes("featured=true")));
await shot("6-featured");
await page.locator("[data-metric-rail=all]").click();
await page.locator('[data-metric-filter=compare] [role=radio]:has-text("同比")').click();
await page.waitForFunction(() => document.querySelectorAll("[data-metric-row]").length === 1);
await page.locator("[data-metric-row=rent_yoy] [data-metric-compare]").waitFor();
assert.ok(seen.lists.some((s) => s.includes("compare_type=yoy")));
await page.locator("[data-metric-filter=compare] [role=radio]").first().click();
await page.locator('[data-metric-filter=value-type] [role=radio]:has-text("百分比")').click();
await page.waitForFunction(() => document.querySelectorAll("[data-metric-row]").length === 2);
assert.ok(seen.lists.some((s) => s.includes("value_type=percent")));
await shot("7-filters");

await page.goto(`${base}/metrics/view?id=std`);
await page.locator("[data-metric-detail=std]").waitFor();
assert.equal(
  await page.locator("[data-metric-detail] [data-metric-name-en]").innerText(),
  "Occupancy Rate",
);
await page.locator("[data-metric-action=featured]").click();
await page.waitForTimeout(300);
assert.deepEqual(seen.featured.at(-1), ["/metrics/std/featured", { featured: true, note: "" }]);
await page.locator("[data-metric-action=edit]").click();
await page.locator("#mf-name-en").fill("Occupancy");
await page.locator("#mf-compare").selectOption("yoy");
await page.locator("#mf-base").selectOption("leased");
await page.locator("#mf-value-type").selectOption("percent");
await shot("8-edit");
await page.getByRole("dialog").getByRole("button", { name: "保存" }).click();
await page.waitForTimeout(300);
const patched = seen.patches.at(-1);
assert.equal(patched.name_en, "Occupancy");
assert.equal(patched.compare_type, "yoy");
assert.equal(patched.base_metric_id, "leased");
assert.equal(patched.value_type, "percent");


await page.goto(`${base}/metrics/view?id=coded`);
await page.locator("[data-metric-detail=coded] [data-metric-code-managed]").waitFor();
assert.equal(await page.locator("[data-metric-action=edit]").count(), 0);
await shot("10-code-managed");
await page.locator("[data-metric-action=code]").click();
await page.locator("[data-metric-code-path]").waitFor();
assert.equal(
  await page.locator("[data-metric-code-path]").innerText(),
  "模型/leasing/metrics.yaml",
);
const editor = page.locator(".cm-content");
await editor.waitFor();
await editor.click();
await page.keyboard.press("Control+End");
await page.keyboard.type("  name_en: Occupancy Rate\n");
await page.getByRole("button", { name: "检查" }).click();
await page.locator("[data-metric-code-problems]").waitFor();
await shot("9-code");
await page.locator("button[data-metric-code=save]").click();
await page.waitForTimeout(300);
const sent = seen.code.at(-1);
assert.ok(sent.text.includes("name_en: Occupancy Rate"), sent.text);
assert.deepEqual(sent.base, { "模型/leasing/metrics.yaml": "b1" });
assert.ok(sent.idempotency_key);


await page.goto(`${base}/metrics/view?id=left`);
const leftLine = page.locator("[data-metric-owner-left]");
await leftLine.waitFor();
const leftText = await leftLine.innerText();
assert.ok(leftText.includes("陈卡") && leftText.includes("原负责人的第 2 级上级"), leftText);
await page.locator("[data-metric-action=handover]").click();
await page.getByRole("dialog").getByText("新负责人").waitFor();
await shot("11-handover");
await page.keyboard.press("Escape");


await page.keyboard.press("Control+k");
await page.keyboard.type("出租");
await page.locator("[data-metric-palette=occupancy]").waitFor();
await shot("5-palette");
await page.keyboard.press("Escape");

assert.deepEqual(errors, []);
await browser.close();
console.log("✅ 指标中心冒烟通过");
