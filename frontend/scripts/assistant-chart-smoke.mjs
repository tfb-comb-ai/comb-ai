














import assert from "node:assert/strict";
import { chromium } from "playwright";

import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const SID = "22222222-2222-2222-2222-222222222222";
const AMOUNT = "123456789012345678.129";
const QUERY = {
  model_id: "valuation",
  view: "v",
  query: { dimensions: ["v.region"], measures: ["v.amount"], limit: 100 },
};
const RESULT = {
  data: [
    { "v.region": "华东", "v.amount": AMOUNT },
    { "v.region": "华北", "v.amount": "88.5" },
    { "v.region": "华南", "v.amount": "7" },
  ],
  annotation: {},
  release_id: "r1",
  snapshot_set_id: "s1",
};

const QUERY_SHARE = {
  ...QUERY,
  query: { ...QUERY.query, measures: ["v.amount", "v.x_share"] },
  overlay: {
    calculations: [{ kind: "percent_of_total", name: "x_share", label: "占比", measure: "amount" }],
  },
};
const RESULT_SHARE = {
  ...RESULT,
  data: RESULT.data.map((row, i) => ({ ...row, "v.x_share": ["0.9", "0.07", "0.03"][i] })),
};
const META = {
  id: "valuation",
  name: "估值模型",
  semantic_revision: "r1",
  views: ["v"],
  release_id: "r1",
  artifact_id: "a1",
  snapshot_set_id: "s1",
  members: [
    {
      name: "v",
      title: "视图",
      description: "",
      measures: [
        {
          name: "amount",
          label: "金额",
          type: "number",
          agg_type: "sum",
          format: "currency",
          description: "",
        },
      ],
      dimensions: [
        {
          name: "region",
          label: "区域",
          type: "string",
          description: "",
          format: null,
          agg_type: null,
        },
      ],
    },
  ],
};
const CHARTS = {
  column: { version: 1, type: "column", x: "v.region", y: [{ member: "v.amount" }] },
  pie: {
    version: 1,
    type: "pie",
    x: "v.region",
    y: [{ member: "v.amount" }],
    style: { donut: true },
  },
  share: { version: 1, type: "column", x: "v.region", y: [{ member: "v.amount" }] },
  custom: {
    version: 1,
    type: "custom",
    spec: {
      mark: { type: "bar" },
      encoding: {
        x: { field: "v_region", type: "nominal" },
        y: { field: "v_amount", type: "quantitative" },
      },
    },
  },

  hostile: {
    version: 1,
    type: "custom",
    spec: {
      usermeta: {
        embedOptions: {
          renderer: "svg",
          tooltip: true,
          actions: true,
          loader: { baseURL: "https://evil.example/" },
        },
      },
      config: {
        events: { globalCursor: true },
        signals: [{ name: "q", value: "", bind: { input: "text", name: "q", placeholder: "q" } }],
      },
      params: [{ name: "p", value: 1, bind: { input: "range", min: 0, max: 10, name: "p" } }],
      mark: {
        type: "bar",
        tooltip: { content: "data" },
        fill: "url(https://evil.example/fill.png)",
        stroke: "url(https://evil.example/stroke.png)",
        strokeWidth: 4,
        cursor: "url(https://evil.example/cursor.png), pointer",
      },
      encoding: {
        x: { field: "v_region", type: "nominal" },
        y: { field: "v_amount", type: "quantitative" },
      },
    },
  },

  interactive: {
    version: 1,
    type: "custom",
    spec: {
      params: [
        { name: "sel", select: { type: "point", fields: ["v_region"] }, bind: "legend" },
        { name: "zoom", select: { type: "interval", encodings: ["x"] }, bind: "scales" },
      ],
      mark: { type: "point", filled: true, size: 400 },
      encoding: {
        x: { field: "v_amount", type: "quantitative" },
        y: { field: "v_region", type: "nominal" },
        color: { field: "v_region", type: "nominal" },
        opacity: { condition: { param: "sel", value: 1 }, value: 0.1 },
      },
    },
  },
};
const sse = (events) =>
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
const stream = (chart, query = QUERY, result = RESULT) =>
  sse([
    { type: "start" },
    { type: "start-step" },
    { type: "tool-input-available", toolCallId: "call_1", toolName: "cube_query", input: query },
    {
      type: "tool-output-available",
      toolCallId: "call_1",
      output: { query_id: "call_1", ...result },
    },
    {
      type: "tool-input-available",
      toolCallId: "call_2",
      toolName: "make_chart",
      input: { query_id: "call_1", chart },
    },
    {
      type: "tool-output-available",
      toolCallId: "call_2",
      output: { chart_id: "chart_a", version: 1, query_id: "call_1" },
    },
    { type: "finish-step" },
    { type: "start-step" },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: "画好了。" },
    { type: "text-end", id: "t1" },
    { type: "finish-step" },
    { type: "finish" },
  ]);

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);

async function scenario(kind, mode, scheme) {
  const label = `${kind} / ${mode} / ${scheme || "默认方案"}`;
  const context = await browser.newContext({ viewport: { width: 1200, height: 1000 } });
  await installVisualFixtures(context);
  await context.addInitScript(
    ([m, s]) => {
      try {
        localStorage.setItem("shuzi.color-mode", m);
        if (s) localStorage.setItem("shuzi.appearance-scheme", s);
      } catch {}
    },
    [mode, scheme],
  );
  const now = () => new Date().toISOString();
  let sessions = [];
  const summary = {
    id: SID,
    title: "画图",
    title_source: "auto",
    space_id: null,
    archived: false,
    created_at: now(),
    updated_at: now(),
    last_message_at: now(),
  };
  await context.route("**/api/v1/assistant/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1/assistant", "");
    const method = route.request().method();
    if (path === "/sessions" && method === "GET") return route.fulfill({ json: sessions });
    if (path === "/sessions" && method === "POST") {
      sessions = [summary];
      return route.fulfill({ status: 201, json: summary });
    }
    if (path === "/chat" && method === "POST")
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
        body:
          kind === "share" ? stream(CHARTS.share, QUERY_SHARE, RESULT_SHARE) : stream(CHARTS[kind]),
      });
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
  await context.route("**/api/v1/query", (route) =>
    route.fulfill({ json: kind === "share" ? RESULT_SHARE : RESULT }),
  );
  await context.route("**/api/v1/schema?**", (route) => route.fulfill({ json: META }));
  const page = await context.newPage();
  const problems = [];
  const outside = [];
  page.on("request", (r) => {
    const url = r.url();
    if (!url.startsWith(base) && !/^(data|blob):/.test(url)) outside.push(url);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));

  await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const composer = page.locator('[data-slot="composer-editor"]').first();
  await composer.waitFor({ timeout: 180_000 });
  const host = () =>
    page.evaluate(() => {
      const pick = (el) => {
        if (!el) return null;
        const c = getComputedStyle(el);
        return [c.fontFamily, c.fontSize, c.lineHeight, c.color, c.backgroundColor].join(" | ");
      };
      return {
        body: pick(document.body),
        sidebar: pick(document.querySelector('[data-sidebar="sidebar"]')),
      };
    });
  const before = await host();
  await composer.fill("画个图");
  await composer.press("Enter");
  await page
    .locator('[data-slot="inline-chart"][data-state="ready"]')
    .first()
    .waitFor({ timeout: 90_000 });
  await page.waitForTimeout(1500);
  const after = await host();
  assert.deepEqual(after, before, `${label}：Lightdash 样式加载后宿主样式变了`);

  const chart = page.locator('[data-slot="assistant-chart"]').first();
  const box = await chart.locator('[data-slot="inline-chart"]').boundingBox();
  const hover = async (pattern) => {
    for (let fy = 0.25; fy < 0.95; fy += 0.1)
      for (let fx = 0.1; fx < 0.95; fx += 0.05) {
        await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
        await page.waitForTimeout(90);
        const text = await page.evaluate(
          (src) =>
            (document.body.innerText.match(new RegExp(src, "g")) || [])
              .filter((x) => !/(,000){3,}/.test(x))
              .join("|"),
          pattern,
        );
        if (text) return text;
      }
    return "";
  };
  const digits = "[^\\n]{0,20}123,456,789,012,345,\\d{3}\\.\\d+";
  if (process.env.SHOT_DIR)
    await chart.screenshot({ path: `${process.env.SHOT_DIR}/assistant-chart-${kind}-${mode}.png` });
  if (kind === "hostile") {

    for (const [fx, fy] of [
      [0.25, 0.5],
      [0.25, 0.8],
      [0.5, 0.9],
    ]) {
      await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(1000);
    const state = await page.evaluate(() => {
      const el = document.querySelector('[data-slot="inline-chart"]');
      return {
        canvas: !!el?.querySelector("canvas"),
        svgMarks: !!el?.querySelector("svg.marks"),
        actions: !!el?.querySelector("details, .vega-actions"),
        bodyCursor: document.body.style.cursor,
        inputs: document.querySelectorAll(
          '[data-slot="inline-chart"] input, [data-slot="inline-chart"] select, form.vega-bindings',
        ).length,
      };
    });
    assert.equal(state.inputs, 0, `${label}：规格里的输入控件被生成了`);
    assert.deepEqual(outside, [], `${label}：发出了外部请求`);
    assert.ok(
      state.canvas && !state.svgMarks,
      `${label}：不是 canvas 渲染：${JSON.stringify(state)}`,
    );
    assert.ok(!state.actions, `${label}：出现了导出菜单`);
    assert.equal(state.bodyCursor, "", `${label}：光标被写到了 body 上`);
  }
  if (kind === "interactive") {
    const pixels = () =>
      page.evaluate(() => document.querySelector('[data-slot="inline-chart"] canvas').toDataURL());
    const initial = await pixels();

    let legend = false;
    for (let fy = 0.05; fy < 0.6 && !legend; fy += 0.03)
      for (let fx = 0.75; fx < 0.99 && !legend; fx += 0.03) {
        await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
        await page.waitForTimeout(80);
        legend = (await pixels()) !== initial;
      }
    assert.ok(legend, `${label}：bind: "legend" 不生效`);
    await page.mouse.dblclick(box.x + box.width * 0.4, box.y + box.height * 0.5);
    await page.waitForTimeout(300);
    const before = await pixels();
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(500);
    assert.notEqual(await pixels(), before, `${label}：bind: "scales" 滚轮缩放不生效`);
    assert.deepEqual(outside, [], `${label}：发出了外部请求`);
  }
  if (kind === "column" || kind === "pie" || kind === "share") {
    const tip = await hover(digits);
    assert.ok(tip.includes("123,456,789,012,345,678.12"), `${label}：提示框金额不对：${tip}`);
  }
  if (kind === "column") {

    const colors = await page.evaluate(() => {
      const want = getComputedStyle(document.documentElement).getPropertyValue("--chart-1").trim();
      const probe = document.createElement("span");
      probe.style.color = want;
      document.body.appendChild(probe);
      const rgb = getComputedStyle(probe).color;
      probe.remove();
      const fills = [...document.querySelectorAll('[data-slot="inline-chart"] svg path')].map((p) =>
        p.getAttribute("fill"),
      );
      return { rgb, want, fills };
    });
    const normal = (c) => c?.replace(/\s/g, "").toLowerCase();
    assert.ok(
      colors.fills.some(
        (f) => normal(f) === normal(colors.want) || normal(f) === normal(colors.rgb),
      ),
      `${label}：柱子颜色没有跟方案走（想要 ${colors.want}，实际 ${colors.fills.slice(0, 4)}）`,
    );
  }
  if (kind === "custom") {



    await page
      .waitForFunction(
        () => {
          const canvas = document.querySelector('[data-slot="inline-chart"] canvas');
          if (!canvas)
            return !!document.querySelector('[data-slot="inline-chart"] svg .role-axis-label text');
          const w = Math.floor(canvas.width * 0.12);
          const { data } = canvas.getContext("2d").getImageData(0, 0, w, canvas.height);
          let n = 0;
          for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
          return n > 150;
        },
        null,
        { timeout: 15_000 },
      )
      .catch(() => {});
    const painted = await page.evaluate(() => {
      const canvas = document.querySelector('[data-slot="inline-chart"] canvas');

      if (!canvas)
        return [
          ...document.querySelectorAll('[data-slot="inline-chart"] svg .role-axis-label text'),
        ]
          .filter((t) => t.textContent && !/var\(/.test(t.getAttribute("fill") ?? ""))
          .reduce((n, t) => n + t.getBBox().width * t.getBBox().height, 0);
      const g = canvas.getContext("2d");
      const w = Math.floor(canvas.width * 0.12);
      const { data } = g.getImageData(0, 0, w, canvas.height);
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
      return n;
    });
    assert.ok(
      painted > 150,
      `${label}：自定义图的轴文字没画出来（最左边一条里只有 ${painted} 个像素）`,
    );
  }
  assert.deepEqual(
    problems.filter((p) => !/Failed to load resource|favicon/i.test(p)),
    [],
    `${label}：页面有报错`,
  );
  await context.close();
  console.log("✓", label);
}


async function forbidden() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 1000 } });
  await installVisualFixtures(context);
  const now = new Date().toISOString();
  let sessions = [];
  const summary = {
    id: SID,
    title: "画图",
    title_source: "auto",
    space_id: null,
    archived: false,
    created_at: now,
    updated_at: now,
    last_message_at: now,
  };
  await context.route("**/api/v1/assistant/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1/assistant", "");
    const method = route.request().method();
    if (path === "/sessions" && method === "GET") return route.fulfill({ json: sessions });
    if (path === "/sessions" && method === "POST") {
      sessions = [summary];
      return route.fulfill({ status: 201, json: summary });
    }
    if (path === "/chat" && method === "POST")
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
        body: stream(CHARTS.column),
      });
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
  await context.route("**/api/v1/query", (route) =>
    route.fulfill({
      status: 403,
      json: { error: { code: "FORBIDDEN", message: "无权访问该模型" } },
    }),
  );
  await context.route("**/api/v1/schema?**", (route) => route.fulfill({ json: META }));
  const page = await context.newPage();
  await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const composer = page.locator('[data-slot="composer-editor"]').first();
  await composer.waitFor({ timeout: 180_000 });
  await composer.fill("画个图");
  await composer.press("Enter");
  const chart = page.locator('[data-slot="assistant-chart"]').first();
  await chart.getByRole("alert").waitFor({ timeout: 90_000 });
  const text = await chart.innerText();
  assert.match(text, /permission|权限/i, `应提示没有权限：${text}`);
  assert.equal(
    await chart.getByRole("button", { name: /Ask the assistant to fix it|让助手修复/ }).count(),
    0,
    "没有权限不是助手的错，不该给“让助手修复”",
  );
  assert.ok(!text.includes("123,456,789"), "不能显示旧数据");
  await context.close();
  console.log("✓ 权限被收回（403）：提示没有权限，没有“让助手修复”，没有数据");
}






async function burst() {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await installVisualFixtures(context);
  const now = new Date().toISOString();
  let sessions = [];
  const summary = {
    id: SID,
    title: "画图",
    title_source: "auto",
    space_id: null,
    archived: false,
    created_at: now,
    updated_at: now,
    last_message_at: now,
  };
  const second = sse([
    { type: "start" },
    { type: "start-step" },
    { type: "tool-input-available", toolCallId: "call_3", toolName: "cube_query", input: QUERY },
    {
      type: "tool-output-available",
      toolCallId: "call_3",
      output: { query_id: "call_3", ...RESULT },
    },
    {
      type: "tool-input-available",
      toolCallId: "call_4",
      toolName: "make_chart",
      input: { query_id: "call_3", chart: CHARTS.column },
    },
    {
      type: "tool-output-available",
      toolCallId: "call_4",
      output: { chart_id: "chart_b", version: 1, query_id: "call_3" },
    },
    { type: "finish-step" },
    { type: "start-step" },
    { type: "text-start", id: "t2" },
    ...Array.from({ length: 400 }, (_, i) => ({
      type: "text-delta",
      id: "t2",
      delta: `第${i}段。`,
    })),
    { type: "text-delta", id: "t2", delta: "BURST-END" },
    { type: "text-end", id: "t2" },
    { type: "finish-step" },
    { type: "finish" },
  ]);
  let turns = 0;
  await context.route("**/api/v1/assistant/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1/assistant", "");
    const method = route.request().method();
    if (path === "/sessions" && method === "GET") return route.fulfill({ json: sessions });
    if (path === "/sessions" && method === "POST") {
      sessions = [summary];
      return route.fulfill({ status: 201, json: summary });
    }
    if (path === "/chat" && method === "POST")
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
        body: ++turns === 1 ? stream(CHARTS.column) : second,
      });
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
  });
  await context.route("**/api/v1/query", (route) => route.fulfill({ json: RESULT }));
  await context.route("**/api/v1/schema?**", (route) => route.fulfill({ json: META }));
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
  await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  const composer = page.locator('[data-slot="composer-editor"]').first();
  await composer.waitFor({ timeout: 180_000 });
  await composer.fill("画个图");
  await composer.press("Enter");
  await page
    .locator('[data-slot="inline-chart"][data-state="ready"]')
    .first()
    .waitFor({ timeout: 90_000 });
  await page.getByText("画好了。").waitFor({ timeout: 30_000 });
  await composer.fill("再画一张");
  await composer.press("Enter");

  await page.waitForFunction(
    () =>
      /BURST-END|Maximum update depth|did not complete|回答没有完成/i.test(document.body.innerText),
    null,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(3000);
  const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  assert.doesNotMatch(
    text,
    /Maximum update depth|did not complete|回答没有完成/i,
    "整轮回答报错了",
  );
  assert.deepEqual(
    problems.filter((p) => !/Failed to load resource|favicon/i.test(p)),
    [],
    "有图时来一批流式事件：页面有报错",
  );
  assert.equal(
    await page.locator('[data-slot="inline-chart"][data-state="ready"]').count(),
    2,
    "两张图都应画出来",
  );
  await context.close();
  console.log("✓ 已有图时来一大批流式事件：不撞嵌套更新上限，两张图都画出来");
}
await forbidden();
await burst();

await scenario("hostile", "light", "");
await scenario("interactive", "light", "");
for (const kind of ["column", "pie", "custom", "share"])
  for (const [mode, scheme] of [
    ["light", ""],
    ["dark", "vivid-sunset"],
  ])
    await scenario(kind, mode, scheme);
await browser.close();
console.log("✅ assistant-chart-smoke 通过");
