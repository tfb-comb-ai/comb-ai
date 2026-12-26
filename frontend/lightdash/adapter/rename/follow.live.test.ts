
















import { describe, expect, it } from "vitest";

import { prepareFollowers } from "@/lib/rename-follow";

import { followRenames } from "./follow";

const token = process.env.SHUZI_LIVE_TOKEN;
const apiBase = process.env.API_BASE || "http://127.0.0.1:8000";
const tag = Math.random().toString(36).slice(2, 8);
const SALES = `acc_sales_${tag}`;
const FIN = `acc_fin_${tag}`;
const CONFIRM = new URLSearchParams({ recycle: "false", confirmation: "确认删除" });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Json = Record<string, any>;

async function raw(method: string, path: string, body?: unknown) {
  const res = await fetch(`${apiBase}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function call(method: string, path: string, body?: unknown): Promise<any> {
  const res = await raw(method, path, body);
  if (res.status >= 300)
    throw new Error(`${method} ${path} → ${res.status}\n${JSON.stringify(res.body).slice(0, 800)}`);
  return res.body;
}

const chart = (dim: string, metric: string): Json => ({
  kind: "chart",
  binding: {
    kind: "cube",
    model: {
      id: FIN,
      name: FIN,
      semantic_revision: "r",
      views: ["calendar"],
      release_id: "rel",
      artifact_id: "art",
      members: [],
    },
    view_name: "calendar",
  },
  config: {
    tableName: `${FIN}__calendar`,
    metricQuery: {
      exploreName: `${FIN}__calendar`,
      limit: 500,
      dimensions: [`calendar_${dim}`],
      metrics: [`calendar_${metric}`],
      filters: {
        dimensions: {
          id: "g",
          and: [
            {
              id: "r",
              target: { fieldId: `calendar_${dim}` },
              operator: "notNull",
              values: [],
            },
          ],
        },
      },
      sorts: [{ fieldId: `calendar_${metric}`, descending: true }],
      tableCalculations: [
        { name: "twice", displayName: "两倍", sql: `\${calendar.${metric}} * 2` },
      ],
    },
    chartConfig: { type: "table" },
    tableConfig: { columnOrder: [`calendar_${dim}`, `calendar_${metric}`, "twice"] },
  },
});
const dashboard = (dim: string, metric: string): Json => ({
  kind: "dashboard",
  binding: null,
  config: {

    tiles: [
      {
        uuid: "11111111-1111-4111-8111-111111111111",
        type: "saved_chart",
        x: 0,
        y: 0,
        w: 18,
        h: 9,
        properties: { savedChartUuid: "~c0" },
      },
    ],

    charts: { c0: (({ kind: _kind, ...rest }) => rest)(chart(dim, metric)) },
    filters: {
      dimensions: [
        {
          id: "f1",
          label: "年份",
          target: { fieldId: `calendar_${dim}`, tableName: "calendar" },
          operator: "notNull",
          values: [],
        },
      ],
      metrics: [],
      tableCalculations: [],
    },
  },
});

describe.skipIf(!token)("改名跟随：真栈验收", () => {
  it(
    "数据集列改名、模型字段改名都跟着走，撤销一起回去，全程照常出数",
    { timeout: 900_000 },
    async () => {
      const space = await call("POST", "/spaces", { kind: "team", name: `验收-改名跟随-${tag}` });
      const sid = space.id;
      const code = `/spaces/${sid}/code`;
      const resource = (kind: string, c: string) =>
        call("GET", `${code}/resources/${kind}/${encodeURIComponent(c)}`);

      async function waitApplied(id: string) {
        const deadline = Date.now() + 600_000;
        while (Date.now() < deadline) {
          const record = await call("GET", `${code}/applies/${id}`);
          if (!["queued", "building", "checked"].includes(record.state)) {
            expect(record.state, record.error).toBe("applied");
            return record;
          }
          await sleep(2000);
        }
        throw new Error(`应用 ${id} 超时`);
      }
      async function waitLive(sinceId: string | null) {
        const deadline = Date.now() + 600_000;
        while (Date.now() < deadline) {
          const [latest] = await call("GET", `${code}/environments/production/deployments`);
          if (latest && latest.id !== sinceId && !["queued", "running"].includes(latest.status)) {
            expect(latest.status, latest.error).toBe("succeeded");
            return latest;
          }
          await sleep(2000);
        }
        throw new Error("部署超时");
      }

      async function rows(definition: Json) {
        const query = definition.config.metricQuery;
        const member = (id: string) => `calendar.${id.slice("calendar_".length)}`;
        const result = await call("POST", "/query", {
          model_id: FIN,
          view: "calendar",
          query: {
            dimensions: query.dimensions.map(member),
            measures: query.metrics.map(member),
            limit: 10,
          },
        });

        return (result.data as Json[]).map((row) =>
          Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)])),
        );
      }
      async function applyAndWait(item: Json, followers: Json[] = []) {
        const checked = await call("POST", `${code}/apply/check`, { items: [item], followers });
        expect(checked.blockers, JSON.stringify(checked.broken)).toEqual([]);
        const record = await call("POST", `${code}/apply`, {
          idempotency_key: crypto.randomUUID(),
          items: [item],
          followers,
          check_id: checked.check_id,
        });
        return { checked, record: await waitApplied(record.id) };
      }

      try {

        await call("PUT", `${code}/settings`, {
          required_approvals: 0,
          require_code_owner_review: false,
          allow_self_approval: true,
        });
        const env = (await call("GET", `${code}/environments`))[0];
        await call("PUT", `${code}/environments/production`, {
          auto_deploy: true,
          row_policies: { [FIN]: { unrestricted: true } },
          expected_revision: env.revision,
        });
        const draft = await call("POST", `${code}/draft`);
        const put = (kind: string, c: string, definition: Json, name?: string) =>
          call("PUT", `${code}/changes/${draft.id}/resources/${kind}/${encodeURIComponent(c)}`, {
            definition,
            base: {},
            ...(name ? { name, directory: c } : {}),
          });
        await put("dataset", SALES, {
          id: SALES,
          name: "日期",
          space_id: sid,
          tables: [
            {
              id: "days",
              name: "日期",
              source: { kind: "date_table", start: "2026-01-01", end: "2026-01-03" },
              grain: ["date_key"],
              storage_mode: "materialized",
              columns: [
                { column: "date_key", type: "date", nullable: false },
                { column: "year", type: "integer", nullable: false },
              ],
            },
          ],
        });
        await put("model", FIN, {
          id: FIN,
          name: "财务",
          space_id: sid,
          native: {
            cubes: [
              {
                name: "days",
                dimensions: [
                  { name: "date_key", sql: '"date_key"', type: "string", primary_key: true },
                  { name: "year", sql: "{CUBE}.year", type: "number" },
                ],
                measures: [{ name: "n", type: "count" }],
              },
            ],
            views: [{ name: "calendar", cubes: [{ join_path: "days", includes: ["n", "year"] }] }],
          },
          bindings: { days: { collection_id: SALES, definition_revision: 1, table_id: "days" } },
        });
        await put("chart", "alpha", chart("year", "n"), "甲");
        await put("dashboard", "board", dashboard("year", "n"), "看板");
        const published = await call("POST", `${code}/changes/${draft.id}/publish`, {
          note: "验收：初始内容",
        });
        expect(published.state, JSON.stringify(published.blockers)).toBe("published");
        await waitLive(null);
        const repo = await call("GET", code);
        expect(repo.model_apply_ready, repo.apply_blocked_reason).toBe(true);
        expect(await rows((await resource("chart", "alpha")).definition)).toEqual([
          { "calendar.year": "2026", "calendar.n": "3" },
        ]);


        const ds = await resource("dataset", SALES);
        const table = ds.definition.tables[0];
        table.columns = [
          { column: "date_key", type: "date", nullable: false },
          { column: "y", type: "integer", nullable: false },
        ];

        table.source = {
          kind: "sql",
          sql:
            "select cast(d as date) as date_key, 2026 as y" +
            " from generate_series(date '2026-01-01', date '2026-01-03', interval 1 day) as t(d)",
        };
        table.lineage = { columns: { y: "days.year" } };
        const step2 = await applyAndWait({
          kind: "dataset",
          code: SALES,
          op: "save",
          definition: ds.definition,
          base: ds.files,
        });
        expect(step2.checked.follow.map((f: Json) => [f.code, f.auto, f.changes])).toEqual([
          [FIN, true, ["days.year → y"]],
        ]);
        const fin2 = await resource("model", FIN);
        expect(fin2.definition.native.cubes[0].dimensions[1].sql).toBe("{CUBE}.y");
        expect(await rows((await resource("chart", "alpha")).definition)).toEqual([
          { "calendar.year": "2026", "calendar.n": "3" },
        ]);


        const native = structuredClone(fin2.definition.native);
        native.cubes[0].measures[0].name = "total";
        native.cubes[0].dimensions[1].name = "yr";
        native.views[0].cubes[0].includes = ["total", "yr"];
        const item = {
          kind: "model",
          code: FIN,
          op: "save",
          definition: {
            ...fin2.definition,
            native,
            lineage: { "days.total": "days.n", "days.yr": "days.year" },
          },
          base: fin2.files,
        };
        const first = await call("POST", `${code}/apply/check`, { items: [item] });
        expect(first.renames.map((r: Json) => [r.old, r.new])).toEqual([
          ["calendar_n", "calendar_total"],
          ["calendar_year", "calendar_yr"],
        ]);
        expect(first.blockers.map((b: Json) => b.kind)).toEqual(["breaks_reports"]);
        const ready = await prepareFollowers(
          first,
          (kind, c) => resource(kind, c),
          async (kind, definition, renames) => followRenames(kind, definition, renames),
        );
        expect(ready.failed).toEqual([]);
        expect(ready.followers.map((f) => f.code).sort()).toEqual(["alpha", "board"]);
        const step3 = await applyAndWait(item, ready.followers as Json[]);
        expect(step3.record.resources.map((r: Json) => [r.code, r.follow])).toEqual([
          [FIN, false],
          ["alpha", true],
          ["board", true],
        ]);
        const alpha = (await resource("chart", "alpha")).definition;
        const q = alpha.config.metricQuery;
        expect([q.dimensions, q.metrics]).toEqual([["calendar_yr"], ["calendar_total"]]);
        expect(q.sorts[0].fieldId).toBe("calendar_total");
        expect(q.filters.dimensions.and[0].target.fieldId).toBe("calendar_yr");
        expect(q.tableCalculations[0].sql).toBe("${calendar.total} * 2");
        expect(alpha.config.tableConfig.columnOrder).toEqual([
          "calendar_yr",
          "calendar_total",
          "twice",
        ]);
        const board = (await resource("dashboard", "board")).definition;
        expect(board.config.charts.c0.config.metricQuery.metrics).toEqual(["calendar_total"]);
        expect(board.config.filters.dimensions[0].target.fieldId).toBe("calendar_yr");
        expect(await rows(alpha)).toEqual([{ "calendar.yr": "2026", "calendar.total": "3" }]);


        const undone = await call("POST", `${code}/applies/${step3.record.id}/revert`, {
          discard_draft: false,
        });
        await waitApplied(undone.record.id);
        const back = (await resource("chart", "alpha")).definition;
        expect(back.config.metricQuery.metrics).toEqual(["calendar_n"]);
        expect(
          (await resource("dashboard", "board")).definition.config.filters.dimensions[0].target
            .fieldId,
        ).toBe("calendar_year");
        expect(await rows(back)).toEqual([{ "calendar.year": "2026", "calendar.n": "3" }]);
      } finally {
        try {

          await raw("DELETE", `${code}/draft`);
          const live = await raw("GET", `${code}/resources/dataset/${SALES}`);
          if (live.status === 200) {
            const last = (await call("GET", `${code}/environments/production/deployments`))[0];
            const clean = await call("POST", `${code}/draft`);
            for (const [kind, ident] of [
              ["dashboard", "board"],
              ["chart", "alpha"],
              ["model", FIN],
              ["dataset", SALES],
            ]) {
              const doc = await raw(
                "GET",
                `${code}/changes/${clean.id}/resources/${kind}/${ident}`,
              );
              if (doc.status !== 200) continue;
              await call("DELETE", `${code}/changes/${clean.id}/resources/${kind}/${ident}`, {
                base: doc.body.files,
              });
            }
            await call("POST", `${code}/changes/${clean.id}/publish`, { note: "验收：清理" });
            await waitLive(last?.id ?? null);
          }
          const trash = await call("GET", `/spaces/${sid}/files?trash=true`);
          for (const f of trash.items ?? trash)
            await call("DELETE", `/spaces/${sid}/files/${f.id}?${CONFIRM}`, {
              expected_revision: f.revision,
            });
          for (const entry of await call("GET", "/recycle"))
            if (entry.space_id === sid) await call("DELETE", `/recycle/${entry.id}?${CONFIRM}`);
          const archived = await call("PATCH", `/spaces/${sid}`, {
            expected_revision: space.revision,
            archived: true,
          });
          await call("DELETE", `/spaces/${sid}`, {
            expected_revision: archived.revision,
            confirmation_name: archived.name,
          });
        } catch (error) {
          console.error(`清理空间 ${sid} 没做完，请手工删除：${(error as Error).message}`);
        }
      }
    },
  );
});
