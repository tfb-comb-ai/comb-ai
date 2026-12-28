async function selectLocale(page, locale, force = false) {
  const toggle = page.getByTestId("language-switcher");
  if (force)
    await toggle.dispatchEvent("pointerdown", { button: 0, pointerType: "mouse", ctrlKey: false });
  else await toggle.click();
  const option = page.locator(`[role="menuitemradio"][data-locale="${locale}"]`);
  if (force) await option.dispatchEvent("click");
  else await option.click();
  await page.waitForFunction((language) => document.documentElement.lang === language, locale);
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="language-switcher"]').disabled,
  );
}




import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createCodeFixture, reportIdOf } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";
import { captureDownloadUploads } from "./download-center-capture.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const STAGE = process.env.STAGE || "all";
const MODEL = {
  id: "valuation",
  name: "估值模型",
  semantic_revision: "rev1",
  views: ["asset_view"],
  release_id: "rel1",
  artifact_id: "art1",
  members: [
    {
      name: "asset_view",
      title: "资产估值",
      description: "按资产的估值结果",
      measures: [
        {
          name: "book_value",
          label: "账面价值",
          type: "number",
          agg_type: "sum",
          format: "currency",
          description: "",
        },
        {
          name: "asset_count",
          label: "资产数",
          type: "number",
          agg_type: "count",
          format: null,
          description: "",
        },
      ],
      dimensions: [
        {
          name: "asset_name",
          label: "资产名称",
          type: "string",
          description: "",
          format: null,
          agg_type: null,
        },
        {
          name: "valuation_date",
          label: "估值日",
          type: "time",
          description: "",
          format: null,
          agg_type: null,
        },
      ],
    },
  ],
};
const BIG = "123456789012345678.129";
const POST_VALUES = ["12345678901234.567812900000", "0.000250000000"];
const OVERLAY_VALUES = {
  "asset_view.x_m0": ["1", "1"],
  "asset_view.x_c0": ["0.99999999999999999998", "0.00000000000000000002"],
};
const ROWS = [
  {
    "asset_view.asset_name": "债券 A",
    "asset_view.book_value": BIG,
    "asset_view.asset_count": "3",
  },
  {
    "asset_view.asset_name": "债券 B",
    "asset_view.book_value": "2.5",
    "asset_view.asset_count": "1",
  },
];

const files = new Map();




const SPACE_ID = STAGE === "comb-week" ? "5eed0000-0000-4000-8000-000000000001" : "seed";
const code = createCodeFixture({ spaceId: SPACE_ID });
const repoReport = (kind) =>
  [...code.resources.entries()].find(([key]) => key.startsWith(kind + "/"));
let seq = 0;
const now = () => new Date().toISOString();
const queryCalls = [];
const libCalls = [];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, locale: "en" });


{
  await installVisualFixtures(page.context(), { code });
  await page.context().route("**/api/v1/spaces", (route) =>
    route.fulfill({
      json: [
        {
          id: SPACE_ID,
          name: "Smoke",
          kind: "personal",
          tenant_id: "smoke",
          owner_id: "visual-review",
          revision: 1,
          archived: false,
          permissions: [
            "reports.edit",
            "reports.view",
            "reports.folders",
            "reports.publish",
            "models.view",
            "models.edit",

            "code.admin",
          ],
        },
      ],
    }),
  );
  await page.context().route("**/api/v1/users/me/preferences", (route) =>
    route.fulfill({
      json: {
        locale:
          route.request().method() === "PUT"
            ? route.request().postDataJSON().locale
            : STAGE.startsWith("i18n")
              ? "zh-CN"
              : "en",
      },
    }),
  );
}
const errors = [];
const external = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", async (m) => {
  if (m.type() !== "error" && m.type() !== "warning") return;

  const args = await Promise.all(
    m
      .args()
      .map((a) =>
        a.evaluate((v) => (v instanceof Error ? `${v.message}\n${v.stack}` : v)).catch(() => "?"),
      ),
  );
  const detail =
    args
      .map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
      .join(" ")
      .trim() || `${m.text()} @ ${m.location().url}:${m.location().lineNumber}`;
  errors.push(`console.${m.type()}: ${detail.slice(0, 500)}`);
});
page.on("request", (r) => {
  const u = new URL(r.url());
  if (
    !["127.0.0.1", "localhost"].includes(u.hostname) &&
    !u.protocol.startsWith("data") &&
    !u.protocol.startsWith("blob")
  )
    external.push(r.url());
});

await page.route("**/api/v1/**", async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  const path = url.pathname.replace("/api/v1", "");
  const reply = (body, status = 200) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: status === 204 ? "" : JSON.stringify(body),
    });
  const body = () => JSON.parse(req.postData() || "null");
  const resourceSpace = path.match(/^\/spaces\/([^/]+)\/resources$/);
  if (resourceSpace && req.method() === "GET") {
    const items = [...files.values()]
      .filter((file) => file.space_id === resourceSpace[1] && !file.deleted_at)
      .map((file) => ({
        id: file.id,
        kind: file.kind === "folder" ? "folder" : "report",
        name: file.name,
        space_id: file.space_id,
        parent_id: file.parent_id,
        parent_kind: file.parent_id ? "folder" : null,
        inherit: true,
        shared: false,
        permissions: ["view", "edit", "delete", "manage", "publish", "copy", "export"],
        platform_required_actions: file.kind === "folder" ? [] : ["publish"],
      }));
    return reply({
      items,
      counts: {
        folder: items.filter((item) => item.kind === "folder").length,
        report: items.filter((item) => item.kind === "report").length,
      },
    });
  }
  if (path === "/semantic-models/published") return reply([MODEL]);
  if (path === "/schema") return reply({ ...MODEL, snapshot_set_id: "a".repeat(64) });
  if (path === "/query" && req.method() === "POST") {
    const q = body();
    queryCalls.push(q);
    const rows =
      q.query.dimensions.length || q.query.timeDimensions?.length
        ? ROWS
        : [{ "asset_view.book_value": "987654321098765432.109", "asset_view.asset_count": "4" }];


    const data = rows.map((r, i) => ({
      ...r,
      ...Object.fromEntries(
        (q.query.measures ?? [])
          .filter((m) => !(m in r))
          .map((m) => [m, OVERLAY_VALUES[m]?.[i] ?? "0"]),
      ),
      ...Object.fromEntries(
        (q.post?.calculations ?? []).map((c) => [c.name, POST_VALUES[i] ?? "0"]),
      ),
    }));
    return reply({
      data,
      annotation: {},
      release_id: "rel1",
      snapshot_set_id: "a".repeat(64),
      next_cursor: null,
    });
  }
  if (path === "/query/sql") return reply({ sql: "SELECT 1", params: [] });

  if (path === "/semantic-models/valuation/lineage")
    return reply({
      name: "估值模型",
      native: {
        cubes: [
          {
            name: "assets",
            title: "资产",
            sql_table: "t.assets",
            dimensions: [
              { name: "asset_id", sql: '{CUBE}."asset_id"', type: "string", primary_key: true },
              { name: "asset_name", sql: '{CUBE}."asset_name"', type: "string" },
            ],
            measures: [{ name: "book_value", sql: '{CUBE}."book_value"', type: "sum" }],
          },
        ],
        views: [
          {
            name: "asset_view",
            cubes: [{ join_path: "assets", includes: ["asset_name", "book_value"] }],
          },
        ],
      },
      bindings: {},
      sources: { assets: "估值数据集 / 资产" },
    });
  if (path === "/filter-values")
    return reply({
      member: url.searchParams.get("member"),
      values: ["债券 A", "债券 B"],
      truncated: false,
    });
  const lib = path.match(/^\/spaces\/([^/]+)\/files(?:\/(.*))?$/);
  if (lib) {
    libCalls.push(
      `${req.method()} ${path.replace(/^\/spaces\/[^/]+/, "")} ${req.postData() ?? ""}`,
    );
    const [, sid, rest = ""] = lib;
    const parts = rest.split("/").filter(Boolean);
    if (parts[0] === "folders") return reply([]);
    if (!parts.length && req.method() === "GET")
      return reply({
        items: [...files.values()].filter(
          (f) => !url.searchParams.get("kind") || f.kind === url.searchParams.get("kind"),
        ),
        total: files.size,
        offset: 0,
        limit: 100,
      });
    if (!parts.length && req.method() === "POST") {
      const b = body();
      const f = {
        id: `chart${++seq}`,
        space_id: sid,
        parent_id: b.parent_id ?? null,
        name: b.name,
        kind: b.kind,
        path: "/" + b.name,
        revision: 1,
        latest_version: 0,
        published_version: null,
        created_by: "smoke",
        updated_by: "smoke",
        created_at: now(),
        updated_at: now(),
        deleted_at: null,
        expires_at: null,
        trash_root_id: null,
        source_file_id: null,
        document: b.document ?? null,
        versions: [],
      };
      files.set(f.id, f);
      return reply(f, 201);
    }
    const f = files.get(parts[0]);
    if (!f || f.deleted_at) return reply({ detail: "not found" }, 404);
    if (!parts[1] && req.method() === "DELETE") {

      if (body()?.expected_revision !== f.revision)
        return reply({ detail: "expected_revision" }, 422);
      f.deleted_at = now();
      return reply(null, 204);
    }
    if (parts[1] === "publish") {
      if (body()?.expected_revision !== f.revision) return reply({ detail: "stale revision" }, 409);
      f.published_version = f.latest_version;
      f.revision += 1;
      const { versions: _, ...out } = f;
      return reply(out);
    }
    const { versions, ...pub } = f;
    if (parts[1] === "draft") {
      const b = body();
      f.document = b.document;
      f.revision += 1;
      if (b.checkpoint)
        versions.unshift({
          version: ++f.latest_version,
          note: b.note || "",
          actor_id: "smoke",
          created_at: now(),
          reason: "save",
          document: structuredClone(b.document),
        });
      const { versions: _, ...out } = f;
      return reply(out);
    }
    if (parts[1] === "versions" && parts[2]) {
      const v = versions.find((x) => String(x.version) === parts[2]);
      return v ? reply(v) : reply({ detail: "no version" }, 404);
    }
    if (parts[1] === "versions") return reply(versions.map(({ document, ...v }) => v));
    return reply(pub);
  }
  return route.fallback();
});

const nextUpload = await captureDownloadUploads(page);

const fail = async (msg) => {
  await page.screenshot({
    path: process.env.SHOT_OUT || "/tmp/lightdash-smoke.png",
    fullPage: false,
  });
  console.error("FAIL:", msg);
  console.error(errors.slice(0, 40).join("\n"));
  await browser.close();
  process.exit(1);
};


function seedChart(name) {
  const doc = {
    kind: "chart",
    binding: { kind: "cube", model: MODEL, view_name: "asset_view" },
    config: {
      tableName: "valuation__asset_view",
      metricQuery: {
        exploreName: "valuation__asset_view",
        dimensions: ["asset_view_asset_name"],
        metrics: ["asset_view_book_value"],
        filters: {},
        sorts: [],
        limit: 500,
        tableCalculations: [],
      },
      chartConfig: { type: "table" },
      tableConfig: { columnOrder: [] },
    },
  };
  code.resources.set(`chart/seed_chart_${++seq}`, { definition: doc, name, version: 1 });
}




async function dashboardPhase() {

  const askModels = [];
  const chats = [];
  const assistantSession = () => ({
    id: "11111111-1111-1111-1111-111111111111",
    title: "",
    title_source: "auto",
    space_id: null,
    archived: false,
    created_at: now(),
    updated_at: now(),
    last_message_at: now(),
  });
  const sse = (events) =>
    events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
  await page.context().route("**/api/v1/assistant/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
    if (path === "/options")
      return route.fulfill({
        json: {
          models: askModels,
          modes: [
            {
              key: "ask",
              name: "Ask",
              description: "",
              default_model: null,
              examples: [],
              builtin: true,
              queries_data: true,
            },
          ],
          default_model: askModels[0]?.id ?? null,
          default_mode: "ask",
        },
      });
    if (path.endsWith("/context"))
      return route.fulfill({
        json: { used_tokens: 0, window: 128000, compacted: false, summary: null, kept_from: null },
      });
    if (path === "/sessions" && request.method() === "GET") return route.fulfill({ json: [] });

    if (path === "/memories" && request.method() === "GET")
      return route.fulfill({ json: { enabled: true, general: null, notice: null, work: [] } });
    if (path === "/config/skills/menu") return route.fulfill({ json: [] });
    if (/^\/sessions\/[^/]+$/.test(path) && request.method() === "GET")
      return route.fulfill({ json: { session: assistantSession(), messages: [] } });
    if (path === "/sessions" && request.method() === "POST")
      return route.fulfill({ status: 201, json: assistantSession() });
    if (path === "/chat" && request.method() === "POST") {
      chats.push(request.postDataJSON());
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
        body: sse([
          { type: "start" },
          { type: "start-step" },
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: "好的" },
          { type: "text-end", id: "t1" },
          { type: "finish-step" },
          { type: "finish" },
        ]),
      });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
  seedChart("估值明细");
  await page.goto(`${base}/reports`);
  await page.getByRole("button", { name: /^(新建报表|New report)$/ }).click();
  await page.getByLabel(/^(看板|Dashboard)$/).click();
  await page.getByLabel(/^(名称|Name)$/).fill("估值看板");
  await page.getByRole("button", { name: /^(确定|Confirm)$/ }).click();
  await page.waitForURL(/\/reports\?file=/, { timeout: 30000 });
  if (!repoReport("dashboard")) await fail("仓库里没有建出看板资源");
  const dashboardWrites = () =>
    code.writes.filter((w) => w.kind === "dashboard" && w.method === "PUT").length;
  await page.getByText("Dashboard is empty").waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "Edit dashboard" }).click();

  await page.getByRole("button", { name: "Add tile" }).first().click();
  await page.getByRole("menuitem", { name: /saved chart/i }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").first().click();
  await page.getByRole("option", { name: /估值明细/ }).click();
  await dialog.getByRole("button", { name: "Add" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Add tile" }).first().click();
  await page.getByRole("menuitem", { name: /markdown/i }).click();
  const md = page.getByRole("dialog");
  await md.getByRole("textbox", { name: /^Title$|^标题$/ }).fill("说明");

  await md
    .locator("textarea")
    .fill(
      '估值口径：**期末账面价值**\n\n<img src="https://evil.example/x.png"><iframe srcdoc="<b>x</b>"></iframe>',
    );
  await md.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText("期末账面价值").waitFor({ timeout: 10000 });

  await page.waitForTimeout(800);
  await page.keyboard.press("Control+z");
  for (let i = 0; i < 30 && (await page.getByText("期末账面价值").count()); i++)
    await page.waitForTimeout(100);
  if (await page.getByText("期末账面价值").count()) await fail("Ctrl+Z 没撤掉刚加的图块");
  await page.keyboard.press("Control+Shift+z");
  await page.getByText("期末账面价值").waitFor({ timeout: 10000 });
  console.log("dashboard: Ctrl+Z removes the new tile, Ctrl+Shift+Z brings it back");
  if (await page.locator(".lightdash-root iframe").count())
    await fail("Markdown 图块渲染出了 iframe（未清洗）");
  await page.getByRole("button", { name: "Add filter" }).click();
  await page.getByPlaceholder("Select a filter").click();
  await page
    .getByRole("option", { name: /资产名称/ })
    .first()
    .click();

  await page.getByRole("switch", { name: "Provide default value" }).check({ force: true });

  await page.getByPlaceholder("Start typing to filter results").click();
  await page.getByPlaceholder("Start typing to filter results").pressSequentially("债券");
  await page.getByRole("option", { name: "债券 A" }).click();
  await page.keyboard.press("Escape");
  const before = queryCalls.length;
  await page.getByRole("button", { name: "Apply" }).click();
  const filteredQuery = async () => {
    for (let i = 0; i < 60; i++) {
      const hit = queryCalls
        .slice(before)
        .find((q) => JSON.stringify(q.query.filters).includes("债券 A"));
      if (hit) return hit;
      await page.waitForTimeout(500);
    }
  };
  if (!(await filteredQuery())) await fail("加看板筛选后，图块取数请求里没有这个筛选");
  console.log("dashboard: tile query carries the dashboard filter");
  await page.waitForTimeout(1000);
  if (await page.locator('[data-slot="ask-ai-button"]').count())
    await fail("没有可用的大模型，图块上不该有“问 AI”按钮");
  console.log("dashboard: no ask-AI button while no AI model is available");
  const AMOUNT = "123,456,789,012,345,678.12";
  await page.getByText(AMOUNT).first().waitFor({ timeout: 30000 });
  const writes = dashboardWrites();
  await page.getByRole("button", { name: "Save changes" }).click();
  for (let i = 0; i < 60 && dashboardWrites() === writes; i++) await page.waitForTimeout(500);
  if (dashboardWrites() === writes) await fail("保存看板没有写进变更");
  const saved = repoReport("dashboard")[1].definition.config;
  if (saved.tiles.length !== 2) await fail(`保存后的看板图块数不对：${saved.tiles.length}`);
  const targets = saved.filters?.dimensions?.[0]?.tileTargets ?? {};
  const chartTile = saved.tiles.find((t) => t.type === "saved_chart");
  if (!targets[chartTile.uuid])
    await fail("保存后筛选没有定下图块映射：" + JSON.stringify(targets));
  console.log("dashboard: saved into the change, filter pinned to the chart tile");

  askModels.push({
    id: "1",
    label: "GPT X",
    is_default: true,
    context_window: 128000,
    max_output_tokens: 8192,
  });
  await page.reload();
  await page.getByText("期末账面价值").waitFor({ timeout: 60000 });
  await page.getByText(AMOUNT).first().waitFor({ timeout: 30000 });
  console.log("dashboard: reopened with tiles");


  const dashboardId = new URL(page.url()).searchParams.get("file");
  const tileButton = page.locator('[data-slot="ask-ai-button"]').first();
  await tileButton.waitFor({ timeout: 30000 });

  await page.locator(".react-grid-item").filter({ hasText: "估值明细" }).first().hover();
  await tileButton.click();
  const dock = page.locator('[data-slot="assistant-dock"]');
  await dock.waitFor({ state: "visible", timeout: 15000 });

  const chartTag = dock.locator('[data-slot="context-tag"]').filter({ hasText: /估值明细/ });
  await chartTag.waitFor({ timeout: 15000 });
  const tagText = await chartTag.innerText();
  if (!/Chart|图表/.test(tagText)) await fail("上下文标签应是“图表·估值明细”：" + tagText);
  const shortcuts = dock.locator('[data-slot="ask-suggestions"] button');
  if ((await shortcuts.count()) !== 4) await fail("图的快捷问题应有四条");
  await shortcuts.first().click();
  for (let i = 0; i < 60 && chats.length === 0; i++) await page.waitForTimeout(250);
  if (!chats.length) await fail("点了快捷问题，没有发出聊天请求");
  const asked = chats[0].context?.find((item) => item.kind === "chart");
  if (!asked) await fail("聊天请求的上下文里没有这张图：" + JSON.stringify(chats[0].context));
  if (asked.report !== dashboardId) await fail("上下文里没有所属看板的编号：" + asked.report);
  if (!JSON.stringify(asked.query?.query?.filters).includes("债券 A"))
    await fail("带的不是看板筛选之后的查询：" + JSON.stringify(asked.query));
  if (asked.query.model_id !== "valuation" || asked.query.view !== "asset_view")
    await fail("带的查询不是 Cube 原生形状");
  console.log("dashboard: ask AI on a tile carries the filtered query and the dashboard id");


  await page.getByRole("button", { name: "Dashboard actions" }).click();
  await page.locator('[data-slot="ask-ai-menu-item"]').click();
  await dock
    .locator('[data-slot="context-tag"]')
    .filter({ hasText: /估值看板/ })
    .waitFor({ timeout: 15000 });
  if ((await dock.locator('[data-slot="ask-suggestions"] button').count()) !== 3)
    await fail("看板的快捷问题应有三条");
  if (await dock.getByText("好的").count()) await fail("问 AI 应当新开对话，不混进上一段");
  console.log("dashboard: ask AI from the header opens a fresh conversation");
  await page.getByRole("button", { name: "Dashboard actions" }).click();


  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  for (let i = 0; i < 60 && repoReport("dashboard"); i++) await page.waitForTimeout(500);
  if (repoReport("dashboard")) await fail("删除看板没有从变更里删掉");
  await page.waitForURL(/\/reports$/, { timeout: 30000 });
  if (await page.getByText(/404|not found/i).count()) await fail("删除后出现了 404 页");
  console.log("dashboard: deleted in the change, back to the library");
}


async function finish(summary) {


  const DEV_WARNINGS =
    /forwardRef render functions|Unsupported style property|React does not recognize|Invalid attribute name|has been disposed|`immediatelyRender` defaults to false|changing an uncontrolled input to be controlled|cannot be a descendant of|cannot contain a nested|This will cause a hydration error|was preloaded using link preload but not used/;

  const HOST_JOBS = /status of 500 .* @ .*\/api\/v1\/jobs\?/;
  const known = errors.filter((e) => HOST_JOBS.test(e));
  if (known.length)
    console.log(`known: host /api/v1/jobs 500 ×${known.length}（开发库待 make migrate）`);

  const UNDEPLOYED =
    /status of 404 \(Not Found\) @ .*\/api\/v1\/spaces\/seed\/files\/[0-9a-f-]{36}/;
  const undeployed = errors.filter((e) => UNDEPLOYED.test(e));
  if (undeployed.length) console.log(`known: undeployed report metadata 404 ×${undeployed.length}`);
  const real = errors.filter(
    (e) => !DEV_WARNINGS.test(e) && !HOST_JOBS.test(e) && !UNDEPLOYED.test(e),
  );
  if (external.length) await fail("有外部请求：" + external.join(", "));
  if (real.length) await fail("有未处理的异常或报错：\n" + real.join("\n"));
  const off = queryCalls.filter((q) => !q.model_id || !q.view);
  if (off.length) await fail("有不是 Cube 原生查询形状的取数请求");
  console.log(summary);
  await browser.close();
}


const hostStyle = () =>
  page.evaluate(() => {
    const pick = (el) => {
      if (!el) return null;
      const c = getComputedStyle(el);
      return [c.fontFamily, c.fontSize, c.lineHeight, c.color, c.backgroundColor].join(" | ");
    };
    return {
      body: pick(document.body),
      sidebar: pick(document.querySelector('[data-sidebar="sidebar"]')),
      heading: pick(document.querySelector("main h1, main h2, header")),
    };
  });
if (STAGE === "i18n-dashboard") {
  code.resources.set("dashboard/draft_lang", {
    definition: { kind: "dashboard", binding: null, config: { tiles: [] } },
    name: "草稿语言测试",
    version: 1,
  });
  const dashDocument = () => code.resources.get("dashboard/draft_lang").definition;
  await page.goto(`${base}/reports?file=${reportIdOf("seed", "dashboard", "draft_lang")}`);
  await page.getByRole("button", { name: /编辑看板|Edit dashboard/ }).click();
  await page
    .getByRole("button", { name: /添加图块|Add tile/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /markdown/i }).click();
  const md = page.getByRole("dialog");

  await md.getByRole("textbox").first().fill("未保存的标题");
  await md.locator("textarea").fill("保留 **草稿内容**");
  await md.getByRole("button", { name: /^添加$|^Add$/ }).click();
  await page.getByText("草稿内容", { exact: true }).waitFor();
  const before = JSON.stringify(dashDocument());
  for (const locale of ["en", "ja", "ko", "fr", "de", "es", "pt-BR", "zh-CN"]) {
    await selectLocale(page, locale);
    await page.getByText("未保存的标题", { exact: true }).waitFor();
    await page.getByText("草稿内容", { exact: true }).waitFor();
    if (JSON.stringify(dashDocument()) !== before) await fail("语言切换保存了看板草稿");
  }
  await page.screenshot({ path: "/tmp/shuzi-i18n-dashboard-draft.png" });
  await finish(
    "Dashboard unsaved markdown title/content survived eight languages without save, remount or outbound requests",
  );

  process.exit(0);
}
if (STAGE === "i18n-graphic") {
  const f = seedChart("图形草稿");
  f.kind = "graphic";
  f.document = {
    kind: "graphic",
    binding: { kind: "dataset", dataset_id: "valuation", version: null },
    config: null,
  };
  let rowQueries = 0;
  await page.route("**/api/v1/table-data/rows", (route) => {
    rowQueries++;
    return route.fulfill({
      json: {
        columns: [
          { name: "group", type: "string", role: "dimension", label: "分组" },
          { name: "count", type: "integer", role: "metric", label: "数量" },
        ],
        rows: [
          ["A", "3"],
          ["B", "5"],
        ],
        version: "v1",
        semantic_revision: "rev1",
        execution_time_ms: 0,
      },
    });
  });
  await page.goto(`${base}/reports?file=${f.id}`);
  const dictionary = async (locale) =>
    JSON.parse(
      await readFile(new URL(`../i18n/locales/${locale}/host.json`, import.meta.url), "utf8"),
    );
  async function exportConfig(locale) {
    const t = await dictionary(locale);
    const uploaded = nextUpload();
    await page.getByRole("button", { name: t.m_429ea3af443d, exact: true }).click();
    return JSON.parse((await uploaded).text);
  }
  const before = await exportConfig("zh-CN");
  before.config[0].name = "未保存的用户图形草稿";
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles({
    name: "draft.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(before)),
  });
  await page.getByText("未保存的用户图形草稿", { exact: true }).first().waitFor();
  const snapshot = await exportConfig("zh-CN");
  const calls = rowQueries;
  await page
    .locator("[data-explorer-content]")
    .evaluate((el) => (el.dataset.localeSmoke = "same-graphic"));
  for (const locale of ["en", "ja", "ko", "fr", "de", "es", "pt-BR", "zh-CN"]) {
    await selectLocale(page, locale);
    const next = await exportConfig(locale);
    if (JSON.stringify(next) !== JSON.stringify(snapshot))
      await fail("Graphic Walker draft changed: " + locale);
    if (rowQueries !== calls) await fail("Graphic Walker locale reran query: " + locale);
    if (
      (await page.locator("[data-explorer-content]").getAttribute("data-locale-smoke")) !==
      "same-graphic"
    )
      await fail("Graphic editor subtree remounted");
  }
  await page.screenshot({ path: "/tmp/shuzi-i18n-graphic-draft.png" });
  await finish(
    "Graphic Walker: eight languages, imported user draft/config preserved, same editor, no extra data load",
  );
  process.exit(0);
}
if (STAGE === "i18n-perspective") {
  const f = seedChart("透视表草稿");
  f.kind = "perspective";
  f.document = {
    kind: "perspective",
    binding: { kind: "dataset", dataset_id: "valuation", version: null },
    config: null,
  };
  let rowQueries = 0;
  await page.route("**/api/v1/table-data/rows", (route) => {
    rowQueries++;
    return route.fulfill({
      json: {
        columns: [
          {
            name: "group",
            type: "string",
            role: "dimension",
            label: "分组",
            localizations: { en: { label: "Group" } },
          },
          {
            name: "count",
            type: "decimal",
            role: "metric",
            label: "数量",
            localizations: { en: { label: "Count" } },
          },
          {
            name: "amount",
            type: "decimal",
            role: "metric",
            label: "金额",
            localizations: { en: { label: "Amount" } },
          },
        ],
        rows: [
          ["large", "4294967296", "123.4500"],
          ["max", "9007199254740991", "0.0100"],
        ],
        version: "v1",
        semantic_revision: "rev1",
        execution_time_ms: 0,
      },
    });
  });
  await page.goto(`${base}/reports?file=${f.id}`);
  await page.locator("perspective-viewer").waitFor({ timeout: 60000 });
  await page.getByText("表格配置", { exact: true }).click();
  const group = page.locator("details select").nth(0);
  await group.selectOption(["group"]);
  await page.waitForFunction(async () => {
    const c = await document.querySelector("perspective-viewer").save();
    return c.group_by[0] === "group";
  });
  await page.evaluate(() => {
    window.biLocaleViewer = document.querySelector("perspective-viewer");
  });
  const callsBeforeLocale = rowQueries;
  const before = await page.evaluate(
    async () => await document.querySelector("perspective-viewer").save(),
  );
  for (const locale of ["en", "ja", "ko", "fr", "de", "es", "pt-BR", "zh-CN"]) {
    await selectLocale(page, locale);
    const languagePack = JSON.parse(
      await readFile(new URL(`../i18n/locales/${locale}/lightdash.json`, import.meta.url), "utf8"),
    );
    await page.getByText(languagePack.perspective_controls, { exact: true }).waitFor();
    const text = await group.locator("option[value=group]").innerText();
    if (text !== (locale === "en" ? "Group" : "分组")) await fail("字段标签没有随语言变化:" + text);
    const after = await page.evaluate(async () => ({
      same: window.biLocaleViewer === document.querySelector("perspective-viewer"),
      config: await document.querySelector("perspective-viewer").save(),
    }));
    if (!after.same || JSON.stringify(after.config) !== JSON.stringify(before))
      await fail("切语言重建 viewer 或丢失原生配置");
  }
  const raw = await page.evaluate(async () => {
    const table = await document.querySelector("perspective-viewer").getTable();
    const v = await table.view();
    const rows = await v.to_json();
    await v.delete();
    return rows;
  });
  if (JSON.stringify(raw.map((r) => r.amount)) !== JSON.stringify(["123.4500", "0.0100"]))
    await fail("金额精度变化");
  if (rowQueries !== callsBeforeLocale) await fail("语言切换重新取数:" + rowQueries);
  await page.screenshot({ path: "/tmp/shuzi-i18n-perspective-draft.png" });
  errors.splice(
    0,
    errors.length,
    ...errors.filter(
      (e) => !/Unknown browser detected|already registered|load\(table\).*deprecated/.test(e),
    ),
  );
  await finish(
    "Perspective controls use localized labels; public restore/save grouping survives locale switching on same viewer, no new data load, exact decimal strings",
  );

  process.exit(0);
}




if (STAGE === "comb-week") {
  const { mkdir, writeFile } = await import("node:fs/promises");
  const week = JSON.parse(await readFile(new URL("../lib/comb-week.json", import.meta.url)));
  const dir = process.env.SHOT_DIR || "/tmp/comb-week";
  await mkdir(dir, { recursive: true });
  for (let i = 1; i <= 200; i++)
    ROWS.push({
      "asset_view.asset_name": `资产 ${String(i).padStart(3, "0")}`,
      "asset_view.book_value": String(1000 * i + 0.5),
      "asset_view.asset_count": String(i % 7),
    });
  const query = (metrics) => ({
    exploreName: "valuation__asset_view",
    dimensions: ["asset_view_asset_name"],
    metrics,
    filters: {},
    sorts: [],
    limit: 500,
    tableCalculations: [],
  });
  const bar = {
    type: "cartesian",
    config: {
      layout: {
        xField: "asset_view_asset_name",
        yField: ["asset_view_book_value", "asset_view_asset_count"],
      },
      eChartsConfig: {
        series: ["asset_view_book_value", "asset_view_asset_count"].map((field) => ({
          type: "bar",
          encode: {
            xRef: { field: "asset_view_asset_name" },
            yRef: { field },
          },
        })),
      },
    },
  };
  const chart = (codeName, name, chartConfig, metrics) =>
    code.resources.set(`chart/${codeName}`, {
      definition: {
        kind: "chart",
        binding: { kind: "cube", model: MODEL, view_name: "asset_view" },
        config: {
          tableName: "valuation__asset_view",
          metricQuery: query(metrics),
          chartConfig,
          tableConfig: { columnOrder: [] },
        },
      },
      name,
      version: 1,
    });
  chart("cw_bar", "估值柱图", bar, ["asset_view_book_value", "asset_view_asset_count"]);
  chart("cw_table", "估值明细", { type: "table" }, [
    "asset_view_book_value",
    "asset_view_asset_count",
  ]);
  const tiles = [];
  for (let i = 0; i < 4; i++) {
    for (const [codeName, title, h] of [
      ["cw_bar", "估值柱图", 9],
      ["cw_table", "估值明细", 14],
    ])
      tiles.push({
        uuid: `33333333-3333-4333-8333-${String(tiles.length).padStart(12, "0")}`,
        type: "saved_chart",
        x: 0,
        y: tiles.reduce((y, t) => y + t.h, 0),
        w: 36,
        h,
        properties: { savedChartUuid: reportIdOf(SPACE_ID, "chart", codeName), chartName: title },
      });
  }
  code.resources.set("dashboard/cw_board", {
    definition: { kind: "dashboard", binding: null, config: { tiles } },
    name: "每周配色看板",
    version: 1,
  });

  for (const [kind, codeName, name] of [
    ["chart", "cw_bar", "估值柱图"],
    ["chart", "cw_table", "估值明细"],
    ["dashboard", "cw_board", "每周配色看板"],
  ]) {
    const id = reportIdOf(SPACE_ID, kind, codeName);
    files.set(id, {
      id,
      space_id: SPACE_ID,
      parent_id: null,
      name,
      kind,
      path: "/" + name,
      revision: 1,
      latest_version: 1,
      published_version: 1,
      created_by: "smoke",
      updated_by: "smoke",
      created_at: now(),
      updated_at: now(),
      deleted_at: null,
      expires_at: null,
      trash_root_id: null,
      source_file_id: null,
      document: null,
      versions: [],
    });
  }

  code.resources.set("workflow/visual", {
    definition: {
      name: "估值数据核对",
      description: "",
      schedule: null,
      error_handlers: [],
      lane: "",
      timeout_seconds: 0,
      spec: {
        nodes: [
          { id: "start", kind: "start", label: "开始", config: {}, position: { x: 100, y: 80 } },
          { id: "end", kind: "end", label: "结束", config: {}, position: { x: 100, y: 340 } },
        ],
        edges: [{ source: "start", target: "end" }],
      },
    },
    name: "估值数据核对",
    version: 1,
  });

  await page.route("**/api/v1/spaces/*/resources/report/*/access", (route) =>
    route.fulfill({
      json: {
        kind: "report",
        resource_id: decodeURIComponent(new URL(route.request().url()).pathname.split("/")[7]),
        space_id: SPACE_ID,
        inherit: true,
        revision: 1,
        grants: [],
        allowed_actions: ["view", "edit", "export"],
        platform_required_actions: [],
        explanation: [],
      },
    }),
  );
  const boardUrl = `${base}/reports?file=${reportIdOf(SPACE_ID, "dashboard", "cw_board")}`;


  await page.addInitScript(() => {
    if (sessionStorage.getItem("cw-keep")) return;
    for (const k of [
      "shuzi.design-theme",
      "shuzi.appearance-preset",
      "shuzi.appearance-scheme",
      "shuzi.color-mode",
    ])
      localStorage.removeItem(k);
  });
  const dateOf = (day) => new Date(2026, 11, 20 + day, 10, 0, 0);

  await page.clock.install({ time: dateOf(1) });





  const ratioOf = async (locator) => {
    const box = await locator.boundingBox();
    if (!box || box.width < 2 || box.height < 2) return null;
    const holder = (
      await locator.evaluateHandle((el) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode())
          if (n.textContent.trim() && n.parentElement.checkVisibility({ opacityProperty: true })) {
            const r = n.parentElement.getBoundingClientRect();
            if (r.width >= 2 && r.height >= 2) return n.parentElement;
          }
        return null;
      })
    ).asElement();
    const text = !!holder;
    const target = holder ?? (await locator.elementHandle());
    const png = (await target.screenshot({ animations: "disabled" })).toString("base64");
    const { color, size, weight, opacity } = await target.evaluate((t) => {
      const s = getComputedStyle(t);
      let opacity = 1;
      for (let el = t; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity);
      return { color: s.color, size: s.fontSize, weight: s.fontWeight, opacity };
    });
    const r = await page.evaluate(
      async ({ png, color, opacity }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        const count = new Map();
        for (let i = 0; i < data.length; i += 4) {
          const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
          count.set(key, (count.get(key) ?? 0) + 1);
        }
        const bgKey = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
        const bg = [(bgKey >> 16) & 255, (bgKey >> 8) & 255, bgKey & 255];
        const p = document.createElement("canvas").getContext("2d");
        p.fillStyle = `rgb(${bg.join(",")})`;
        p.fillRect(0, 0, 1, 1);
        p.globalAlpha = opacity;
        p.fillStyle = color;
        p.fillRect(0, 0, 1, 1);
        const fg = [...p.getImageData(0, 0, 1, 1).data].slice(0, 3);
        const lum = (rgb) => {
          const [r, g, b] = rgb.map((x) => {
            x /= 255;
            return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const hex = (rgb) => "#" + rgb.map((x) => x.toString(16).padStart(2, "0")).join("");
        const [a, b] = [lum(fg), lum(bg)];
        return {
          ratio: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100,
          fg: hex(fg),
          bg: hex(bg),
        };
      },
      { png, color, opacity },
    );
    return { ...r, text, size, weight, ...(opacity < 1 && { opacity }) };
  };
  const report = {
    contrast: [],
    status: [],
    statusSkipped: [],
    charts: [],
    scroll: [],
    checks: [],
  };



  const measure = async (where, day, mode, label, locator, { nontext = false } = {}) => {
    const el = locator.first();
    const min = nontext ? 3 : 4.5;
    if (!(await el.isVisible().catch(() => false))) {
      report.contrast.push({
        where,
        day,
        mode,
        label,
        min,
        ratio: null,
        reason: "元素找不到或不可见",
      });
      return;
    }
    const r = await ratioOf(el);
    if (r && !nontext && !r.text)
      report.contrast.push({
        where,
        day,
        mode,
        label,
        min,
        ...r,
        measured: r.ratio,
        ratio: null,
        reason: "按文字量，但元素里没有看得见的文字",
      });
    else report.contrast.push({ where, day, mode, label, min, ratio: null, ...r });
  };





  const opaque = async (dialog) => {
    const ok = await dialog
      .evaluate(
        (el) =>
          new Promise((resolve) => {
            const start = Date.now();
            const tick = () => {

              for (const a of document.getAnimations())
                try {
                  a.finish();
                } catch {}
              if (getComputedStyle(el).opacity === "1") resolve(true);
              else if (Date.now() - start > 30_000) resolve(false);
              else setTimeout(tick, 100);
            };
            tick();
          }),
      )
      .catch(() => false);
    if (!ok) await fail("弹窗 30 秒内没有变成不透明，量到的会是半透明叠加的颜色");
  };


  const measureSelected = async (where, day, mode, dialog) => {
    const radios = dialog.locator('[role="radio"][aria-checked="true"]');
    const n = await radios.count();
    if (!n) report.contrast.push({ where, day, mode, label: "选中的选项", ratio: null });
    for (let i = 0; i < n; i++) {
      const radio = radios.nth(i);
      const name = ((await radio.innerText()) || (await radio.getAttribute("value")) || "").trim();
      const bare = !(await radio.innerText()).trim();
      await measure(where, day, mode, `选中的选项：${name}`, radio, { nontext: bare });
      if (bare)
        await measure(
          where,
          day,
          mode,
          `选中的选项：${name} 的名字`,
          (await radio.getAttribute("id"))
            ? dialog.locator(`label[for="${await radio.getAttribute("id")}"]`)
            : radio.locator("xpath=ancestor::label[1]"),
        );
    }
  };
  const STATUS =
    /\b(?:text|bg)-(?:red|green|emerald|amber|yellow|orange|rose|sky|blue|lime|teal|cyan|violet|purple|pink|fuchsia|indigo)-\d{2,3}\b/;
  const statusElements = async (where, day, mode) => {
    const handles = await page.locator("[class*='text-'][class*='-'], [class*='bg-']").all();
    let n = 0;
    for (const h of handles) {
      const cls = (await h.getAttribute("class").catch(() => "")) ?? "";
      if (!STATUS.test(cls)) continue;
      if (!(await h.isVisible().catch(() => false))) continue;
      const text = ((await h.innerText().catch(() => "")) ?? "").trim();
      if (!text) continue;
      if (++n > 40) {
        console.log(`${where} 第 ${day} 天 ${mode}：状态色元素超过 40 个，只量了前 40 个`);
        break;
      }
      const row = {
        where,
        day,
        mode,
        cls: cls.match(new RegExp(STATUS, "g")).join(" "),
        text: text.slice(0, 20),
      };

      const r = await ratioOf(h).catch((e) => ({ ratio: null, error: e.message.split("\n")[0] }));
      if (r) report.status.push({ ...row, ...r });
      else report.statusSkipped.push({ ...row, reason: "小于 2px" });
    }
  };


  const STATUS_LIGHT = [
    "amber-500",
    "amber-600",
    "amber-700",
    "amber-800",
    "amber-900",
    "amber-950",
    "emerald-600",
    "emerald-700",
    "emerald-800",
    "sky-600",
    "sky-700",
    "sky-800",
    "sky-950",
    "violet-600",
    "violet-700",
    "violet-800",
    "orange-600",
    "orange-800",
    "green-600",
    "green-900",
    "blue-600",
    "yellow-600",
    "rose-700",
    "red-600",
    "red-800",
    "red-900",
    "pink-800",
    "fuchsia-600",
    "cyan-600",
  ];
  const STATUS_DARK = [
    "amber-50",
    "amber-200",
    "amber-300",
    "amber-400",
    "sky-100",
    "sky-200",
    "sky-300",
    "sky-400",
    "emerald-200",
    "emerald-300",
    "emerald-400",
    "emerald-500",
    "violet-200",
    "violet-300",
    "violet-400",
    "orange-200",
    "orange-400",
    "green-200",
    "green-500",
    "blue-400",
    "rose-300",
    "red-200",
    "pink-200",
    "fuchsia-400",
    "cyan-400",
  ];
  const probeStatus = async (day, mode) => {
    const rows = await page.evaluate(
      ({ names, dark }) => {
        const host = document.createElement("div");
        host.style.cssText = "position:fixed;left:0;top:0;z-index:99999;display:flex;gap:4px";
        const surfaces = ["bg-card", "bg-background", "bg-muted"];
        for (const s of surfaces) {
          const box = document.createElement("div");
          box.className = s;
          box.dataset.surface = s;
          for (const n of names) {
            const span = document.createElement("span");
            span.className = (dark ? "dark:text-" : "text-") + n;
            span.textContent = "Aa";
            span.dataset.name = (dark ? "dark:text-" : "text-") + n;
            box.appendChild(span);
          }
          host.appendChild(box);
        }
        document.body.appendChild(host);
        const p = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        const rgb = (c, under) => {
          p.clearRect(0, 0, 1, 1);
          if (under) {
            p.fillStyle = under;
            p.fillRect(0, 0, 1, 1);
          }
          p.fillStyle = c;
          p.fillRect(0, 0, 1, 1);
          return [...p.getImageData(0, 0, 1, 1).data].slice(0, 3);
        };
        const lum = (v) => {
          const [r, g, b] = v.map((x) => {
            x /= 255;
            return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const hex = (v) => "#" + v.map((x) => x.toString(16).padStart(2, "0")).join("");
        const out = [];
        for (const box of host.children) {
          const bgc = getComputedStyle(box).backgroundColor;
          const bg = rgb(bgc, "#ffffff");
          for (const span of box.children) {
            const fg = rgb(getComputedStyle(span).color, `rgb(${bg.join(",")})`);
            const [a, b] = [lum(fg), lum(bg)];
            out.push({
              surface: box.dataset.surface,
              cls: span.dataset.name,
              fg: hex(fg),
              bg: hex(bg),
              ratio: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100,
            });
          }
        }
        host.remove();
        return out;
      },
      { names: mode === "dark" ? STATUS_DARK : STATUS_LIGHT, dark: mode === "dark" },
    );
    for (const r of rows) report.status.push({ day, mode, ...r });
  };

  const exportOnly = !!process.env.EXPORT_ONLY;
  for (const mode of exportOnly ? [] : ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    for (let day = 1; day <= 7; day++) {
      await page.clock.setSystemTime(dateOf(day));
      const tag = `${day}-${week[day - 1].name}-${mode}`;

      await page.goto(boardUrl);
      await page.getByText("资产 001").first().waitFor({ timeout: 120_000 });
      await page.waitForTimeout(1500);
      const attrs = await page.evaluate(() => ({
        scheme: document.documentElement.dataset.scheme,
        day: document.documentElement.dataset.combDay,
        dark: document.documentElement.classList.contains("dark"),
      }));
      if (attrs.scheme !== "week" || attrs.day !== String(day) || attrs.dark !== (mode === "dark"))
        await fail(`${tag}：首屏属性不对 ${JSON.stringify(attrs)}`);


      const want = [week[day - 1][mode].c1, week[day - 1][mode].c2].map((c) => c.toLowerCase());

      const tileFills = () => {
        const p = document.createElement("canvas").getContext("2d");
        return [...document.querySelectorAll("[_echarts_instance_]")].map((chart) => [
          ...new Set(
            [...chart.querySelectorAll("path[fill]")]
              .map((el) => el.getAttribute("fill"))
              .filter((f) => f && f !== "none" && !f.startsWith("url"))
              .map((f) => {
                p.fillStyle = f;
                return p.fillStyle.toLowerCase();
              }),
          ),
        ]);
      };
      const complete = (tiles) =>
        tiles.length > 0 && tiles.every((f) => want.every((c) => f.includes(c)));
      let tiles = await page.evaluate(tileFills);
      for (let i = 0; i < 120 && !complete(tiles); i++) {
        await page.waitForTimeout(250);
        tiles = await page.evaluate(tileFills);
      }
      const drawn = complete(tiles);
      const got = want.filter((c) => tiles.length && tiles.every((f) => f.includes(c)));
      report.charts.push({
        day,
        mode,
        want,
        got,
        drawn,
        tiles: tiles.length,
        short: tiles.filter((f) => !want.every((c) => f.includes(c))).map((f) => f.slice(0, 6)),
      });
      await page.screenshot({ path: `${dir}/dashboard-${tag}.png` });
      await measure(
        "看板",
        day,
        mode,
        "表格正文 金额",
        page.locator("td").filter({ hasText: /^CN¥1,000\.50$/ }),
      );
      await measure(
        "看板",
        day,
        mode,
        "表格正文 td",
        page.locator("td").filter({ hasText: "资产 001" }),
      );

      if (await page.locator('[data-collapsible="icon"]').count()) {
        await page.locator('[data-sidebar="trigger"]').first().click();
        await page.locator('[data-collapsible="icon"]').waitFor({ state: "detached" });
        await page.evaluate(() =>
          document.getAnimations().forEach((a) => {
            try {
              a.finish();
            } catch {}
          }),
        );
      }
      await measure(
        "看板",
        day,
        mode,
        "侧栏菜单",
        page.locator('[data-slot="sidebar-menu-button"]:not([data-brand-home])'),
      );

      await measure(
        "看板",
        day,
        mode,
        "页头按钮（图标）",
        page.getByRole("button", { name: /编辑看板|Edit dashboard/ }),
        { nontext: true },
      );
      await measure("看板", day, mode, "次要文字", page.locator("main .text-muted-foreground"));
      await probeStatus(day, mode);

      const look = page.getByRole("button", { name: /^(外观|Appearance)$/ });
      if (
        !(await look
          .first()
          .isVisible()
          .catch(() => false))
      )
        await fail(`${tag}：看板页找不到外观按钮，看板上的弹窗那组量不到`);
      await look.first().click();
      const inApp = page.getByRole("dialog");
      await inApp.waitFor();
      await opaque(inApp);
      await page.screenshot({ path: `${dir}/dashboard-dialog-${tag}.png` });
      await measure("看板上的弹窗（磨砂）", day, mode, "标题", inApp.getByRole("heading"));
      await measure(
        "看板上的弹窗（磨砂）",
        day,
        mode,
        "次要文字",
        inApp.locator(".text-muted-foreground"),
      );
      await measureSelected("看板上的弹窗（磨砂）", day, mode, inApp);
      await page.keyboard.press("Escape");

      await page.goto(`${base}/login`, { waitUntil: "networkidle" });
      await page.screenshot({ path: `${dir}/login-${tag}.png` });

      await page.locator("input:not([type=password])").first().fill("demo");
      await page.locator("input[type=password]").fill("x");
      await measure("登录页", day, mode, "主按钮", page.locator("button[type=submit]"));
      await page.getByRole("button", { name: /^(外观|Appearance)$/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await opaque(dialog);
      await page.screenshot({ path: `${dir}/appearance-${tag}.png` });
      await measure("外观弹窗（磨砂）", day, mode, "标题", dialog.getByRole("heading"));
      await measure(
        "外观弹窗（磨砂）",
        day,
        mode,
        "次要文字",
        dialog.locator(".text-muted-foreground"),
      );
      await measureSelected("外观弹窗（磨砂）", day, mode, dialog);
      const frosted = await dialog.evaluate((el) => {
        const s = getComputedStyle(el);
        return s.backdropFilter || s.webkitBackdropFilter;
      });
      report.checks.push({ day, mode, dialogBackdrop: frosted });
      await page.keyboard.press("Escape");

      for (const [name, url] of [
        ["工作流", "/workflows/edit?id=visual"],
        ["任务中心", "/tasks"],
      ]) {
        await page.goto(`${base}${url}`, { waitUntil: "networkidle" }).catch(() => {});
        await page.waitForTimeout(800);
        await page.screenshot({ path: `${dir}/${url.split(/[/?]/)[1]}-${tag}.png` });
        await measure(name, day, mode, "次要文字", page.locator("main .text-muted-foreground"));
        await statusElements(name, day, mode);
      }
    }
  }


  const scrollFps = async (scheme) => {
    await page.evaluate((s) => {
      sessionStorage.setItem("cw-keep", "1");
      localStorage.setItem("shuzi.appearance-scheme", s);
    }, scheme);
    await page.goto(boardUrl);
    await page.getByText("资产 001").first().waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500);
    const result = {};
    for (const [label, target] of [
      ["长看板", "page"],
      ["大表格", "table"],
    ]) {
      const box =
        target === "page"
          ? { x: 900, y: 500 }
          : await page.locator("td").filter({ hasText: "资产 001" }).first().boundingBox();
      await page.mouse.move(box.x + 5, box.y + 5);
      const frames = page.evaluate(
        () =>
          new Promise((resolve) => {
            let n = 0;
            const start = performance.now();
            const tick = () => {
              n++;
              if (performance.now() - start < 3000) requestAnimationFrame(tick);
              else resolve(n / 3);
            };
            requestAnimationFrame(tick);
          }),
      );

      const before = await page.evaluate(() => {
        window.__cwScroll = new Map(
          [...document.querySelectorAll("*")].map((el) => [el, el.scrollTop]),
        );
        return [...window.__cwScroll.values()].reduce((s, t) => s + t, 0);
      });
      for (let i = 0; i < 20; i++) {
        await page.mouse.wheel(0, 300);
        await page.waitForTimeout(100);
      }
      const after = await page.evaluate(() =>
        [...document.querySelectorAll("*")].reduce((s, el) => s + el.scrollTop, 0),
      );
      result[label] = { fps: Math.round(await frames), scrolled: after - before };
      if (!(result[label].scrolled > 0))
        await fail(`${scheme}：${label}滚不动（scrolled ${after - before}）`);



      if (label === "长看板") {
        result.tabbar = await page.evaluate(() => {
          const moved = [...window.__cwScroll]
            .filter(([el, t]) => el.scrollTop !== t)
            .map(([el]) => el);
          const outer = moved.find((el) => !moved.some((o) => o !== el && o.contains(el)));
          const bar =
            document.querySelector(".app-chrome") ??
            document.querySelector('header[data-slot="workspace-toolbar"]');
          if (!bar || !outer) return { error: bar ? "没有容器滚动" : "找不到标签栏" };
          const gap = outer.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;

          const m = getComputedStyle(bar).backgroundColor.match(/^rgba?\(([^)]+)\)$/);
          const parts = m ? m[1].split(/[ ,/]+/).filter(Boolean) : [];
          const alpha = !m ? NaN : parts.length > 3 ? Number(parts[3]) : 1;
          const name = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "");
          return { container: name(outer), gap: Math.round(gap * 10) / 10, alpha };
        });
        const t = result.tabbar;
        if (t.error || !(t.gap >= -0.5 || t.alpha >= 1))
          await fail(`${scheme}：滚动后正文会从标签栏后面透出来 ${JSON.stringify(t)}`);
      }
    }
    await page.screenshot({ path: `${dir}/scrolled-${scheme}.png` });
    return result;
  };
  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.setSystemTime(dateOf(3));
  if (!exportOnly) {
    report.scroll.push({ scheme: "week", ...(await scrollFps("week")) });
    report.scroll.push({ scheme: "default", ...(await scrollFps("default")) });
  }

  if (!exportOnly) {

    await page.evaluate(() => localStorage.setItem("shuzi.appearance-scheme", "week-5"));
    await page.goto(`${base}/login`, { waitUntil: "networkidle" });
    const fixed = await page.evaluate(() => document.documentElement.dataset.scheme);
    report.checks.push({ fixedChoice: fixed });
    if (fixed !== "week-5") await fail("固定选的 week-5 被换掉了：" + fixed);
    await page.clock.setSystemTime(dateOf(4));
    await page.reload({ waitUntil: "networkidle" });
    const thursday = await page.evaluate(() => document.documentElement.dataset.scheme);
    report.checks.push({ fixedThursday: thursday });
    if (thursday !== "week-5") await fail("跨到周四，固定选的 week-5 被换掉了：" + thursday);


    await page.evaluate(() => localStorage.removeItem("shuzi.appearance-scheme"));
    await page.evaluate(() => sessionStorage.removeItem("cw-keep"));
    await page.goto(`${base}/embed?token=x`).catch(() => {});
    const embed = await page.evaluate(() => document.documentElement.dataset.scheme);
    report.checks.push({ embed });
    if (embed !== "week-1") await fail("嵌入页没有固定周一初芽：" + embed);
  }



  await page.clock.setSystemTime(dateOf(5));
  const uploads = [];
  await page.route("**/api/v1/downloads/files", async (route) => {
    uploads.push(route.request().postDataBuffer());
    await route.fulfill({
      status: 202,
      json: {
        id: `cw-${uploads.length}`,
        kind: "client_file",
        title: "x",
        format: "bin",
        status: "pending",
        created_at: now(),
        cancellable: true,
      },
    });
  });

  for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });

    if (process.env.EXPORT_SCHEME) {
      await page.goto(`${base}/login`);
      await page.evaluate((v) => {
        sessionStorage.setItem("cw-keep", "1");
        localStorage.setItem("shuzi.appearance-scheme", v);
      }, process.env.EXPORT_SCHEME);
    }
    await page.goto(boardUrl);
    await page.getByText("资产 001").first().waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500);
    const before = uploads.length;
    try {
      await page.getByTestId("dashboard-header-menu").click();
      await page
        .getByRole("menuitem", { name: /导出看板|Export dashboard/ })
        .click({ timeout: 10000 });
      await page
        .getByRole("dialog")
        .getByRole("radio", { name: /PNG|图片|Image/ })
        .first()
        .click({ force: true })
        .catch(() => {});
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /导出看板|Export dashboard/ })
        .click();
      const toasts = new Set();
      for (let i = 0; i < 240 && uploads.length === before; i++) {
        await page.waitForTimeout(500);
        for (const t of await page.locator("[data-sonner-toast]").allInnerTexts()) toasts.add(t);
        const frameText = await page.evaluate(
          () =>
            document
              .querySelector("[data-comb-export]")
              ?.outerHTML?.replace(/\s+/g, " ")
              .slice(0, 600) ?? "",
        );
        if (frameText) toasts.add("frame: " + frameText);
      }
      if (toasts.size) report.checks.push({ exportToasts: { mode, toasts: [...toasts] } });
      await page.screenshot({ path: `${dir}/export-after-${mode}.png` });
      const buf = uploads[before];
      const at = buf ? buf.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47])) : -1;
      if (at >= 0) {
        const png = buf.subarray(at);
        await writeFile(`${dir}/export-friday-${mode}.png`, png);
        const hits = await page.evaluate(
          async ({ b64, monday, friday }) => {
            const img = new Image();
            img.src = `data:image/png;base64,${b64}`;
            await img.decode();
            const c = document.createElement("canvas");
            c.width = img.width;
            c.height = img.height;
            const ctx = c.getContext("2d");
            ctx.drawImage(img, 0, 0);
            const d = ctx.getImageData(0, 0, c.width, c.height).data;
            const near = (i, hex) => {
              const v = parseInt(hex.slice(1), 16);
              return (
                Math.abs(d[i] - ((v >> 16) & 255)) < 4 &&
                Math.abs(d[i + 1] - ((v >> 8) & 255)) < 4 &&
                Math.abs(d[i + 2] - (v & 255)) < 4
              );
            };
            let m = 0,
              f = 0;
            for (let i = 0; i < d.length; i += 4) {
              if (near(i, monday)) m++;
              if (near(i, friday)) f++;
            }
            return { monday: m, friday: f, share: Math.round((m / (d.length / 4)) * 1e4) / 1e4 };
          },
          {
            b64: png.toString("base64"),
            monday: week[0][mode].page,
            friday: week[4][mode].page,
          },
        );
        report.checks.push({ exportPixels: { mode, ...hits } });
      } else report.checks.push({ exportPixels: `${mode}：没有截到上传的 PNG` });
    } catch (e) {
      report.checks.push({ exportPixels: `${mode}：导出没走通：` + e.message.split("\n")[0] });
    }
  }

  await writeFile(`${dir}/report.json`, JSON.stringify(report, null, 2));





  const bad = report.contrast.filter((c) => c.ratio === null || c.ratio < c.min);
  const badStatus = report.status.filter((c) => !(c.ratio >= 4.5));
  if (report.statusSkipped.length)
    console.log("状态色太小没量（不判）：", report.statusSkipped.length, "个");
  const badCharts = report.charts.filter((c) => !c.drawn || c.got.length < c.want.length);
  const exported = report.checks.filter((c) => "exportPixels" in c).map((c) => c.exportPixels);
  console.log("对比度不达标或量不到：", JSON.stringify(bad, null, 1));
  console.log("状态色不达标：", JSON.stringify(badStatus));
  console.log("图表没画完或缺色：", JSON.stringify(badCharts));
  console.log("滚动：", JSON.stringify(report.scroll));
  console.log("检查：", JSON.stringify(report.checks.filter((c) => !("dialogBackdrop" in c))));
  const problems = [];
  if (bad.length) problems.push(`对比度不达标或量不到 ${bad.length} 处`);
  if (badStatus.length) problems.push(`状态色不达标 ${badStatus.length} 处`);
  if ((!exportOnly && report.charts.length !== 14) || badCharts.length)
    problems.push(`图表采样 ${report.charts.length} 次、没画完或缺色 ${badCharts.length} 次`);
  if (
    exported.length !== 2 ||
    exported.some((e) => typeof e === "string" || !(e.share >= 0.01) || e.friday > 0)
  )
    problems.push("看板导出没有截到用周一配色的 PNG：" + JSON.stringify(exported));
  if (problems.length) await fail(problems.join("；"));
  await finish(`comb-week: 截图与 report.json 在 ${dir}`);
  process.exit(0);
}
await page.goto(`${base}/reports`);
await page.waitForLoadState("networkidle");

await page.locator('[data-sidebar="sidebar"]').first().waitFor();
const before = await hostStyle();




async function applyPhase() {
  const toast = (text) =>
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: new RegExp(`^${text}`) })
      .first();
  const kinds = () => code.writes.map((w) => `${w.kind}:${w.method}`);
  const createBoard = async (name) => {
    await page.goto(`${base}/reports`);
    await page.getByRole("button", { name: /^(新建报表|New report)$/ }).click();
    await page.getByLabel(/^(看板|Dashboard)$/).click();
    await page.getByLabel(/^(名称|Name)$/).fill(name);
    await page.getByRole("button", { name: /^(确定|Confirm)$/ }).click();
    await page.waitForURL(/\/reports\?file=/, { timeout: 30000 });
  };


  const sickId = reportIdOf("seed", "dashboard", "sick");
  code.resources.set("dashboard/sick", {
    definition: { kind: "dashboard", binding: null, config: { tiles: [] } },
    name: "Sick board",
    version: 1,
  });
  files.set(sickId, {
    id: sickId,
    space_id: "seed",
    parent_id: null,
    name: "Sick board",
    kind: "dashboard",
    path: "/Sick board",
    revision: 1,
    latest_version: 1,
    published_version: 1,
    created_by: "smoke",
    updated_by: "smoke",
    created_at: now(),
    updated_at: now(),
    deleted_at: null,
    expires_at: null,
    trash_root_id: null,
    source_file_id: null,
    document: null,
    versions: [],
  });
  code.setProblems([
    {
      kind: "dashboard",
      code: "sick",
      name: "Sick board",
      error_type: "metric",
      location: "tile",
      field: "gone",
      message: "Metric gone is missing",
    },
  ]);
  await page.goto(`${base}/reports`);
  const dot = page.getByTestId("report-problem-dot");
  await dot.first().waitFor({ timeout: 60000 });
  if ((await dot.count()) !== 1) await fail("只有有问题的那份报表带红点");
  const hint = await dot.first().getAttribute("title");
  if (!hint.startsWith("Metric gone is missing") || !hint.includes("c0ffee1"))
    await fail("红点的悬停文字不对：" + hint);
  await page
    .getByRole("row", { name: /Sick board/ })
    .locator(`[data-resource-menu-id="${sickId}"]`)
    .click();
  await page.getByRole("menuitem", { name: "Activity" }).click();
  const activity = page.getByTestId("history-dialog");
  await activity.getByText("No activity for this report yet").waitFor({ timeout: 15000 });
  await activity.getByText("Sick board").waitFor();
  await page.keyboard.press("Escape");
  await activity.waitFor({ state: "detached" });
  console.log("apply: problem dot on the report, per-report activity from the ⋯ menu");

  code.setApplyReady(true);
  await createBoard("Applied board");
  const applied = code.writes.filter((w) => w.kind === "apply");
  if (applied.length !== 1) await fail("新建看板应当是一次应用：" + JSON.stringify(kinds()));
  const [item] = applied[0].body.items;
  if (item.kind !== "dashboard" || item.op !== "save" || item.name !== "Applied board")
    await fail("应用的项不对：" + JSON.stringify(item));
  if (code.writes.some((w) => w.kind === "dashboard" && w.method === "PUT"))
    await fail("应用的看板不该写进草稿");
  if (code.changes.length) await fail("应用不该建草稿");
  await toast("Applied").waitFor({ timeout: 15000 });


  await page
    .getByText(/^(You haven’t saved any charts yet\.|Dashboard is empty\.)$/)
    .first()
    .waitFor({ timeout: 60000 });
  console.log("apply: new dashboard applied directly, no draft");
  await toast("Applied").getByRole("button", { name: "Undo" }).click();
  await toast("Undone").waitFor({ timeout: 15000 });
  const reverted = code.writes.find((w) => w.kind === "revert");
  if (reverted?.id !== "apply-1") await fail("撤销没有调 revert：" + JSON.stringify(kinds()));
  if (code.resources.has(`dashboard/${item.code}`)) await fail("撤销后看板还在");
  console.log("apply: undo from the toast reverts the apply");


  await createBoard("Second board");
  await toast("Applied").waitFor({ timeout: 15000 });
  await page.getByTestId("nav-history").click();
  const timeline = page.getByTestId("history-dialog");
  const second = timeline.locator('[data-testid=history-row][data-type="apply"]', {
    hasText: "Second board",
  });
  await second.waitFor({ timeout: 15000 });
  if (!/Saved live/.test(await second.innerText())) await fail("应用条目要标明是保存即生效");
  await second.getByRole("button", { name: "Undo this change" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Undo", exact: true }).click();
  await toast("Undone").waitFor({ timeout: 15000 });
  const lastRevert = code.writes.filter((w) => w.kind === "revert").at(-1);
  if (lastRevert?.id !== "apply-3") await fail("活动记录里的撤销没有调 revert：" + lastRevert?.id);
  await page.keyboard.press("Escape");
  console.log("apply: activity timeline lists the apply and undoes it");


  const draftId = code.openChange();
  code.handle("PUT", `/spaces/seed/code/changes/${draftId}/resources/dashboard/in_draft`, {
    definition: { kind: "dashboard", binding: null, config: { tiles: [] } },
    name: "Draft board",
    base: {},
  });
  await page.goto(`${base}/reports?file=${reportIdOf("seed", "dashboard", "in_draft")}`);
  await page.getByTestId("report-draft-banner").waitFor({ timeout: 60000 });
  console.log("apply: a dashboard in my draft shows the banner");


  const sick = code.handle("GET", "/spaces/seed/code/resources/dashboard/sick").body;
  code.handle("PUT", `/spaces/seed/code/changes/${draftId}/resources/dashboard/sick`, {
    definition: sick.definition,
    name: "Sick board",
    base: sick.files,
  });
  await page.goto(`${base}/reports`);
  const editing = page.getByTestId("report-editing-dot");
  await editing.first().waitFor({ timeout: 60000 });
  if ((await editing.count()) !== 1)
    await fail(`编辑中的小点应当只有 1 个，实际 ${await editing.count()}`);
  console.log("apply: the report in my draft has the editing dot in the list");


  code.setApplyReady(false, "publishing needs approval");
  const before = code.writes.filter((w) => w.kind === "apply").length;
  await createBoard("Later board");
  const put = code.writes.filter((w) => w.kind === "dashboard" && w.method === "PUT").at(-1);
  if (put?.body?.name !== "Later board") await fail("不能直接应用时应当存进草稿");
  if (code.writes.filter((w) => w.kind === "apply").length !== before)
    await fail("不能直接应用时不该调应用");
  console.log("apply: blocked space still saves into the draft");
}



if (STAGE === "fix") {
  const chart = {
    kind: "chart",
    binding: { kind: "cube", model: MODEL, view_name: "asset_view" },
    config: {
      tableName: "valuation__asset_view",
      metricQuery: {
        exploreName: "valuation__asset_view",
        dimensions: ["asset_view_asset_name"],
        metrics: ["asset_view_old_value"],
        filters: {},
        sorts: [],
        limit: 500,
        tableCalculations: [],
      },
      chartConfig: { type: "table" },
      tableConfig: { columnOrder: [] },
    },
  };
  code.resources.set("chart/fix_chart", { definition: chart, name: "坏图", version: 1 });
  code.resources.set("dashboard/fix_board", {
    definition: {
      kind: "dashboard",
      binding: null,
      config: {
        tiles: [
          {
            uuid: "22222222-2222-4222-8222-222222222222",
            type: "saved_chart",
            x: 0,
            y: 0,
            w: 18,
            h: 9,
            properties: {
              savedChartUuid: await reportIdOf("seed", "chart", "fix_chart"),
              chartName: "坏图",
            },
          },
        ],
      },
    },
    name: "修复看板",
    version: 1,
  });
  code.setProblems([
    {
      kind: "chart",
      code: "fix_chart",
      name: "坏图",
      error_type: "metric",
      location: "指标",
      field: "asset_view_old_value",
      message: "指标「asset_view_old_value」在模型里找不到",
      explore: "valuation__asset_view",
      suggestion: "asset_view_book_value",
      suggestion_label: "账面价值",
    },
  ]);
  await page.goto(`${base}/reports?file=${await reportIdOf("seed", "dashboard", "fix_board")}`);
  const notice = page.getByTestId("tile-missing-field");
  await notice.waitFor({ timeout: 120_000 });
  const shown = await notice.innerText();
  if (!/asset_view_old_value/.test(shown) || !/账面价值/.test(shown))
    await fail("图块上没有字段名或改名建议：" + shown);
  await notice.getByTestId("tile-fix").click();
  const dialog = page.getByTestId("fix-dialog");
  await dialog.waitFor();
  if (!/asset_view_book_value/.test(await dialog.getByTestId("fix-target").innerText()))
    await fail("修复弹窗没有默认选中建议");
  await dialog.getByTestId("fix-preview-button").click();
  await dialog
    .locator('[data-testid="fix-preview"][data-changed="true"]')
    .waitFor({ timeout: 30_000 });

  await page.keyboard.press("Escape");
  await page.goto(`${base}/reports?file=${await reportIdOf("seed", "chart", "fix_chart")}`);
  const edit = page.getByRole("button", { name: /^(编辑图表|Edit chart)$/ });
  await edit.first().waitFor({ timeout: 120_000 });
  await edit.first().click();
  await page.getByTestId("tree-fix").waitFor({ timeout: 60_000 });
  await page.getByTestId("tree-fix").click();
  await page.getByTestId("fix-dialog").waitFor();

  const expected =
    /FieldNotFoundError.*asset_view_old_value|status of 404 .*\/spaces\/seed\/files\//;
  errors.splice(0, errors.length, ...errors.filter((e) => !expected.test(e)));
  await finish(
    "Tile and field tree show the missing field with a fix; the dialog suggests the rename and previews the rewrite",
  );
  process.exit(0);
}


async function requestPhase() {
  code.setReviewRequired(true);
  const id = reportIdOf("seed", "dashboard", "plain");
  code.resources.set("dashboard/plain", {
    definition: { kind: "dashboard", binding: null, config: { tiles: [] } },
    name: "Plain board",
    version: 1,
  });
  files.set(id, {
    id,
    space_id: "seed",
    parent_id: null,
    name: "Plain board",
    kind: "dashboard",
    path: "/Plain board",
    revision: 1,
    latest_version: 1,
    published_version: 1,
    created_by: "smoke",
    updated_by: "smoke",
    created_at: now(),
    updated_at: now(),
    deleted_at: null,
    expires_at: null,
    trash_root_id: null,
    source_file_id: null,
    document: null,
    versions: [],
  });
  const rename = async (name) => {
    await page.goto(`${base}/reports`);
    await page
      .getByRole("row", { name: /Plain board/ })
      .locator(`[data-resource-menu-id="${id}"]`)
      .click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await page.locator("#report-name").fill(name);
    await page.getByRole("button", { name: /^(确定|Confirm)$/ }).click();
    await page.locator("#report-name").waitFor({ state: "detached", timeout: 15000 });
  };
  await rename("Plain board (v1)");
  for (let i = 0; i < 50 && code.reviewRequests.length < 1; i++) await page.waitForTimeout(100);
  const [first] = code.reviewRequests;
  if (!first) await fail("改名没有提交审批");
  const item = first.request.items[0];
  if (item.code !== "plain" || item.op !== "save" || item.name !== "Plain board (v1)")
    await fail("申请里的项不对：" + JSON.stringify(item));
  if (code.writes.some((w) => w.kind === "draft" || (w.kind === "dashboard" && w.method === "PUT")))
    await fail("审批空间里改报表不该写草稿");
  if (code.writes.some((w) => w.kind === "apply")) await fail("审批空间里不该直接应用");
  console.log("request: rename in an approval space submits a request, no draft");

  await rename("Plain board (v2)");
  for (let i = 0; i < 50 && code.reviewRequests.length < 2; i++) await page.waitForTimeout(100);
  if (code.reviewRequests.length !== 2) await fail("再改一次应当是第二条申请");
  if (first.state !== "withdrawn") await fail("同一份报表的上一条申请没有撤回：" + first.state);
  console.log("request: a second save withdraws the first request");

  await page.goto(`${base}/reports?file=${id}`);
  await page.getByText("Plain board (v2)").first().waitFor({ timeout: 60000 });
  await page.getByTestId("request-pending").waitFor({ timeout: 15000 });
  console.log("request: opening the report shows the requested version and a pending notice");
}

if (STAGE === "request") {
  await requestPhase().catch((e) => fail(e.stack ?? e.message));
  await finish(
    "report request: rename → request (no draft); re-save withdraws; reopen shows requested",
  );
  process.exit(0);
}
if (STAGE === "apply") {
  await applyPhase().catch((e) => fail(e.stack ?? e.message));
  await finish(
    "report apply: problem dot + per-report activity; create → applied + undo (toast, timeline); draft banner; blocked space → draft",
  );
  process.exit(0);
}
if (STAGE === "dashboard") {
  await dashboardPhase().catch((e) => fail(e.stack ?? e.message));
  await finish(
    "lightdash dashboard: create → saved-chart + markdown tiles → filter → save → reopen → delete",
  );
  process.exit(0);
}

await page.goto(`${base}/explore?model=valuation&view=asset_view`);
try {
  await page.getByText("资产名称").first().waitFor({ timeout: 60000 });
} catch {
  await fail("字段面板没出现");
}
console.log("stage explore: field panel visible");
if (STAGE === "i18n-format") {
  await page.getByText("资产名称", { exact: true }).first().hover();
  await page.getByRole("button", { name: "查看选项", exact: true }).first().click();
  await page.getByRole("menuitem", { name: /Count distinct|去重计数/ }).click();
  const modal = page.getByRole("dialog").last();
  await modal.getByRole("button", { name: "更多选项" }).click();
  await modal.getByRole("button", { name: /筛选/ }).click();
  await modal.getByRole("button", { name: /添加筛选/ }).click();
  await modal.getByRole("button", { name: "格式", exact: true }).click();
  await modal.getByLabel("格式类型", { exact: true }).click();
  const formatOptions = await page.getByRole("option").allTextContents();
  if (formatOptions.some((x) => /^(Default|Number|Currency|Percent|Bytes)/.test(x.trim())))
    await fail("格式类型仍显示英文：" + formatOptions);
  await page.getByRole("option", { name: "数值", exact: true }).click({ timeout: 3000 });
  await modal.getByLabel("数值缩写", { exact: true }).click();
  await page.getByRole("option", { name: "千（K）", exact: true }).click();
  await modal.locator('[data-path="customMetricLabel"]').fill("测试指标 A");
  await modal.locator('[data-path="format.prefix"]').fill("资产 <A>");
  await modal.getByRole("button", { name: /筛选/ }).click();
  const filter = modal.getByTestId("FilterRuleForm/filter-rule");
  await filter.getByRole("combobox").nth(1).click();
  await page.getByRole("option", { name: "包含", exact: true }).click();
  const filterInput = filter.locator('input:not([type="hidden"])').last();
  await filterInput.fill("债券 A");
  await filterInput.press("Tab");
  await modal.getByRole("button", { name: "格式", exact: true }).click();
  const draft = await modal
    .locator("input")
    .evaluateAll((xs) => xs.filter((x) => x.type === "hidden").map((x) => x.value));
  for (const locale of ["en", "ja", "ko", "fr", "de", "es", "pt-BR", "zh-CN"]) {

    await selectLocale(page, locale, true);
    const strings = JSON.parse(
      await readFile(new URL(`../i18n/locales/${locale}/lightdash.json`, import.meta.url), "utf8"),
    );
    await page
      .waitForFunction(
        ({ format }) => document.querySelector('[data-path="format.type"]')?.value === format,
        { format: strings.ui_number_913c1a62, operator: strings.native_filters_operators_include },
        { timeout: 10000 },
      )
      .catch(async () =>
        fail(
          "格式或筛选标签未更新：" +
            locale +
            " " +
            (await filter.locator('input[role="combobox"]').nth(1).inputValue()) +
            " expected=" +
            strings.native_filters_operators_include,
        ),
      );
    if (
      (await modal.locator('[data-path="format.type"]').inputValue()) !== strings.ui_number_913c1a62
    )
      await fail("格式类型未更新：" + locale);
    if (
      (await modal.locator('[data-path="format.compact"]').inputValue()) !==
      strings.format_thousands
    )
      await fail("缩写选项未更新：" + locale);
    if ((await modal.locator('[data-path="customMetricLabel"]').inputValue()) !== "测试指标 A")
      await fail(
        "指标名称丢失：" +
          locale +
          " " +
          (await modal.locator('[data-path="customMetricLabel"]').inputValue()),
      );
    if ((await modal.locator('[data-path="format.prefix"]').inputValue()) !== "资产 <A>")
      await fail("用户前缀被改写：" + locale);
    const values = await modal
      .locator("input")
      .evaluateAll((xs) => xs.filter((x) => x.type === "hidden").map((x) => x.value));
    if (JSON.stringify(values) !== JSON.stringify(draft))
      await fail("语言切换改变了格式或筛选 ID：" + locale);
    await modal.locator('[data-path="format.type"]').click();
    const labels = await page.getByRole("option").allTextContents();
    if (!labels.includes(strings.format_bytes_si) || !labels.includes(strings.format_bytes_iec))
      await fail("字节格式类型未翻译：" + locale);
    await modal.locator('[data-path="customMetricLabel"]').click();

    await modal.locator('button[aria-controls$="-panel-filters"]').click();
    await filter.getByRole("combobox").nth(1).waitFor();
    if (
      (await filter.getByRole("combobox").nth(1).inputValue()) !==
      strings.native_filters_operators_include
    )
      await fail("筛选操作符未更新：" + locale);
    if (!(await filter.innerText()).includes("债券 A")) await fail("筛选业务值丢失：" + locale);
    await modal.locator('button[aria-controls$="-panel-format"]').click();
    console.log("custom metric format/filter draft preserved:", locale);
  }
  await page.screenshot({ path: "/tmp/shuzi-i18n-custom-metric.png" });
  await finish("i18n custom metric formats and filters");
  process.exit(0);
}
if (STAGE === "i18n") {
  await page.getByText("资产名称", { exact: true }).first().click();
  await page.getByText("账面价值", { exact: true }).first().click();
  await page.getByTestId("RefreshButton/RunQueryButton").first().click();
  await page
    .getByText("123,456,789,012,345,678.12")
    .first()
    .waitFor({ timeout: 30000 })
    .catch((e) => fail(e.message + JSON.stringify(queryCalls)));
  const calls = queryCalls.length;
  const toggle = page.getByTestId("language-switcher");
  await selectLocale(page, "en");
  await page
    .getByRole("button", { name: /run query/i })
    .first()
    .waitFor();
  await page.getByText("123,456,789,012,345,678.12").first().waitFor();
  await page.waitForTimeout(500);
  if (queryCalls.length !== calls) await fail("locale switch reran the chart query");
  await selectLocale(page, "zh-CN");
  await page.getByText("123,456,789,012,345,678.12").first().waitFor();
  for (const language of ["ja", "ko", "fr", "de", "es", "pt-BR"]) {
    await selectLocale(page, language);
    await page.getByText("123,456,789,012,345,678.12").first().waitFor();
    if (queryCalls.length !== calls) await fail("locale switch reran chart query: " + language);
  }
  await selectLocale(page, "zh-CN");
  await page.screenshot({ path: "/tmp/shuzi-i18n-bi.png" });
  await finish(
    "i18n BI chart: selected fields/results/decimal precision preserved through language toggles, no extra query",
  );
  process.exit(0);
}

if (STAGE === "undo") {

  await page.waitForTimeout(1000);
  await page.getByText("资产名称", { exact: true }).first().click();
  await page.waitForTimeout(700);
  await page.getByText("账面价值", { exact: true }).first().click();
  await page.waitForTimeout(700);
  const controls = page.locator('[data-slot="undo-controls"]').first();
  const currentStep = async () => {
    await controls.getByRole("button", { name: "Action history" }).click();
    const text = await page.locator('[role="menuitem"][data-current]').innerText();
    await page.keyboard.press("Escape");
    return text;
  };
  if (!/Added field: 账面价值/i.test(await currentStep()))
    await fail("动作列表没写出加了「账面价值」");
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(300);
  if (!/Added field: 资产名称/i.test(await currentStep())) await fail("Ctrl+Z 没退回上一步");
  await page.keyboard.press("Control+Shift+z");
  await page.waitForTimeout(300);
  if (!/Added field: 账面价值/i.test(await currentStep())) await fail("Ctrl+Shift+Z 没前进");
  await finish(
    "explore undo: each field pick is a step, Ctrl+Z / Ctrl+Shift+Z move through the action list",
  );
  process.exit(0);
}

if (STAGE === "query-api") {


  await page.getByText("资产名称", { exact: true }).first().click();
  await page.getByText("账面价值", { exact: true }).first().click();
  await page.getByTestId("RefreshButton/RunQueryButton").first().click();
  await page.getByText("123,456,789,012,345,678.12").first().waitFor({ timeout: 30000 });

  await page.getByRole("button", { name: "Lineage & API" }).click();
  const sheet = page.getByRole("dialog", { name: "Lineage & API" });
  await sheet.getByText("Last run query: valuation · asset_view").waitFor();
  const graph = sheet.getByRole("region", { name: "Data flow graph" });
  await graph.locator('.react-flow__node[data-id="member:assets.book_value"]').waitFor();
  await graph.getByText("估值数据集 / 资产").waitFor();
  await sheet.getByRole("tab", { name: "Generated SQL" }).click();
  await sheet.locator(".cm-content", { hasText: "SELECT 1" }).waitFor();
  await sheet.getByRole("tab", { name: "REST API" }).click();
  const curl = await sheet.locator("figure", { hasText: "curl" }).locator("code").innerText();
  if (!curl.includes('"asset_view.book_value"') || /release_id|snapshot_set_id/.test(curl))
    await fail("REST API 写法不对：" + curl);
  if (await sheet.getByText("draft preview").count()) await fail("线上查询不该写草稿提示");
  await sheet.getByRole("tab", { name: "SQL API" }).click();
  await sheet
    .getByText(/MEASURE\(book_value\)/)
    .first()
    .waitFor();
  await sheet.getByRole("tab", { name: "GraphQL API" }).click();
  await sheet.getByText(/The GraphQL API is not exposed/).waitFor();
  await finish("explore query api: lineage, generated SQL, REST / SQL API, GraphQL reason");
  process.exit(0);
}

if (STAGE === "explore") {
  console.log(errors.slice(0, 40).join("\n"));
  await page.screenshot({ path: process.env.SHOT_OUT || "/tmp/lightdash-smoke.png" });
  await browser.close();
  process.exit(0);
}


const DIGITS = "123,456,789,012,345,678.12";
await page.getByText("资产名称", { exact: true }).first().click();
await page.getByText("账面价值", { exact: true }).first().click();
await page
  .getByRole("button", { name: /run query/i })
  .first()
  .click();
try {
  await page.getByText(DIGITS, { exact: false }).first().waitFor({ timeout: 30000 });
} catch {
  await fail("结果表里没有逐位正确的金额");
}
const cell = await page.getByText(DIGITS, { exact: false }).first().textContent();
if (!cell?.includes(DIGITS) || cell.includes("680") || cell.includes(".13"))
  await fail("金额不对：" + cell);
console.log("stage run: table shows", cell.trim());

const TOTAL = "987,654,321,098,765,432.10";
try {
  await page.getByText(TOTAL, { exact: false }).first().waitFor({ timeout: 30000 });
} catch {
  const footer = await page
    .locator("tfoot")
    .first()
    .textContent()
    .catch(() => "(no tfoot)");
  await fail(
    "合计行没有逐位正确的金额；页脚：" +
      footer +
      "；/query 调用：" +
      JSON.stringify(queryCalls.map((q) => q.query.dimensions)),
  );
}
console.log(
  "stage run: total shows",
  (await page.getByText(TOTAL, { exact: false }).first().textContent())?.trim(),
);
if (STAGE === "run") {
  console.log(errors.slice(0, 40).join("\n"));
  await page.screenshot({ path: process.env.SHOT_OUT || "/tmp/lightdash-smoke.png" });
  await browser.close();
  process.exit(0);
}


await page.getByText("Chart", { exact: true }).first().click();
const canvas = page.locator("[_echarts_instance_]").first();
await canvas.waitFor({ timeout: 30000 });

const box = await canvas.boundingBox();
let tooltip = "";
for (const [fx, fy] of [
  [0.35, 0.55],
  [0.33, 0.6],
  [0.38, 0.5],
]) {
  await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
  await page.waitForTimeout(600);
  tooltip =
    (await page
      .locator("div")
      .filter({ hasText: "账面价值" })
      .filter({ hasText: "债券 A" })
      .last()
      .textContent()
      .catch(() => "")) ?? "";
  if (tooltip.includes(DIGITS)) break;
}
if (!tooltip.includes(DIGITS)) await fail("tooltip 里没有逐位正确的金额：" + tooltip.slice(0, 200));
console.log("stage chart: tooltip shows", tooltip.match(/CN¥[\d,.]+|¥[\d,.]+/)?.[0]);
if (STAGE === "chart") {
  console.log(errors.slice(0, 40).join("\n"));
  await page.screenshot({ path: process.env.SHOT_OUT || "/tmp/lightdash-smoke.png" });
  await browser.close();
  process.exit(0);
}


await page
  .getByRole("button", { name: /save chart/i })
  .first()
  .click();
const dialog = page.getByRole("dialog").last();
try {
  await dialog.waitFor({ timeout: 15000 });
} catch {
  await fail("保存弹窗没出现");
}
await dialog.getByRole("textbox").first().fill("估值图");
if (STAGE === "save-dialog") {
  console.log(errors.slice(0, 40).join("\n"));
  await page.screenshot({ path: process.env.SHOT_OUT || "/tmp/lightdash-smoke.png" });
  await browser.close();
  process.exit(0);
}

await dialog.getByRole("button", { name: /^next$/i }).click();
await page.waitForTimeout(800);
if (STAGE === "save-space") {
  console.log(errors.slice(0, 40).join("\n"));
  await page.screenshot({ path: process.env.SHOT_OUT || "/tmp/lightdash-smoke.png" });
  await browser.close();
  process.exit(0);
}
await page
  .getByRole("dialog")
  .last()
  .getByRole("button", { name: /^save$/i })
  .last()
  .click();
try {
  await page.waitForURL(/\/reports\?file=/, { timeout: 30000 });
} catch {
  await fail("保存后没有跳到报表目录：" + page.url());
}
const savedChart = repoReport("chart");
if (!savedChart || savedChart[1].name !== "估值图") await fail("仓库里没有保存下来的图表");
if (!code.changes[0]?.pending) await fail("保存没有记进当前变更");
console.log("stage save:", page.url().replace(base, ""), "chart:", savedChart[0]);


await page.reload();


await page
  .getByText("Results", { exact: true })
  .first()
  .dispatchEvent("click", undefined, { timeout: 60000 });
try {
  await page.getByText(DIGITS, { exact: false }).first().waitFor({ timeout: 60000 });
} catch {
  await fail("重新打开后结果表里没有逐位正确的金额");
}
console.log(
  "stage reopen: table shows",
  (await page.getByText(DIGITS, { exact: false }).first().textContent())?.trim(),
);
await page.screenshot({ path: process.env.SHOT_OUT || "/tmp/lightdash-smoke.png" });



if (await page.getByRole("button", { name: /^(发布|Publish)$/, exact: true }).count())
  await fail("图表页顶栏还有发布按钮");
console.log("stage publish: no publish button, saved into the change instead");



await page.getByText("Chart", { exact: true }).first().click();
await page.getByRole("button", { name: "Chart actions" }).first().waitFor({ timeout: 30000 });
await page.getByRole("button", { name: "Chart actions" }).first().click();
await page.getByRole("menuitem", { name: /^delete$/i }).click();
const confirm = page
  .getByRole("dialog")
  .filter({ hasText: /delete chart/i })
  .last();
await confirm.getByRole("button", { name: /^delete$/i }).click();
try {
  await page.waitForURL((u) => u.pathname === "/reports" && !u.search.includes("file="), {
    timeout: 30000,
  });
} catch {
  await fail("删除后没有回到报表目录：" + page.url());
}

for (let i = 0; i < 50 && repoReport("chart"); i++) await page.waitForTimeout(200);
if (repoReport("chart"))
  await fail("图表没有从变更里删掉；仓库写记录：" + JSON.stringify(code.writes.slice(-4)));
if (await page.getByText(/404|not found/i).count()) await fail("出现了 404 页");
console.log("stage delete: chart deleted in the change, back to", page.url().replace(base, ""));



await page.waitForTimeout(500);
const lightdashCssLoaded = await page.evaluate(() =>
  [...document.styleSheets].some((sheet) => {
    try {
      return [...sheet.cssRules].some((r) => r.cssText.includes(".lightdash-root"));
    } catch {
      return false;
    }
  }),
);
if (!lightdashCssLoaded) await fail("文档里没有 Lightdash 的样式：这条检查比对不出任何东西");
const after = await hostStyle();
if (JSON.stringify(before) !== JSON.stringify(after))
  await fail(
    "宿主样式被 Lightdash 改了：\n" +
      JSON.stringify(before, null, 1) +
      "\n→\n" +
      JSON.stringify(after, null, 1),
  );



await page.goto(`${base}/explore?model=valuation&view=asset_view`);
await page.getByText("资产名称", { exact: true }).first().waitFor({ timeout: 60000 });
await page.getByText("资产名称", { exact: true }).first().click();
await page.getByText("账面价值", { exact: true }).first().click();
const nameNode = page.getByText("资产名称", { exact: true }).first();
await nameNode.hover();
await page.getByRole("button", { name: "View options" }).first().click();
await page.getByRole("menuitem", { name: "Count distinct" }).click();
await page
  .getByRole("dialog")
  .getByRole("button", { name: /^create$/i })
  .click();
await page
  .getByRole("button", { name: /run query/i })
  .first()
  .dispatchEvent("click");
try {
  await page.getByText(DIGITS, { exact: false }).first().waitFor({ timeout: 30000 });
} catch {
  await fail("加了自定义指标后结果表没出来");
}
await page
  .getByRole("columnheader")
  .filter({ hasText: "账面价值" })
  .getByRole("button", { name: "Context menu" })
  .dispatchEvent("click");
await page.getByRole("menuitem", { name: "Percent of column total" }).click();
await page
  .getByRole("button", { name: /run query/i })
  .first()
  .dispatchEvent("click");
try {
  await page.getByText("99.99%", { exact: false }).first().waitFor({ timeout: 30000 });
} catch {
  await fail("占列合计没显示成 99.99%");
}

const withOverlay = queryCalls.filter((q) => q.overlay && q.query.dimensions.length).at(-1);
const m0 = withOverlay?.overlay?.measures?.[0];
const c0 = withOverlay?.overlay?.calculations?.[0];
if (m0?.aggregation !== "count_distinct" || m0?.base !== "asset_name")
  await fail(
    "自定义指标没翻译成 count_distinct(asset_name)：" + JSON.stringify(withOverlay?.overlay),
  );
if (c0?.kind !== "percent_of_total" || c0?.measure !== "book_value")
  await fail(
    "占列合计没翻译成 percent_of_total(book_value)：" + JSON.stringify(withOverlay?.overlay),
  );
if (
  !withOverlay.query.measures.includes("asset_view.x_m0") ||
  !withOverlay.query.measures.includes("asset_view.x_c0")
)
  await fail("查询的度量里没有叠加成员：" + JSON.stringify(withOverlay.query.measures));
console.log("overlay: custom metric + quick calc → overlay request, 99.99% shown");



await page.locator('[data-tour-anchor="add-table-calculation"]').first().dispatchEvent("click");
const calcDialog = page.getByRole("dialog").last();
await calcDialog.getByTestId("table-calculation-name-input").fill("万元");
await calcDialog.locator(".ProseMirror").first().click();
await page.keyboard.type("asset_view_book_value / 10000");
await calcDialog.getByTestId("table-calculation-save-button").click();
await page
  .getByRole("button", { name: /run query/i })
  .first()
  .dispatchEvent("click");
try {
  await page
    .getByText("12,345,678,901,234.56", { exact: false })
    .first()
    .waitFor({ timeout: 30000 });
} catch {
  await fail("公式表计算的结果没显示出来");
}
const withPost = queryCalls.filter((q) => q.post && q.query.dimensions.length).at(-1);
const formulaSql = withPost?.post?.calculations?.[0]?.sql;
if (formulaSql !== 'shuzi_div("asset_view.book_value", 10000)')
  await fail("公式没编译成精确除法：" + JSON.stringify(withPost?.post));
console.log("post-process: formula table calc → post request (shuzi_div), value shown");


await page.getByText("Chart", { exact: true }).first().click();
if (!(await page.getByRole("button", { name: /Close configure/i }).count()))
  await page.getByRole("button", { name: "Configure" }).first().dispatchEvent("click");
const CHART_TYPES = [
  "Pie chart",
  "Funnel chart",
  "Treemap",
  "Gauge",
  "Big value",
  "Line chart",
  "Area chart",
  "Scatter chart",
  "Horizontal bar chart",
  "Table",
  "Bar chart",
];
for (const label of CHART_TYPES) {
  const change = page.getByRole("button", { name: /^(Change chart type|Change)$/ }).first();
  if (await change.count()) await change.dispatchEvent("click");
  const option = page
    .locator("[aria-pressed]")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .first();
  try {
    await option.waitFor({ timeout: 15000 });
  } catch {
    await fail(`图表类型选单里没有 ${label}`);
  }
  if (
    label === "Pie chart" &&
    (await page.locator("[aria-pressed]").filter({ hasText: /^Map$/ }).count())
  )
    await fail("地图还在图表类型选单里（底图瓦片是外部请求）");
  await option.dispatchEvent("click");
  await page.waitForTimeout(1000);
}
console.log(`chart types: ${CHART_TYPES.length} switched, map hidden`);


await page.locator('[data-tour-anchor="export-results"]').first().dispatchEvent("click");
const chooser = page.getByRole("button", { name: "Download data" }).first();
if (await chooser.count()) await chooser.dispatchEvent("click");
const downloadPromise = nextUpload();
await page
  .getByRole("button", { name: /^Download$/ })
  .first()
  .dispatchEvent("click");
let csvText = "";
try {
  csvText = (await downloadPromise).text;
} catch (e) {
  await fail("导出 CSV 没有下载：" + e);
}
if (!/123,?456,?789,?012,?345,?678/.test(csvText))
  await fail("导出的 CSV 里没有 18 位金额：" + csvText.slice(0, 300));
console.log("export: csv downloaded, 18-digit amount intact");

await dashboardPhase().catch((e) => fail(e.stack ?? e.message));
await finish(
  "lightdash chart: explore → run → total → bar tooltip → save into the change → reopen → no publish → delete → overlay members → formula post-process → all chart types → csv export → dashboard (tiles, filter, save, reopen, delete), decimals exact; host styles intact",
);
