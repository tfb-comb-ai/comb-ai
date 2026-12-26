













import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

import { createCodeFixture, reportIdOf } from "./code-fixtures.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });
const now = () => new Date().toISOString();
const SPACE = "visual-space";
const page = (title) =>
  `<!doctype html><html><body><main style="padding:24px"><h1>${title}</h1><p>按查看者本人的权限取数</p></main></body></html>`;
const app = (name) => ({ name, kind: "dataapp", binding: null, config: { html: page(name) } });

const launch = { args: ["--no-sandbox", "--disable-gpu"] };
if (process.env.SHOT_CHROME) launch.executablePath = process.env.SHOT_CHROME;
const browser = await chromium.launch(launch);
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: "zh-CN",
});
await installVisualFixtures(context, {
  permissions: ["portal.edit", "code.view"],
  code: createCodeFixture({
    spaceId: SPACE,
    dataapps: { weekly: app("经营周报"), monthly: app("经营月报"), region: app("区域对比页") },
  }),
});

const FILES = ["weekly", "monthly", "region"].map((code, i) => ({
  id: reportIdOf(SPACE, "dataapp", code),
  space_id: SPACE,
  parent_id: null,
  name: ["经营周报", "经营月报", "区域对比页"][i],
  kind: "dataapp",
  path: "/x",
  revision: 1,
  latest_version: 1,
  published_version: 1,
  created_by: "visual-review",
  updated_by: "visual-review",
  created_at: now(),
  updated_at: now(),
  deleted_at: null,
  expires_at: null,
  trash_root_id: null,
  source_file_id: null,
  document: app(["经营周报", "经营月报", "区域对比页"][i]),
}));
const [weekly, monthly, region] = FILES;


let seq = 0;
const nodes = [];
const marks = new Map();
const calls = [];
function makeNode(body) {
  const file = body.ref && FILES.find((f) => f.id === body.ref.file_id);
  const siblings = nodes.filter((n) => n.parent_id === (body.parent_id ?? null));
  const node = {
    id: `n${++seq}`,
    space_id: SPACE,
    parent_id: body.parent_id ?? null,
    kind: body.kind,
    position: siblings.length,
    own_title: body.title ?? "",
    title: body.title || file?.name || "",
    note: body.note ?? "",
    ref: body.ref ? { type: "report", file_id: body.ref.file_id } : null,
    audience: body.audience ?? null,
    revision: 1,
    unreachable: 0,
    created_at: now(),
    report: file
      ? {
          file_id: file.id,
          kind: "dataapp",
          name: file.name,
          owner_id: "visual-review",
          owner_name: "设计验收",
          updated_at: now(),
          live: true,
          shared: false,
        }
      : null,
  };
  nodes.push(node);
  return node;
}
const top = makeNode({ kind: "section", title: "经营总览" });
const sub = makeNode({ kind: "section", title: "周报月报", parent_id: top.id });
makeNode({
  kind: "item",
  parent_id: sub.id,
  ref: { file_id: weekly.id },
  note: "新签、出租、回款一页看完",
});
makeNode({ kind: "item", parent_id: sub.id, ref: { file_id: monthly.id } });
makeNode({ kind: "item", parent_id: sub.id, ref: { file_id: region.id } });
const decorate = (n) => ({
  ...n,
  favorite: !!marks.get(n.id)?.favorite,
  pinned: !!marks.get(n.id)?.pinned,
});
const pathOf = (n) => {
  const out = [];
  for (let p = n.parent_id; p; p = nodes.find((x) => x.id === p)?.parent_id)
    out.unshift(nodes.find((x) => x.id === p).title);
  return out;
};
const hit = (n) => ({ node: decorate(n), space_name: "个人空间", path: pathOf(n) });
const tree = () => ({
  space_id: SPACE,
  space_name: "个人空间",
  can_maintain: true,
  nodes: nodes.map(decorate),
});
const items = () => nodes.filter((n) => n.kind === "item");

await context.route("**/api/v1/spaces/*/files**", (route) => {
  const url = new URL(route.request().url());
  const id = url.pathname.split("/").pop();
  const found = FILES.find((f) => f.id === id);
  if (found) return route.fulfill({ json: found });
  if (url.pathname.endsWith("/files"))
    return route.fulfill({
      json: {
        items: FILES.map(({ document, ...f }) => f),
        total: FILES.length,
        offset: 0,
        limit: 30,
      },
    });
  return route.fallback();
});
await context.route(/\/api\/v1\/(portal|spaces\/[^/]+\/portal)/, async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  const path = url.pathname.replace("/api/v1", "");
  const method = req.method();
  const json = (body, status = 200) => route.fulfill({ status, json: body });
  const body = method === "GET" || method === "DELETE" ? null : req.postDataJSON();
  calls.push({ method, path, body });
  if (path === "/portal/tree") return json({ spaces: [tree()] });
  if (path === "/portal/home")
    return json({
      recent: [],
      favorites: items()
        .filter((n) => marks.get(n.id)?.favorite)
        .map(hit),
      pinned: items()
        .filter((n) => marks.get(n.id)?.pinned)
        .map(hit),
      new: items().map(hit),
      mine: items().map(hit),
      report_count: items().length,
      space_count: 1,
    });
  if (path === "/portal/search") {
    const q = url.searchParams.get("q") ?? "";
    return json({
      items: items()
        .filter((n) => q && n.title.includes(q))
        .map(hit),
      sections: nodes.filter((n) => n.kind === "section" && q && n.title.includes(q)).map(hit),
    });
  }
  let m = path.match(/^\/portal\/items\/(.+)$/);
  if (m) {
    const n = nodes.find((x) => x.id === m[1]);
    if (!n) return json({ error: { code: "NOT_FOUND", message: "条目不存在或你看不到" } }, 404);
    const siblings = items()
      .filter((x) => x.parent_id === n.parent_id)
      .sort((a, b) => a.position - b.position);
    return json({ hit: hit(n), siblings: siblings.map(decorate), can_maintain: true });
  }
  m = path.match(/^\/portal\/marks\/(.+)$/);
  if (m) {
    marks.set(m[1], { ...marks.get(m[1]), ...body });
    return json(decorate(nodes.find((x) => x.id === m[1])));
  }
  if (path === `/spaces/${SPACE}/portal`) return json(tree());
  if (path === `/spaces/${SPACE}/portal/audience-options`)
    return json({
      roles: [{ id: "r1", name: "报表查看人员" }],
      people: [{ id: "visual-review", name: "设计验收" }],
      groups: [],
      groups_enabled: false,
    });
  if (path === `/spaces/${SPACE}/portal/nodes` && method === "POST") {

    if (
      body.kind === "item" &&
      !body.grant_view &&
      !body.accept_unreachable &&
      body.parent_id !== sub.id
    )
      return json(
        {
          error: {
            code: "CONFLICT",
            message: "有人看得到这个条目、但打不开报表",
            params: {
              check: {
                ok: false,
                audience_size: 9,
                reports: [
                  {
                    file_id: body.ref.file_id,
                    name: "经营月报",
                    blocked: [
                      { user_id: "u1", name: "王建国" },
                      { user_id: "u2", name: "陈立" },
                    ],
                    can_grant: true,
                    model_blocked: [],
                    models: [],
                  },
                ],
              },
            },
          },
        },
        409,
      );
    return json(decorate(makeNode(body)));
  }
  return json({ error: { code: "NOT_FOUND", message: path } }, 404);
});

const tab = await context.newPage();
const errors = [];
tab.on("pageerror", (e) => errors.push(e.message));


await tab.goto(`${base}/reports`);
await tab.locator(`[data-portal-space="${SPACE}"]`).waitFor();
await tab.locator(`[data-portal-tree-section="${top.id}"]`).waitFor();
await tab.locator('[data-slot="portal-new"]').getByText("经营周报").waitFor();
await shot(tab, "report-center-home");


await tab.getByRole("button", { name: "我做的" }).click();
await tab.locator('[data-portal-item] [data-slot="portal-preview"]').first().waitFor();
assert.equal(await tab.locator("[data-portal-item]").count(), 3);
await shot(tab, "report-center-mine");


await tab.locator(`[data-portal-tree-section="${sub.id}"]`).click();
await tab.getByRole("heading", { name: "周报月报" }).waitFor();
assert.equal(await tab.locator("[data-portal-item]").count(), 3);
await shot(tab, "report-center-section");


await tab.keyboard.press("Control+k");
await tab.locator("[cmdk-input]").first().fill("月报");
const paletteItem = tab.locator("[data-portal-palette]").first();
await paletteItem.waitFor();
await shot(tab, "report-center-palette");
await paletteItem.click();
await tab.waitForURL(/\/reports\/view\?item=/);
const monthlyNode = items().find((n) => n.ref.file_id === monthly.id);
assert.ok(tab.url().includes(monthlyNode.id), tab.url());


await tab.locator('[data-slot="portal-view-bar"]').waitFor();
await tab.locator('[data-slot="portal-rail"]').getByText("经营周报").waitFor();


await tab.locator('[data-slot="dataapp-readonly"]').waitFor({ timeout: 60_000 });
for (const text of ["替换 HTML", "编辑 HTML", "请求修改", "修改历史"])
  assert.equal(await tab.getByText(text, { exact: true }).count(), 0, `查看页不该有「${text}」`);
assert.equal(await tab.locator('[data-slot="live-page"]').count(), 0);
await tab.getByRole("button", { name: "在报表库中打开" }).waitFor();
await tab.locator('[data-slot="portal-switcher"]').click();
await tab.getByRole("option", { name: /区域对比页/ }).waitFor();
await tab.waitForTimeout(400);
await shot(tab, "report-center-view");
await tab.keyboard.press("Escape");
await tab
  .locator("body")
  .click({ position: { x: 700, y: 20 } })
  .catch(() => {});
await tab.keyboard.press("]");
const regionNode = items().find((n) => n.ref.file_id === region.id);
await tab.waitForURL(new RegExp(regionNode.id));


await tab.getByRole("button", { name: "收藏", exact: true }).click();
await tab.getByRole("button", { name: "固定到侧栏" }).click();
await tab.locator(`[data-nav-pin="${regionNode.id}"]`).waitFor({ state: "attached" });
assert.equal(marks.get(regionNode.id)?.favorite, true);


await tab.goto(`${base}/reports`);
await tab.locator('[data-slot="portal-favorites"]').getByText("区域对比页").waitFor();
await tab.locator('[data-slot="portal-preview"]').first().waitFor();
await shot(tab, "report-center-home-filled");
await tab.locator('[data-slot="portal-maintain"]').click();
await tab.locator('[data-slot="portal-new-section"]').click();
await tab.getByRole("dialog").getByRole("textbox").fill("管理层专用");
await tab.getByRole("dialog").getByRole("button", { name: "新建" }).click();
const created = await (async () => {
  for (let i = 0; i < 50 && !nodes.find((n) => n.title === "管理层专用"); i++)
    await tab.waitForTimeout(100);
  return nodes.find((n) => n.title === "管理层专用");
})();
assert.ok(created, "新栏目建好了");
await tab.locator(`[data-portal-row="${created.id}"] [data-slot="portal-add-report"]`).click();
await tab.locator(`[data-portal-pick="${monthly.id}"]`).click();
await tab.locator('[data-slot="portal-add-confirm"]').click();
await tab
  .locator('[data-slot="portal-unreachable"]')
  .getByText(/王建国/)
  .waitFor();
await shot(tab, "report-center-maintain");
await tab.locator('[data-slot="portal-grant"]').click();
await tab.getByRole("dialog").waitFor({ state: "detached" });
const granted = calls.find((c) => c.method === "POST" && c.body?.grant_view);
assert.ok(granted && granted.body.ref.file_id === monthly.id, "同时授予查看带上了 grant_view");
await tab.locator('[data-slot="portal-maintain-done"]').click();


await tab.goto(`${base}/reports?file=${weekly.id}`);
await tab.waitForURL(/\/reports\/library\?file=/);

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("report-center-smoke ok");
