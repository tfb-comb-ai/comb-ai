import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { MetricQuery } from "@lightdash/common";
import { listFunctions } from "@lightdash/formula";
import { toCubeExplore } from "./explore";
import { MODEL } from "./model.test.fixture";
import { validateFormula } from "./postprocess";






const target = toCubeExplore(MODEL, MODEL.members[0]);
const query = {
  exploreName: "valuation__asset_view",
  dimensions: ["asset_view_valuation_date_month", "asset_view_asset_name"],
  metrics: ["asset_view_book_value"],
  filters: {},
  sorts: [{ fieldId: "asset_view_valuation_date_month", descending: false }],
  limit: 500,
  tableCalculations: [],
} as unknown as MetricQuery;
const n = "asset_view_book_value";
const s = "asset_view_asset_name";
const d = "asset_view_valuation_date_month";
const SAMPLES: Record<string, string> = {
  IF: `IF(${n} > 1, "a", "b")`,
  ABS: `ABS(${n})`,
  ROUND: `ROUND(${n}, 2)`,
  CEIL: `CEIL(${n})`,
  CEILING: `CEILING(${n})`,
  FLOOR: `FLOOR(${n})`,
  MIN: `MIN(${n})`,
  MAX: `MAX(${n}, 1)`,
  CONCAT: `CONCAT(${s}, "-", ${s})`,
  LEN: `LEN(${s})`,
  LENGTH: `LENGTH(${s})`,
  TRIM: `TRIM(${s})`,
  LOWER: `LOWER(${s})`,
  UPPER: `UPPER(${s})`,
  LEFT: `LEFT(${s}, 2)`,
  RIGHT: `RIGHT(${s}, 2)`,
  REPLACE: `REPLACE(${s}, "a", "b")`,
  SUBSTRING: `SUBSTRING(${s}, 1, 2)`,
  SPLIT_PART: `SPLIT_PART(${s}, "-", 1)`,
  STRPOS: `STRPOS(${s}, "a")`,
  STARTS_WITH: `STARTS_WITH(${s}, "a")`,
  TODAY: "TODAY()",
  NOW: "NOW()",
  YEAR: `YEAR(${d})`,
  MONTH: `MONTH(${d})`,
  DAY: `DAY(${d})`,
  LAST_DAY: `LAST_DAY(${d})`,
  DATE_TRUNC: `DATE_TRUNC("month", ${d})`,
  DATE_ADD: `DATE_ADD(${d}, 1, "month")`,
  DATE_SUB: `DATE_SUB(${d}, 1, "month")`,
  DATE_DIFF: `DATE_DIFF(${d}, ${d}, "month")`,
  COALESCE: `COALESCE(${n}, 0)`,
  ISNULL: `ISNULL(${n})`,
  SUM: `SUM(${n})`,
  AVERAGE: `AVERAGE(${n})`,
  AVG: `AVG(${n})`,
  COUNT: `COUNT(${n})`,
  SUMIF: `SUMIF(${n}, ${n} > 1)`,
  AVERAGEIF: `AVERAGEIF(${n}, ${n} > 1)`,
  COUNTIF: `COUNTIF(${n} > 1)`,
  RUNNING_TOTAL: `RUNNING_TOTAL(${n})`,
  ROW_NUMBER: "ROW_NUMBER()",
  LAG: `LAG(${n}, 2, 0)`,
  LEAD: `LEAD(${n}, 2)`,
  RANK: "RANK()",
  DENSE_RANK: "DENSE_RANK()",
  NTILE: "NTILE(4)",
  FIRST: `FIRST(${n})`,
  LAST: `LAST(${n})`,
  MOVING_SUM: `MOVING_SUM(${n}, 2)`,
  MOVING_AVG: `MOVING_AVG(${n}, 2)`,
};
const compiles = (name: string) =>
  validateFormula(`=${SAMPLES[name]}`, query, target).valid as boolean;

const doc = (locale: string) =>
  readFileSync(
    join(
      __dirname,
      "..",
      "..",
      "..",
      "public",
      "docs-content",
      locale,
      "explore",
      "formula-functions.md",
    ),
    "utf8",
  );

const marked = (text: string, phrase: RegExp) =>
  new Set(
    text
      .split("\n")
      .filter((line) => line.startsWith("| `") && phrase.test(line))
      .flatMap((line) => [...line.split("|")[1].matchAll(/`([A-Z_]+)\(/g)].map((m) => m[1])),
  );

describe("公式函数参考页与真实编译结果一致", () => {
  it("样例覆盖公式包里的每个函数（新增函数时先补样例，再补文档）", () => {
    expect(
      listFunctions()
        .map((f) => f.name)
        .filter((name) => !(name in SAMPLES)),
    ).toEqual([]);
  });

  it("参考页标「暂不支持」的函数编译确实不过，其余的都能编译", () => {
    const failing = listFunctions()
      .map((f) => f.name)
      .filter((name) => !compiles(name));
    expect(failing.sort()).toEqual(["MOVING_AVG"]);
    expect([...marked(doc("zh-CN"), /暂不支持/)]).toEqual(failing);
    expect([...marked(doc("en"), /not supported yet/)]).toEqual(failing);
  });
});
