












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
describe.skipIf(!token)("复制：真栈验收", () => {
  it(
    "复制模型（连同数据集和报表）各管各的，副本上改名后替换原本、原本的报表跟着走",
    { timeout: 900_000 },
    async () => {
      const space = await call("POST", "/spaces", { kind: "team", name: `验收-复制-${tag}` });
      const sid = space.id;
      const code = `/spaces/${sid}/code`;
      const resource = (kind: string, c: string) =>
        call("GET", `${code}/resources/${kind}/${encodeURIComponent(c)}`);
      const tryResource = (kind: string, c: string) =>
        raw("GET", `${code}/resources/${kind}/${encodeURIComponent(c)}`);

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
      async function rows(model: string, dimension: string, measure: string) {
        const result = await call("POST", "/query", {
          model_id: model,
          view: "calendar",
          query: {
            dimensions: [`calendar.${dimension}`],
            measures: [`calendar.${measure}`],
            limit: 10,
          },
        });
        return (result.data as Json[]).map((row) =>
          Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)])),
        );
      }
      async function copyOf(body: Json) {
        const checked = await call("POST", `${code}/copy/check`, body);
        expect(checked.blockers).toEqual([]);
        const record = await call("POST", `${code}/copy`, {
          ...body,
          idempotency_key: crypto.randomUUID(),
          check_id: checked.check_id,
        });
        return { checked, record: await waitApplied(record.id) };
      }
      const copies: [string, string][] = [];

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
        const published = await call("POST", `${code}/changes/${draft.id}/publish`, {
          note: "验收：初始内容",
        });
        expect(published.state, JSON.stringify(published.blockers)).toBe("published");
        await waitLive(null);
        expect(await rows(FIN, "year", "n")).toEqual([
          { "calendar.year": "2026", "calendar.n": "3" },
        ]);
        const alphaBefore = (await resource("chart", "alpha")).files;


        const isolated = await copyOf({
          kind: "model",
          code: FIN,
          to: `${FIN}_iso`,
          with_datasets: true,
          with_reports: true,
        });
        copies.push(["model", `${FIN}_iso`], ["dataset", `${SALES}_copy`], ["chart", "alpha_copy"]);
        expect(isolated.checked.copied_tables).toEqual([`${SALES}_copy.days`]);
        expect(await rows(`${FIN}_iso`, "year", "n")).toEqual([
          { "calendar.year": "2026", "calendar.n": "3" },
        ]);
        const isoModel = (await resource("model", `${FIN}_iso`)).definition;
        expect(isoModel.bindings.days.collection_id).toBe(`${SALES}_copy`);
        const alphaCopy = (await resource("chart", "alpha_copy")).definition;
        expect(alphaCopy.config.metricQuery.exploreName).toBe(`${FIN}_iso__calendar`);
        expect((await resource("chart", "alpha")).files).toEqual(alphaBefore);


        await copyOf({ kind: "model", code: FIN, to: `${FIN}_try` });
        copies.push(["model", `${FIN}_try`]);
        const tryModel = await resource("model", `${FIN}_try`);
        const native = structuredClone(tryModel.definition.native);
        native.cubes[0].measures[0].name = "total";
        native.views[0].cubes[0].includes = ["total", "year"];
        const edit = {
          kind: "model",
          code: `${FIN}_try`,
          op: "save",
          definition: { ...tryModel.definition, native, lineage: { "days.total": "days.n" } },
          base: tryModel.files,
        };
        const editCheck = await call("POST", `${code}/apply/check`, { items: [edit] });
        expect(editCheck.blockers).toEqual([]);
        const edited = await call("POST", `${code}/apply`, {
          idempotency_key: crypto.randomUUID(),
          items: [edit],
          check_id: editCheck.check_id,
        });
        await waitApplied(edited.id);
        expect(await rows(FIN, "year", "n")).toEqual([
          { "calendar.year": "2026", "calendar.n": "3" },
        ]);

        const latest = (await resource("model", `${FIN}_try`)).definition;
        const original = await resource("model", FIN);
        const item = {
          kind: "model",
          code: FIN,
          op: "save",
          definition: { ...latest, id: FIN, name: original.definition.name },
          base: original.files,
        };
        const first = await call("POST", `${code}/apply/check`, { items: [item] });
        expect(first.renames.map((r: Json) => [r.old, r.new])).toEqual([
          ["calendar_n", "calendar_total"],
        ]);
        const ready = await prepareFollowers(
          first,
          (kind, c) => resource(kind, c),
          async (kind, definition, renames) => followRenames(kind, definition, renames),
        );
        expect(ready.followers.map((f) => f.code)).toEqual(["alpha"]);
        const checked = await call("POST", `${code}/apply/check`, {
          items: [item],
          followers: ready.followers,
        });
        expect(checked.blockers).toEqual([]);
        const replaced = await call("POST", `${code}/apply`, {
          idempotency_key: crypto.randomUUID(),
          items: [item],
          followers: ready.followers,
          check_id: checked.check_id,
        });
        await waitApplied(replaced.id);
        const alpha = (await resource("chart", "alpha")).definition;
        expect(alpha.config.metricQuery.metrics).toEqual(["calendar_total"]);
        expect(await rows(FIN, "year", "total")).toEqual([
          { "calendar.year": "2026", "calendar.total": "3" },
        ]);
        expect((await resource("model", FIN)).definition.name).toBe("财务");

        expect(await rows(`${FIN}_iso`, "year", "n")).toEqual([
          { "calendar.year": "2026", "calendar.n": "3" },
        ]);
      } finally {
        try {
          await raw("DELETE", `${code}/draft`);
          const live = await tryResource("dataset", SALES);
          if (live.status === 200) {
            const last = (await call("GET", `${code}/environments/production/deployments`))[0];
            const clean = await call("POST", `${code}/draft`);
            for (const [kind, ident] of [
              ["chart", "alpha_copy"],
              ["chart", "alpha"],
              ...copies.filter(([k]) => k === "model"),
              ["model", FIN],
              ...copies.filter(([k]) => k === "dataset"),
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
