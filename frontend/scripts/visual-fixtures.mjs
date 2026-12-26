import { createCodeFixture, fulfillCode } from "./code-fixtures.mjs";






export async function installVisualFixtures(context, options = {}) {
  let flow = {
    nodes: [
      { id: "start", kind: "start", label: "开始", config: {}, position: { x: 100, y: 80 } },
      { id: "end", kind: "end", label: "结束", config: {}, position: { x: 100, y: 340 } },
    ],
    edges: [],
  };
  let graph = {
    nodes: [
      {
        id: "start",
        type: "custom",
        position: { x: 100, y: 80 },
        data: { type: "start", title: "开始", variables: [] },
      },
      {
        id: "end",
        type: "custom",
        position: { x: 100, y: 340 },
        data: { type: "end", title: "结束", outputs: [] },
      },
    ],
    edges: [],
  };
  const dataset = {
    id: "valuation",
    name: "华东区域资产估值与长期现金流核对数据集",
    table: "valuation",
    primary_key: ["id"],
    columns: [
      { column: "id", type: "string", nullable: false },
      { column: "amount", type: "decimal", precision: 20, scale: 2 },
    ],
  };
  const metric = {
    id: "valuation_amount",
    name: "资产估值",
    dataset_id: "valuation",
    column: "amount",
    kind: "sum",
    display_scale: 2,
  };
  let model;


  const actions = ["view", "use", "create", "edit", "delete", "preview", "run", "publish"];
  const space = {
    id: "visual-space",
    tenant_id: "default",
    name: "个人空间",
    code: "visual",
    kind: "personal",
    owner_id: "visual-review",
    owner_name: "设计验收",
    archived: false,
    revision: 1,
    permissions: [
      ...["tables", "datasets", "models", "workflows", "reports"].flatMap((m) =>
        [...actions, "schedule", "export", "share", "manage"].map((a) => `${m}.${a}`),
      ),

      ...(options.permissions ?? []),
    ].filter((p) => !(options.revoke ?? []).includes(p)),
    member_count: 1,
    resource_count: 0,
  };
  const requests = [];
  let codeSeq = 0;
  const code = options.code ?? createCodeFixture({ spaceId: space.id });
  requests.code = code;
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace("/api/v1", "");
    const method = request.method();
    let body;
    try {
      body = request.postDataJSON();
    } catch {}
    requests.push({ path, method, body });
    const handled = code.handle(method, path, body, new URL(request.url()).searchParams);
    if (handled) {
      await fulfillCode(route, handled);
      return;
    }
    const runResult = {
      status: "success",
      steps: [],
      rows_written: 0,
      version_id: null,
      error: null,
    };
    if (path.endsWith("/stream")) {
      await route.fulfill({
        contentType: "application/x-ndjson",
        body: JSON.stringify({ type: "done", result: runResult }) + "\n",
      });
      return;
    }
    if (path.includes("/console-stream/") && path.endsWith("/run")) {
      await route.fulfill({
        contentType: "text/event-stream",
        body:
          "data: " +
          JSON.stringify({
            event: "workflow_finished",
            data: { status: "succeeded", total_steps: 2, elapsed_time: 0.1 },
          }) +
          "\n\n",
      });
      return;
    }
    if (path === "/codes") {

      const codes = body.names.map((name) => {
        const slug = /^[\x20-\x7e]+$/.test(name)
          ? name.toLowerCase().replace(/[^a-z0-9]+/g, "")
          : "new";
        const prefix = body.kind === "table" ? `${space.code}_tbl` : body.kind;
        return `${prefix}_${slug}_${String((codeSeq += 1)).padStart(4, "0")}`;
      });
      return route.fulfill({ json: { codes } });
    }


    if (
      method === "GET" &&
      /^\/dataset-collections\/(?!status$|binding-candidates$)[^/]+$/.test(path)
    ) {
      await route.fulfill({
        status: 404,
        json: {
          error: { code: "SOURCE_NOT_FOUND", message: "集合不存在", request_id: "visual" },
        },
      });
      return;
    }
    let data = [];
    if (path === "/auth/me")
      data = {
        actor_id: "visual-review",
        display_name: "设计验收",
        actor_type: "user",
        role: "admin",

        tenant_id: "default",
      };
    else if (path === "/auth/providers") data = [{ id: "company", display_name: "公司账号" }];
    else if (path === "/sql/schema")
      data = {
        datasets: [
          {
            name: "valuation",
            source_id: "valuation",
            columns: [
              { name: "id", type: "VARCHAR" },
              { name: "amount", type: "DECIMAL" },
            ],
          },
        ],
      };
    else if (path === "/sql")
      data = {
        columns: [{ name: "amount", type: "DECIMAL" }],
        rows: [["1234567890.12"]],
        row_count: 1,
        duration_ms: 8,
        truncated: false,
        versions: { valuation: "v1" },
      };
    else if (/^\/dataset-collections\/[^/]+\/active-job$/.test(path))
      data = null;
    else if (path === "/datasets") data = [dataset];
    else if (path === "/metrics") data = [metric];
    else if (path === "/query")
      data = {
        columns: [
          { name: "valuation_amount", label: "资产估值", type: "decimal", role: "measure" },
        ],
        rows: [["1234567890.12"]],
        execution_time_ms: 8,
        version: "v1",
      };
    else if (path === "/semantic-models/visual_model") {
      if (method === "PUT") model = { id: "visual_model", draft: body.draft, revision: 1 };
      data = model;
    } else if (path === "/dataset-assets") data = { items: [], total: 0, limit: 50, offset: 0 };
    else if (path === "/jobs") data = { items: [], active_count: 0, done_count: 0 };

    else if (method === "GET" && /^\/spaces\/[^/]+\/resources$/.test(path))
      data = { items: [], counts: {} };
    else if (path === "/spaces") data = [space];
    else if (/^\/spaces\/[^/]+\/resources\/[^/]+\/[^/]+\/access$/.test(path)) {
      const [, , spaceId, , kind, resourceId] = path.split("/");
      data = {
        kind,
        resource_id: decodeURIComponent(resourceId),
        space_id: spaceId,
        inherit: true,
        revision: 1,
        grants: [],
        allowed_actions: actions,
        platform_required_actions: [],
        explanation: [],
      };
    } else if (path === "/platform/storage")
      data = {
        backend: "local",
        backend_label: "本地存储",
        data_root: "data",
        engine: "parquet",
        writable: true,
        datasets: [],
        backends: [],
        bytes_total: 0,
        dataset_count: 0,
        version_count: 0,
      };
    else if (path === "/flows/node-types")
      data = ["start", "end", "http"].map((kind) => ({
        kind,
        version: "1",
        latest: true,
        config_schema: {},
        default_config: kind === "http" ? { url: "", method: "GET" } : {},
        repeatable: kind === "http" ? "read_only_method" : "never",
        local_vars: [],
        literal_fields: [],
      }));
    else if (path === "/flows")
      data = [
        {
          id: "visual",
          name: "估值数据核对",
          description: "浏览器验收专用流程",

          space_id: space.id,
          published_version: null,
          created_at: "2026-09-10T00:00:00Z",
          updated_at: "2026-09-10T00:00:00Z",
        },
      ];
    else if (path === "/flows/visual/run")
      data = { id: "visual-run", status: "success", workflow_id: "visual", result: runResult };
    else if (path === "/flows/runs/visual-run")
      data = { id: "visual-run", status: "success", workflow_id: "visual", result: runResult };
    else if (path === "/flows/check") data = { ok: true, errors: [], warnings: [] };
    else if (path === "/flows/visual/draft") {
      if (method === "PUT") flow = body;
      data = flow;
    } else if (path.endsWith("/apps"))
      data = { data: [{ id: "visual", name: "估值数据核对", mode: "workflow" }], total: 1 };
    else if (path.endsWith("/workflows/draft")) {
      if (method === "POST") graph = body.graph;
      data = { graph, hash: "visual-hash", features: {} };
    } else if (path.endsWith("/workflow-runs")) data = { data: [], has_more: false };
    else if (path.endsWith("/health")) data = { ok: true, reason: "浏览器验收环境" };
    if (method !== "GET" && method !== "PUT" && method !== "POST") {
      await route.fulfill({ status: 204 });
      return;
    }
    await route.fulfill({ json: data });
  });
  return requests;
}






export async function countShells(page) {
  await page.addInitScript(() => {
    window.__shells = 0;
    const shell = "[data-slot=sidebar-wrapper]";
    new MutationObserver((records) => {
      for (const node of records.flatMap((r) => [...r.addedNodes]))
        if (node instanceof Element)
          window.__shells += node.matches(shell) ? 1 : node.querySelectorAll(shell).length;
    }).observe(document, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => window.__shells);
}





export function workflowCode(spec, extra = {}) {
  return createCodeFixture({
    spaceId: "visual-space",
    workflows: {
      visual: {
        name: "估值数据核对",
        description: "",
        schedule: null,
        error_handlers: [],
        lane: "",
        timeout_seconds: 0,
        ...extra,
        spec,
      },
    },
  });
}


export const savedSpec = (code) =>
  code.writes.filter((write) => write.kind === "workflow").at(-1)?.body.definition.spec;
