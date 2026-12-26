
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures, savedSpec, workflowCode } from "./visual-fixtures.mjs";

const browser = await chromium.launch();
try {


  const context = await browser.newContext({
    locale: "zh-CN",
    viewport: { width: 1440, height: 1000 },
  });
  const catalog = ["start", "end", "http"].map((kind) => ({
    kind,
    version: kind === "http" ? "2" : "1",
    latest: true,
    default_config: kind === "http" ? { target: "new" } : {},
    config_schema: { type: "object", properties: { target: { type: "string" } } },
    repeatable: "never",
    local_vars: [],
    literal_fields: [],
  }));
  const flow = {
    nodes: [
      {
        id: "start",
        kind: "start",
        label: "开始",
        version: "1",
        config: {},
        position: { x: 80, y: 40 },
      },
      {
        id: "request",
        kind: "http",
        label: "新版请求",
        version: "2",
        request_timeout_seconds: 0,
        config: { target: "before" },
        position: { x: 80, y: 220 },
      },
      {
        id: "end",
        kind: "end",
        label: "结束",
        version: "1",
        config: {},
        position: { x: 80, y: 420 },
      },
    ],
    edges: [
      { source: "start", target: "request" },
      { source: "request", target: "end" },
    ],
  };

  const code = workflowCode(flow);
  await installVisualFixtures(context, { code });
  const saves = () => code.writes.filter((write) => write.kind === "workflow").length;
  const savedTo = (response) =>
    response.url().endsWith("/resources/workflow/visual") && response.request().method() === "PUT";
  await context.route("**/api/v1/flows/node-types", (route) => route.fulfill({ json: catalog }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(
    (process.env.SHOT_BASE ?? "http://127.0.0.1:5173") + "/workflows/edit?id=visual",
    { waitUntil: "networkidle" },
  );


  for (let stable = 0, i = 0; stable < 2 && i < 20; i++) {
    await page.evaluate(() => {
      document.querySelector("[class*='sidebar-wrapper']").dataset.settle = "1";
    });
    await page.waitForTimeout(1500);
    stable = (await page.locator("[data-settle='1']").count()) ? stable + 1 : 0;
  }
  await page.locator('.react-flow__node[data-id="request"]').click();
  const config = page.getByLabel("配置（v2 · JSON）");
  await config.fill("[]");
  await page.getByRole("button", { name: "应用配置", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "请输入有效的 JSON 对象" }).waitFor();
  assert.equal(saves(), 0);
  await config.fill('{"target":"after"}');
  await page.getByRole("button", { name: "应用配置", exact: true }).click();
  const savedResponse = page.waitForResponse(savedTo);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await savedResponse;
  const saved = savedSpec(code).nodes.find((node) => node.id === "request");
  assert.equal(saved.version, "2");
  assert.equal(saved.request_timeout_seconds, 0);
  assert.deepEqual(saved.config, { target: "after" });


  const item = page.getByRole("menuitem", { name: /^HTTP 请求/ });
  for (let attempt = 0; attempt < 10 && !(await item.isVisible()); attempt += 1) {
    await page.getByRole("button", { name: "添加节点", exact: true }).click();
    await item.waitFor({ timeout: 1500 }).catch(() => {});
  }
  await item.click();
  assert.deepEqual(JSON.parse(await page.getByLabel("配置（v2 · JSON）").inputValue()), {
    target: "new",
  });
  await page.getByRole("button", { name: "高级", exact: true }).click();
  assert.equal(
    await page.getByRole("button", { name: "间隔重试", exact: true }).isDisabled(),
    true,
  );

  const addedResponse = page.waitForResponse(savedTo);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await addedResponse;


  catalog[2] = {
    ...catalog[2],
    version: "1",
    repeatable: "read_only_method",
    default_config: { url: "", method: "GET" },
  };

  const stored = code.resources.get("workflow/visual").definition.spec;
  stored.nodes = stored.nodes.filter((node) => ["start", "request", "end"].includes(node.id));
  stored.edges = stored.edges.filter(
    (edge) =>
      stored.nodes.some((n) => n.id === edge.source) &&
      stored.nodes.some((n) => n.id === edge.target),
  );
  const request = stored.nodes.find((node) => node.id === "request");
  request.version = "1";
  request.config = { url: "https://example.invalid/before", method: "GET" };
  await page.reload({ waitUntil: "networkidle" });
  await page.locator('.react-flow__node[data-id="request"]').click();
  await page
    .getByPlaceholder("http://upstream/api/run/{{提交任务}}/result", { exact: true })
    .fill("https://example.invalid/after");
  await page.getByRole("button", { name: "高级", exact: true }).click();
  assert.equal(
    await page.getByRole("button", { name: "间隔重试", exact: true }).isDisabled(),
    false,
  );
  assert.equal(await page.getByLabel("单次请求超时", { exact: true }).inputValue(), "0");
  const savedV1Response = page.waitForResponse(savedTo);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await savedV1Response;
  const savedV1 = savedSpec(code).nodes.find((node) => node.id === "request");
  assert.equal(savedV1.version, "1");
  assert.equal(savedV1.request_timeout_seconds, 0);
  assert.equal(savedV1.config.url, "https://example.invalid/after");
  assert.deepEqual(errors, []);
  console.log("PASS: v1/v2 配置与保存、非法输入保护、版本与零超时、目录默认值和重试规则");
} finally {
  await browser.close();
}
