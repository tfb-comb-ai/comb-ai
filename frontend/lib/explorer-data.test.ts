import { describe, it, expect, vi } from "vitest";
import { fetchCompleteResult, toExplorerData, parseExplorerConfig } from "./explorer-data";
import type { QueryResult } from "./contracts.gen";
import { buildNativeQuery } from "./native-query";
const result: QueryResult = {
  columns: [
    { name: "market", type: "string", role: "dimension" },
    { name: "count", type: "decimal", role: "metric" },
  ],
  rows: [["cn", "2"]],
  version: "abc",
  semantic_revision: "rev",
  execution_time_ms: 1,
};
const native = (rows = [{ "v.market": "cn", "v.count": "2" }], cursor?: string) => ({
  data: rows,
  annotation: {
    dimensions: { "v.market": { type: "string" } },
    measures: { "v.count": { type: "number" } },
  },
  release_id: "rev",
  snapshot_set_id: "a".repeat(64),
  next_cursor: cursor,
});
const query = () =>
  buildNativeQuery({ modelId: "m", view: "v", dimensions: ["market"], measures: ["count"] });
describe("exploration boundary", () => {
  it("pins every page and never silently truncates", async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce(native(undefined, "next"))
      .mockResolvedValueOnce(native());
    const r = await fetchCompleteResult(query(), run, new AbortController().signal, 10);
    expect(r.rows).toHaveLength(2);
    expect(run.mock.calls[1][0]).toMatchObject({
      cursor: "next",
      snapshot_set_id: "a".repeat(64),
    });
  });
  it("rejects another artifact and oversized results", async () => {
    await expect(
      fetchCompleteResult(
        { ...query(), snapshot_set_id: "b".repeat(64) },
        async () => native(),
        new AbortController().signal,
        10,
      ),
    ).rejects.toThrow();
    await expect(
      fetchCompleteResult(
        query(),
        async () => native(undefined, "more"),
        new AbortController().signal,
        1,
      ),
    ).rejects.toThrow(/范围/);
  });
  it("preserves decimal amounts and unsafe integers as exact text", () => {
    const data = toExplorerData({
      ...result,
      rows: [
        ["cn", "123.4500"],
        ["hk", "9007199254740993"],
      ],
    });
    expect(data.rows[0].count).toBe("123.4500");
    expect(data.types.count).toBe("string");
    expect(toExplorerData(result).rows[0].count).toBe(2);
  });
  it("rejects configurations from another model or version", () => {
    expect(() =>
      parseExplorerConfig(
        JSON.stringify({
          format: 1,
          tool: "graphic",
          model: "other",
          artifact: "abc",
          view: "v",
          config: [],
        }),
        { tool: "graphic", model: "m", artifact: "abc", view: "v" },
      ),
    ).toThrow();
  });
});

it("binds saved layouts to the selected columns", () => {
  const identity = {
    tool: "graphic" as const,
    model: "m",
    artifact: "abc",
    view: "v",
    fields: ["count"],
  };
  expect(() =>
    parseExplorerConfig(
      JSON.stringify({ format: 1, ...identity, fields: ["other"], config: [] }),
      identity,
    ),
  ).toThrow();
});

it("automatically pages beyond 50000 rows and pins ordering with the cursor", async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce({
      ...native(
        Array.from({ length: 50000 }, () => ({ "v.market": "cn", "v.count": "1" })),
        "next",
      ),
    })
    .mockResolvedValueOnce(native());
  const all = await fetchCompleteResult(
    buildNativeQuery({
      modelId: "m",
      view: "v",
      dimensions: ["market"],
      measures: ["count"],
      order: [["market", "asc"]],
    }),
    run,
    new AbortController().signal,
  );
  expect(all.rows).toHaveLength(50001);
  expect(run.mock.calls[1][0].query.order).toEqual([["v.market", "asc"]]);
});
