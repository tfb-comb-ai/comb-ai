import { describe, expect, it } from "vitest";
import { buildNativeQuery, toQueryResult } from "./native-query";

describe("native Cube query", () => {
  it("qualifies members and keeps precise filter values as strings", () => {
    const query = buildNativeQuery({
      modelId: "valuation",
      view: "report",
      measures: ["amount"],
      dimensions: ["region"],
      filters: [{ field: "amount", op: "eq", value: "9007199254740993.123456" }],
    });
    expect(query.query.measures).toEqual(["report.amount"]);
    expect(query.query.filters?.[0].values).toEqual(["9007199254740993.123456"]);
  });

  it("adapts native data without converting financial strings", () => {
    const query = buildNativeQuery({
      modelId: "valuation",
      view: "report",
      measures: ["amount"],
      dimensions: ["region"],
    });
    const result = toQueryResult(
      {
        data: [{ "report.region": "CN", "report.amount": "9007199254740993.123456" }],
        annotation: {
          dimensions: { "report.region": { type: "string", title: "地区" } },
          measures: { "report.amount": { type: "number", title: "金额" } },
        },
        release_id: "release-1",
        snapshot_set_id: "a".repeat(64),
      },
      query,
    );
    expect(result.rows).toEqual([["CN", "9007199254740993.123456"]]);
    expect(result.columns.map((item) => item.name)).toEqual(["region", "amount"]);
  });
});

it("forwards authorized member translations while retaining original keys, labels and exact rows", () => {
  const query = buildNativeQuery({
    modelId: "valuation",
    view: "report",
    measures: ["amount"],
    dimensions: [],
  });
  const localizations = { en: { title: "Amount" }, "zh-CN": { title: "金额" } };
  const response = {
    data: [{ "report.amount": "9007199254740993.123456" }],
    annotation: { measures: { "report.amount": { type: "number", title: "金额", localizations } } },
    release_id: "release-1",
    snapshot_set_id: "a".repeat(64),
  };
  const result = toQueryResult(response, query);
  expect(result.columns[0]).toMatchObject({ name: "amount", label: "金额", localizations });
  expect(result.rows).toEqual([["9007199254740993.123456"]]);
  expect(response.annotation.measures["report.amount"].title).toBe("金额");
});
