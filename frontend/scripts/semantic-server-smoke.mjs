
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE ?? "http://127.0.0.1:5173";
const upgradeOnly = process.env.SEMANTIC_UPGRADE_ONLY === "1";
const now = () => new Date().toISOString();
const catalog = [
  {
    group: "cube",
    key: "CUBEJS_CONCURRENCY",
    kind: "int",
    minimum: 1,
    maximum: 64,
    default: "8",
    choices: [],
    units: [],
    restart: true,
  },
  {
    group: "cube",
    key: "CUBEJS_LOG_LEVEL",
    kind: "enum",
    default: "warn",
    choices: ["error", "warn", "info", "trace"],
    units: [],
    restart: true,
  },
  {
    group: "pg",
    key: "work_mem",
    kind: "size",
    minimum: 1048576,
    maximum: 1073741824,
    default: null,
    choices: [],
    units: ["kB", "MB", "GB"],
    restart: true,
  },
  {
    group: "platform",
    key: "cube_timeout_seconds",
    kind: "int",
    minimum: 1,
    maximum: 600,
    default: "60",
    choices: [],
    units: [],
    restart: false,
  },
];

function scenario({ agentOnline }) {
  const state = {
    revision: 0,
    values: {},

    inactive: { cube: { CUBEJS_OLD_PARAM: "3" } },
    generation: 0,
    running: 0,
    puts: [],
    restarts: [],
  };
  const status = () => ({
    services: [
      ...["cube", "cube-refresh-worker", "cubestore"].map((service) => ({
        service,
        online: true,
        generation: service === "cube" ? state.generation : 0,
        running_generation: service === "cube" ? state.running : 0,
        started_at: now(),
        fallback: false,
        pending_restart: false,
        reported_at: now(),
      })),
      {
        service: "cube-agent",
        online: agentOnline,
        generation: 0,
        fallback: false,
        pending_restart: false,
        reported_at: now(),
      },
    ],
  });
  return { state, status };
}


const instance = (id, service, over = {}) => ({
  id,
  service,
  url: service === "cube" ? `http://${id.split(":")[0]}:4000` : "",
  state: "online",
  version: "1.7.8",
  target_version: "1.7.8",
  version_mismatch: false,
  drained: false,
  generation: 0,
  running_generation: 0,
  started_at: now(),
  fallback: false,
  error: "",
  ...over,
});

function clusterState() {
  const cluster = {
    id: "default",
    name: "默认集群",
    target_version: "1.7.8",
    version_mismatch: false,
    job: null,
    public_api_url: "",
    nodes: [
      {
        id: "local",
        role: "primary",
        hostname: "",
        address: "",
        agent_version: "2026-10-10",
        last_seen_at: now(),
        online: true,
        local: true,
        deployment_mode: "host",
        deployment_online: true,
        instances: [instance("local:cube", "cube"), instance("local:cubestore", "cubestore")],
      },
      {
        id: "ext-a",
        role: "extension",
        hostname: "ext-a",
        address: "10.0.0.7",
        agent_version: "2026-10-10",
        last_seen_at: now(),
        online: true,
        local: false,
        deployment_mode: "agent",
        deployment_online: true,
        cube_js_mismatch: false,
        instances: [instance("ext-a:cube", "cube")],
      },
    ],
  };
  return { cluster, calls: [], tokens: [], checked: false };
}

const job = (over) => ({
  id: "job-1",
  kind: "restart",
  target_version: null,
  instances: ["ext-a:cube", "local:cube"],
  position: 0,
  step: "draining",
  status: "running",
  error: "",
  step_started_at: now(),
  created_by: "admin",
  created_at: now(),
  updated_at: now(),

  log: [
    {
      at: now(),
      level: "info",
      message: "任务创建（admin）：滚动重启，2 台 Cube API：ext-a:cube、local:cube；逐台重启",
    },
    {
      at: now(),
      level: "info",
      message: "[1/2] 摘除 ext-a:cube，不再分发新查询，等 30 秒让在途查询收尾",
    },
  ],
  ...over,
});

async function mockCluster(context, store) {
  await context.route("**/api/v1/admin/semantic-server/cluster", (route) =>
    route.fulfill({ json: store.cluster }),
  );
  await context.route("**/api/v1/admin/semantic-server/cluster/settings", (route) => {
    const { public_api_url } = route.request().postDataJSON();
    store.calls.push(["settings", public_api_url]);
    store.cluster.public_api_url = public_api_url;
    return route.fulfill({ json: store.cluster });
  });

  const versionList = () => ({
    fetched_at: now(),
    error: "",
    versions: [
      {
        version: "1.9.0",
        status: "unverified",
        removed_params: ["cube.CUBESQL_STREAM_MODE"],
        current: false,
        published_at: "2026-10-07T10:00:00Z",
        url: "https://github.com/cube-js/cube/releases/tag/v1.9.0",
        param_check: store.checked
          ? {
              checked: true,
              checked_at: now(),
              missing: [],
              defaults: { "cube.CUBEJS_CONCURRENCY": { previous: "8", current: "16" } },
              added: ["CUBEJS_NEW_THING"],
            }
          : { checked: false, error: "主机 codeload.github.com 未命中站点规则" },
      },
      { version: "1.7.8", status: "stable", removed_params: [], current: true },
    ],
  });
  await context.route("**/api/v1/admin/semantic-server/versions", (route) =>
    route.fulfill({ json: versionList() }),
  );

  await context.route("**/api/v1/admin/semantic-server/versions/refresh*", (route) => {
    store.calls.push(["refresh", new URL(route.request().url()).searchParams.get("only_if_due")]);
    return route.fulfill({ json: versionList() });
  });
  await context.route("**/api/v1/admin/semantic-server/versions/*/check", (route) => {
    store.calls.push(["check", new URL(route.request().url()).pathname.split("/").at(-2)]);
    store.checked = true;
    return route.fulfill({ json: versionList() });
  });
  await context.route("**/api/v1/admin/semantic-server/versions/*/notes", (route) =>
    route.fulfill({
      json: {
        version: "1.9.0",
        notes:
          "## Features\n\n- **tesseract:** 新的查询规划\n\n" +
          '<iframe src="https://example.invalid/"></iframe>\n\n<a href="javascript:alert(1)">x</a>\n',
        url: "https://github.com/cube-js/cube/releases/tag/v1.9.0",
      },
    }),
  );
  await context.route("**/api/v1/admin/semantic-server/tokens**", async (route) => {
    const method = route.request().method();
    if (method === "POST") {
      const { role } = route.request().postDataJSON();
      const token = { id: "t1", role, prefix: "sjt_abcd", created_by: "admin", created_at: now() };
      store.tokens.push({ ...token, revoked_at: null, last_used_at: null });
      store.calls.push(["token", role]);
      return route.fulfill({
        json: {
          ...token,
          revoked_at: null,
          last_used_at: null,
          token: "sjt_abcd-secret",
          command: `curl … -H "X-Shuzi-Join-Token: sjt_abcd-secret" … --profile ${role} up -d`,
        },
      });
    }
    return route.fulfill({ json: store.tokens });
  });
  await context.route("**/api/v1/admin/semantic-server/instances/**", (route) => {
    const [, id, action] = /instances\/([^/]+)\/(\w+)$/.exec(
      new URL(route.request().url()).pathname,
    );
    const target = decodeURIComponent(id);
    store.calls.push([action, target]);
    for (const node of store.cluster.nodes) {
      for (const item of node.instances) {
        if (item.id !== target) continue;
        if (action === "drain") Object.assign(item, { drained: true, state: "drained" });
        if (action === "undrain") Object.assign(item, { drained: false, state: "online" });
      }
    }
    return route.fulfill({ json: action === "restart" ? { generation: 1 } : null });
  });
  await context.route("**/api/v1/admin/semantic-server/rolling-restart", (route) => {
    store.calls.push(["rolling"]);
    store.cluster.job = job({});
    return route.fulfill({ json: store.cluster.job });
  });
  await context.route("**/api/v1/admin/semantic-server/jobs/*/cancel", (route) => {
    store.calls.push(["cancel", store.cluster.job.id]);
    store.cluster.job = {
      ...store.cluster.job,
      status: "failed",
      log: [
        ...store.cluster.job.log,
        {
          at: now(),
          level: "error",
          message: "任务停止：已取消，停在 ext-a:cube（保持摘除），其余实例未动",
        },
      ],
      error: "已取消，停在 ext-a:cube",
    };
    return route.fulfill({ json: store.cluster.job });
  });
  await context.route("**/api/v1/admin/semantic-server/target-version", (route) => {
    const { version } = route.request().postDataJSON();
    store.calls.push(["upgrade", version]);

    store.cluster.job = job({
      id: "job-2",
      kind: "upgrade",
      target_version: version,
      status: "failed",
      step: "waiting",
      error:
        "试点比对没通过，已停在试点（保持摘除）：\nvaluation：新旧版本结果不一致（report.amount 按 report.region）",
    });
    return route.fulfill({ json: store.cluster.job });
  });
}

const browser = await chromium.launch();
try {
  for (const agentOnline of upgradeOnly ? [] : [true, false]) {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: "zh-CN",
    });
    await installVisualFixtures(context);
    await context.route("**/api/v1/users/me", (route) =>
      route.fulfill({
        json: {
          id: "visual-review",
          code: "visual-review",
          display_name: "设计验收",
          role: "admin",
          has_password: true,
          enabled: true,
          identities: [],
        },
      }),
    );
    const { state, status } = scenario({ agentOnline });
    await mockCluster(context, clusterState());
    await context.route("**/api/v1/admin/semantic-server/settings", async (route) => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON();
        state.puts.push(body);
        state.values = body.values;
        for (const name of body.clear) {
          const [group, key] = name.split(".");
          delete state.inactive[group]?.[key];
        }
        state.revision += 1;
      }
      await route.fulfill({
        json: {
          version: "1.7.8",
          catalog,
          values: state.values,
          inactive: state.inactive,

          running_versions: { "1.7.8": 2, "1.7.50": 1 },
          check: {
            checked: true,
            missing: ["cube.CUBEJS_LOG_LEVEL"],
            defaults: { "cube.CUBEJS_CONCURRENCY": { previous: "4", current: "8" } },
          },
          revision: state.revision,
          updated_by: "",
          updated_at: null,
        },
      });
    });
    await context.route("**/api/v1/admin/semantic-server/status", (route) =>
      route.fulfill({ json: status() }),
    );
    await context.route("**/api/v1/admin/semantic-server/restart", async (route) => {
      const body = route.request().postDataJSON();
      state.restarts.push(body);
      state.generation += 1;

      setTimeout(() => (state.running = state.generation), 1500);
      await route.fulfill({ json: { generations: { cube: state.generation } } });
    });

    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${base}/settings?scope=platform&section=semantic-server`, {
      waitUntil: "domcontentloaded",
    });
    const content = page.locator('[data-slot="settings-content"]');
    await content.getByRole("heading", { name: "语义服务器" }).waitFor();
    for (const name of ["cube", "cube-refresh-worker", "cubestore", "cube-agent"]) {
      await content.locator(`[data-service="${name}"]`).waitFor();
    }
    const restartAll = content.getByRole("button", { name: "全部重启" });

    if (!agentOnline) {
      await content.getByRole("alert").filter({ hasText: "配置代理离线" }).waitFor();
      assert.equal(await restartAll.isDisabled(), true, "代理离线时全部重启应禁用");

      await content.locator('[data-service="cube"]').getByText("状态未知").waitFor();
      await context.close();
      continue;
    }

    assert.equal(await restartAll.isDisabled(), false);

    for (const tab of ["集群与服务", "运行参数", "使用统计", "调用日志", "引擎日志", "日志保留"]) {
      await content.getByRole("tab", { name: tab }).waitFor();
    }
    await content.getByRole("tab", { name: "运行参数" }).click();

    await content.getByText("参数按 Cube 1.7.8 显示和校验").waitFor();
    await content
      .locator('[data-testid="mixed-versions"]')
      .getByText("1 个实例在跑 Cube 1.7.50")
      .waitFor();
    await content
      .locator('[data-param="cube.CUBEJS_LOG_LEVEL"]')
      .getByText(/源码里没有这个参数/)
      .waitFor();
    await content
      .locator('[data-param="cube.CUBEJS_CONCURRENCY"]')
      .getByText(/原为 4/)
      .waitFor();

    assert.equal(await content.getByRole("button", { name: "保存", exact: true }).count(), 0);
    await content.locator("#ss-cube-CUBEJS_CONCURRENCY").fill("6");
    await content.getByText("1 项未保存").waitFor();
    await content.locator('[data-param="cube.CUBEJS_CONCURRENCY"]').getByText("已修改").waitFor();
    await content.getByRole("button", { name: "保存并重启受影响的服务" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByText(/将重启：Cube API/).waitFor();
    await dialog.getByText(/所有机器上的这些服务会同时重启/).waitFor();
    await dialog.getByRole("button", { name: "确认重启" }).click();
    await page.getByText("已生效：Cube API").waitFor({ timeout: 20_000 });
    assert.deepEqual(state.puts, [
      { values: { cube: { CUBEJS_CONCURRENCY: "6" } }, clear: [], expected_revision: 0 },
    ]);
    assert.deepEqual(state.restarts, [{ services: ["cube"] }]);
    await content.getByRole("button", { name: "保存", exact: true }).waitFor({ state: "detached" });


    const inactive = content.locator('[data-testid="inactive-params"]');
    await inactive.getByText("cube.CUBEJS_OLD_PARAM = 3").waitFor();
    await inactive.getByRole("button", { name: "清除" }).click();
    await content.getByText("1 项未保存").waitFor();
    await content.getByRole("button", { name: "保存", exact: true }).click();
    await inactive.waitFor({ state: "detached" });
    assert.deepEqual(state.puts.at(-1), {
      values: { cube: { CUBEJS_CONCURRENCY: "6" } },
      clear: ["cube.CUBEJS_OLD_PARAM"],
      expected_revision: 1,
    });


    await content.getByRole("button", { name: /平台侧/ }).click();
    await content.locator("#ss-platform-cube_timeout_seconds").fill("90");
    assert.equal(
      await content.getByRole("button", { name: "保存并重启受影响的服务" }).isDisabled(),
      true,
    );
    assert.deepEqual(errors, []);
    await context.close();
  }


  if (!upgradeOnly) {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: "zh-CN",
    });
    await installVisualFixtures(context);
    await context.route("**/api/v1/users/me", (route) =>
      route.fulfill({
        json: {
          id: "visual-review",
          code: "visual-review",
          display_name: "设计验收",
          role: "admin",
          has_password: true,
          enabled: true,
          identities: [],
        },
      }),
    );
    await mockCluster(context, clusterState());
    const fixed = "2026-10-09T12:00:00.000Z";
    let generation = 0;
    const frozen = () => ({
      services: [
        ...["cube", "cube-refresh-worker", "cubestore"].map((service) => ({
          service,
          online: true,
          generation: service === "cube" ? generation : 0,
          running_generation: 0,
          started_at: fixed,
          fallback: false,
          pending_restart: false,
          reported_at: fixed,
        })),
        {
          service: "cube-agent",
          online: true,
          generation: 0,
          fallback: false,
          pending_restart: false,
          reported_at: fixed,
        },
      ],
    });
    await context.route("**/api/v1/admin/semantic-server/settings", (route) =>
      route.fulfill({
        json: { catalog, values: {}, revision: 0, updated_by: "", updated_at: null },
      }),
    );

    await context.route("**/api/v1/admin/semantic-server/status", (route) =>
      route.fulfill({ json: frozen() }),
    );
    await context.route("**/api/v1/admin/semantic-server/restart", (route) => {
      generation = 1;
      return route.fulfill({ json: { generations: { cube: 1 } } });
    });
    const page = await context.newPage();
    await page.clock.install();
    await page.goto(`${base}/settings?scope=platform&section=semantic-server`, {
      waitUntil: "domcontentloaded",
    });
    const content = page.locator('[data-slot="settings-content"]');
    await content.locator('[data-service="cube"]').getByRole("button", { name: "重启" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "确认重启" }).click();
    await content.locator('[data-service="cube"]').getByText("重启中").waitFor();
    await page.clock.runFor(122_000);
    await page.getByText("2 分钟内没有确认生效").waitFor({ timeout: 15_000 });
    await content
      .locator('[data-service="cube"]')
      .getByText("重启中")
      .waitFor({ state: "detached" });
    await context.close();
  }

  if (!upgradeOnly) {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: "zh-CN",
    });
    await installVisualFixtures(context);
    await context.route("**/api/v1/users/me", (route) =>
      route.fulfill({
        json: {
          id: "visual-review",
          code: "visual-review",
          display_name: "设计验收",
          role: "admin",
          has_password: true,
          enabled: true,
          identities: [],
        },
      }),
    );
    await context.route("**/api/v1/admin/semantic-server/settings", (route) =>
      route.fulfill({
        json: { catalog, values: {}, revision: 0, updated_by: "", updated_at: null },
      }),
    );
    await context.route("**/api/v1/admin/semantic-server/status", (route) =>
      route.fulfill({ json: scenario({ agentOnline: true }).status() }),
    );
    const store = clusterState();
    await mockCluster(context, store);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${base}/settings?scope=platform&section=semantic-server`, {
      waitUntil: "domcontentloaded",
    });
    const panel = page.locator('[data-testid="cluster-panel"]');
    await panel.locator('[data-instance="local:cube"]').waitFor();
    await panel.locator('[data-instance="ext-a:cube"]').getByText("在线").waitFor();
    await panel.getByText("集群当前版本：1.7.8").waitFor();


    await panel
      .locator('[data-instance="ext-a:cube"]')
      .getByRole("button", { name: "摘除" })
      .click();
    await panel.locator('[data-instance="ext-a:cube"][data-state="drained"]').waitFor();
    await panel
      .locator('[data-instance="ext-a:cube"]')
      .getByRole("button", { name: "恢复" })
      .waitFor();


    await panel.getByRole("button", { name: "添加机器" }).click();
    const dialog = page.getByRole("dialog");

    const platform = dialog.getByLabel("平台地址");
    assert.equal(await platform.inputValue(), `${new URL(base).origin}/api/v1`);
    await dialog.getByRole("button", { name: "保存地址" }).click();
    await page.getByText("已保存平台地址").waitFor();
    await dialog.getByRole("button", { name: "生成令牌与命令" }).click();
    const command = dialog.locator('[data-testid="join-command"]');
    await command.waitFor();
    assert.match(await command.innerText(), /sjt_abcd-secret/);
    assert.match(await command.innerText(), /--profile extension/);
    await dialog.getByText("sjt_abcd…").waitFor();
    await page.keyboard.press("Escape");


    await panel.getByRole("button", { name: "滚动重启 Cube API" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "发起" }).click();
    const progress = panel.locator('[data-testid="rolling-job"][data-status="running"]');
    await progress.getByText("0/2 台").waitFor();
    await progress.getByText("当前：ext-a:cube").waitFor();

    await progress.getByRole("progressbar", { name: /进度 \d+%/ }).waitFor();
    await progress
      .locator('[data-testid="job-elapsed"]')
      .getByText(/已运行 \d\d:\d\d · 当前步骤 \d\d:\d\d/)
      .waitFor();
    const jobLog = progress.locator('[data-testid="job-log"]');
    await jobLog.getByText("2 条").waitFor();
    await jobLog.getByText("[1/2] 摘除 ext-a:cube").waitFor();

    const older = new Date(Date.now() - 3 * 60_000).toISOString();
    store.cluster.job = {
      ...store.cluster.job,
      log: store.cluster.job.log.map((entry) => ({ ...entry, at: older })),
    };
    await progress
      .locator('[data-testid="job-quiet"]')
      .getByText(/已 3 分钟没有新进展/)
      .waitFor({
        timeout: 15_000,
      });
    store.cluster.job = {
      ...store.cluster.job,
      log: [
        ...store.cluster.job.log,
        {
          at: now(),
          level: "info",
          message: "仍在等 ext-a:cube 恢复：已 38 秒（版本 1.7.8，已就绪）",
        },
      ],
    };
    await jobLog.getByText("仍在等 ext-a:cube 恢复").waitFor({ timeout: 15_000 });
    assert.equal(await progress.locator('[data-testid="job-quiet"]').count(), 0);

    await progress.getByRole("button", { name: "取消任务" }).click();
    const cancelled = panel.locator('[data-testid="rolling-job"][data-status="failed"]');
    await cancelled
      .getByText(/已取消/)
      .first()
      .waitFor();

    await cancelled
      .locator('[data-testid="job-log"] [data-level="error"]')
      .getByText(/任务停止：已取消/)
      .waitFor();


    store.cluster.nodes[1].cube_js_mismatch = true;
    await panel.getByText("cube.js 不一致").waitFor({ timeout: 15_000 });


    await panel.getByRole("combobox", { name: "目标版本" }).click();
    await page.getByRole("option", { name: /1\.9\.0/ }).click();
    await panel.getByText("该版本不支持的参数：cube.CUBESQL_STREAM_MODE").waitFor();

    const paramCheck = panel.locator('[data-testid="param-check"]');
    await paramCheck.getByText("还没按官方源码核对参数").waitFor();
    await paramCheck.getByText(/codeload\.github\.com/).waitFor();
    await paramCheck.getByRole("button", { name: "核对参数" }).click();
    await paramCheck.getByText(/已按官方源码核对参数 · 可配置的参数都在源码里/).waitFor();
    await paramCheck.getByText(/cube\.CUBEJS_CONCURRENCY 8 → 16/).waitFor();
    await paramCheck.getByText(/CUBEJS_NEW_THING/).waitFor();
    assert.deepEqual(
      store.calls.filter(([kind]) => kind === "check"),
      [["check", "1.9.0"]],
    );

    const notes = panel.locator('[data-testid="release-notes"]');
    await notes.getByText("1.9.0 更新内容").waitFor();
    await notes.getByText(/新的查询规划/).waitFor({ timeout: 30_000 });

    assert.equal(
      await notes.locator('iframe, script, img[onerror], a[href^="javascript"]').count(),
      0,
      "发布说明里的 HTML 要清洗",
    );
    await panel.getByRole("note", { name: "版本验证说明" }).waitFor();
    await panel.getByRole("button", { name: "部署发布" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "部署发布" }).click();
    const failed = panel.locator('[data-testid="rolling-job"][data-status="failed"]');
    await failed.getByText("已停止").waitFor();
    await failed.getByText(/新旧版本结果不一致/).waitFor();

    assert.deepEqual(store.calls, [

      ["refresh", "true"],
      ["drain", "ext-a:cube"],
      ["settings", `${new URL(base).origin}/api/v1`],
      ["token", "extension"],
      ["rolling"],
      ["cancel", "job-1"],
      ["check", "1.9.0"],
      ["upgrade", "1.9.0"],
    ]);
    assert.deepEqual(errors, []);
    await context.close();
  }


  for (const kind of [
    "delayed-deployment",
    "upgrade-error",
    "versions-error",
    "same-version",
    "deployer-offline",
    "all-drained",
  ]) {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: "zh-CN",
    });
    await installVisualFixtures(context);
    await context.route("**/api/v1/users/me", (route) =>
      route.fulfill({
        json: {
          id: "visual-review",
          code: "visual-review",
          display_name: "设计验收",
          role: "admin",
          has_password: true,
          enabled: true,
          identities: [],
        },
      }),
    );
    await context.route("**/api/v1/admin/semantic-server/settings", (route) =>
      route.fulfill({
        json: {
          catalog,
          values: {},
          revision: 0,
          updated_by: "",
          updated_at: null,
        },
      }),
    );
    await context.route("**/api/v1/admin/semantic-server/status", (route) =>
      route.fulfill({ json: scenario({ agentOnline: true }).status() }),
    );
    const store = clusterState();
    if (kind === "deployer-offline") store.cluster.nodes[0].deployment_online = false;
    if (kind === "all-drained")
      for (const node of store.cluster.nodes)
        for (const instance of node.instances)
          if (instance.service === "cube") {
            instance.state = "drained";
            instance.drained = true;
          }
    await mockCluster(context, store);
    let releaseUpgrade;
    let releaseRetry;
    let releaseCluster;
    let upgradeCalls = 0;
    let upgradeReceived;
    const received = new Promise((resolve) => {
      upgradeReceived = resolve;
    });
    const upgradeGate = new Promise((resolve) => {
      releaseUpgrade = resolve;
    });
    const retryGate = new Promise((resolve) => {
      releaseRetry = resolve;
    });
    const clusterGate = new Promise((resolve) => {
      releaseCluster = resolve;
    });
    await context.route("**/api/v1/admin/semantic-server/target-version", async (route) => {
      assert.equal(route.request().postDataJSON().deploy, true);
      upgradeCalls += 1;
      upgradeReceived();
      await upgradeGate;
      if (kind === "upgrade-error" && upgradeCalls === 1)
        return route.fulfill({
          status: 400,
          json: { error: { code: "VALIDATION", message: "镜像仓库暂时不可达，请稍后重试" } },
        });
      if (kind === "upgrade-error") await retryGate;
      store.cluster.job = job({
        kind: "upgrade",
        automatic: true,
        target_version: "1.9.0",
        instances: ["local:cube"],
        step: "waiting_pipeline",
      });
      return route.fulfill({ json: store.cluster.job });
    });
    await context.route("**/api/v1/admin/semantic-server/cluster", async (route) => {
      if (upgradeCalls) await clusterGate;
      return route.fulfill({ json: store.cluster });
    });
    if (kind === "versions-error") {
      await context.route("**/api/v1/admin/semantic-server/versions", (route) =>
        route.fulfill({
          status: 503,
          json: { error: { code: "UNAVAILABLE", message: "版本清单暂时不可用" } },
        }),
      );
    }
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.goto(`${base}/settings?scope=platform&section=semantic-server`, {
        waitUntil: "domcontentloaded",
      });
      const panel = page.locator('[data-testid="cluster-panel"]');
      await panel.locator('[data-instance="local:cube"]').waitFor();
      if (kind === "all-drained") {
        await panel
          .getByText("没有可用的 Cube API 实例；请检查实例状态，或先恢复已摘除的实例。")
          .waitFor();
        assert.equal(
          await panel
            .getByText(
              "部署执行器没有运行（配置代理在线），暂时不能从页面部署发布：本机要在宿主机安装部署执行器服务（见 cube/README.md「安装本机部署发布执行器」），远程机器的代理要挂载 Docker。",
            )
            .count(),
          0,
        );
      } else if (kind === "deployer-offline") {
        await panel
          .getByText(
            "部署执行器没有运行（配置代理在线），暂时不能从页面部署发布：本机要在宿主机安装部署执行器服务（见 cube/README.md「安装本机部署发布执行器」），远程机器的代理要挂载 Docker。",
          )
          .waitFor();
        assert.equal(
          await panel.getByRole("button", { name: "部署发布", exact: true }).isDisabled(),
          true,
        );
      } else if (kind === "versions-error") {
        await panel.getByRole("alert").filter({ hasText: "版本清单暂时不可用" }).waitFor();
        assert.equal(
          await panel.getByRole("button", { name: "部署发布", exact: true }).isDisabled(),
          true,
        );
      } else if (kind === "same-version") {

        await panel.getByText("要升级或回滚，先在上面选择目标版本。").waitFor();
        assert.equal(await panel.getByText("当前版本无需重复升级，请选择其他版本。").count(), 0);
        assert.equal(
          await panel.getByRole("button", { name: "部署发布", exact: true }).isDisabled(),
          true,
        );
        await panel.getByRole("combobox", { name: "目标版本" }).click();
        assert.equal(
          await page.getByRole("option", { name: /1\.7\.8/ }).getAttribute("aria-disabled"),
          "true",
        );
      } else {
        await panel.getByRole("combobox", { name: "目标版本" }).click();
        await page.getByRole("option", { name: /1\.9\.0/ }).click();
        await panel.getByRole("button", { name: "部署发布", exact: true }).click();
        const dialog = page.getByRole("alertdialog");
        await dialog
          .getByText(
            "将直接部署当前环境：Cube API 验收通过后更新刷新进程和 Cube Store，并等待所有服务回报目标版本。",
          )
          .waitFor();
        await dialog.getByRole("button", { name: "部署发布", exact: true }).click();
        await received;
        await panel
          .getByRole("status")
          .filter({ hasText: "正在解析并确认镜像摘要，请稍候…" })
          .waitFor({ timeout: 2000 });
        assert.equal(
          await panel.getByRole("button", { name: "正在准备升级…", exact: true }).isDisabled(),
          true,
        );
        assert.equal(await panel.getByRole("combobox", { name: "目标版本" }).isDisabled(), true);
        assert.equal(upgradeCalls, 1, "等待镜像摘要时不能重复提交");
        releaseUpgrade();
        if (kind === "upgrade-error") {
          await panel
            .getByRole("alert")
            .filter({ hasText: "镜像仓库暂时不可达，请稍后重试" })
            .waitFor();
          assert.equal(
            await panel.getByRole("button", { name: "部署发布", exact: true }).isDisabled(),
            false,
          );
          assert.equal(await panel.locator('[data-testid="rolling-job"]').count(), 0);

          await panel.getByRole("button", { name: "部署发布", exact: true }).click();
          await page
            .getByRole("alertdialog")
            .getByRole("button", { name: "部署发布", exact: true })
            .click();
          await panel
            .getByRole("status")
            .filter({ hasText: "正在解析并确认镜像摘要，请稍候…" })
            .waitFor();
          assert.equal(
            await panel.getByRole("alert").filter({ hasText: "镜像仓库暂时不可达" }).count(),
            0,
          );
          releaseRetry();
          await panel
            .locator('[data-testid="rolling-job"][data-status="running"]')
            .getByText("正在部署 Cube API")
            .waitFor({ timeout: 2000 });
          assert.equal(upgradeCalls, 2, "失败后重试应创建一次新的请求");
        } else {

          const progress = panel.locator('[data-testid="rolling-job"][data-status="running"]');
          await progress.getByText("正在部署 Cube API").waitFor({ timeout: 2000 });
          assert.equal(await progress.getByRole("link", { name: "打开 Deploy 流水线" }).count(), 0);
          await panel.getByText("已有滚动任务进行中，请等待完成或取消后再升级。").waitFor();
          assert.equal(
            await panel.getByRole("button", { name: "部署发布", exact: true }).isDisabled(),
            true,
          );
          await page.getByText("已创建升级到 1.9.0 的任务").waitFor();
        }
      }
      assert.deepEqual(errors, []);
      console.log(`semantic-server-upgrade: PASS (${kind})`);
    } finally {
      releaseUpgrade();
      releaseRetry();
      releaseCluster();
      await context.close();
    }
  }
  console.log(
    upgradeOnly
      ? "semantic-server-smoke: PASS（升级请求等待、当前环境直接部署、离线禁用、失败后重试、版本加载错误、同版本禁用原因）"
      : "semantic-server-smoke: PASS（加载、分标签（含原系统状态）、参数按版本（混跑提示、源码核对标注、清除不适用的值、核对参数）、无修改不显示保存栏、改参数、保存并重启确认、轮询生效、确认不了时 2 分钟提示、平台侧不重启、代理离线禁用；集群机器表、摘除、平台地址、添加机器、滚动重启进度与取消、cube.js 不一致标记、官方版本更新内容（HTML 清洗）、试点失败；升级等待、当前环境直接部署、离线禁用、失败后重试、版本加载错误、同版本禁用原因）",
  );
} finally {
  await browser.close();
}
