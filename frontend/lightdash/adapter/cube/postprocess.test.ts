import { describe, expect, it } from "vitest";
import {
  BinType,
  CustomDimensionType,
  FilterOperator,
  TableCalculationTemplateType,
  type CustomDimension,
  type MetricQuery,
  type TableCalculation,
} from "@lightdash/common";
import { toCubeExplore } from "./explore";
import { MODEL } from "./model.test.fixture";
import { calculationPath } from "./overlay";
import { toPost, validateFormula } from "./postprocess";
import { toNativeQuery, totalsQuery } from "./query";
import { generateTableCalculationTemplate } from "../../frontend/components/Explorer/ResultsCard/tableCalculationTemplateGenerator";

const target = toCubeExplore(MODEL, MODEL.members[0]);
const q = (over: Partial<MetricQuery> = {}): MetricQuery => ({
  exploreName: "valuation__asset_view",
  dimensions: ["asset_view_valuation_date_month"],
  metrics: ["asset_view_book_value", "asset_view_avg_rate"],
  filters: {},
  sorts: [{ fieldId: "asset_view_valuation_date_month", descending: false }],
  limit: 500,
  tableCalculations: [],
  ...over,
});
const tpl = (name: string, template: Record<string, unknown>) =>
  ({ name, displayName: name, template }) as TableCalculation;
const sql = (name: string, text: string) => ({ name, displayName: name, sql: text });
const formula = (name: string, text: string) => ({ name, displayName: name, formula: text });
const errorOf = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    const err = (e as { error?: { name: string; message: string } }).error;
    return err ? `${err.name}: ${err.message}` : `plain Error: ${(e as Error).message}`;
  }
  return "no error";
};
const share = (fieldId: string) =>
  tpl("share", { type: TableCalculationTemplateType.PERCENT_OF_COLUMN_TOTAL, fieldId });


const ROW = '"__shuzi_row"';

describe("calculationPath", () => {
  it("Cube 能与上游逐位一致的走叠加，其余走后处理", () => {
    const query = q({
      tableCalculations: [
        share("asset_view_book_value"),
        tpl("rk", {
          type: TableCalculationTemplateType.RANK_IN_COLUMN,
          fieldId: "asset_view_book_value",
        }),
      ],
    });
    expect(calculationPath(query.tableCalculations[0], query, target)).toBe("cube");
    expect(calculationPath(query.tableCalculations[1], query, target)).toBe("cube");
    for (const c of [
      share("asset_view_avg_rate"),
      tpl("rk2", { type: TableCalculationTemplateType.RANK_IN_COLUMN, fieldId: "share" }),
      tpl("cum", {
        type: TableCalculationTemplateType.RUNNING_TOTAL,
        fieldId: "asset_view_book_value",
      }),
      sql("s", "${asset_view.book_value} + 1") as TableCalculation,
      formula("f", "=asset_view_book_value / 10000") as TableCalculation,
    ])
      expect(
        calculationPath(c, q({ tableCalculations: [share("asset_view_book_value"), c] }), target),
      ).toBe("post");
  });
});

describe("toPost", () => {
  it("没有后处理的表计算、筛选与排序时为 null", () => {
    expect(toPost(q({ tableCalculations: [share("asset_view_book_value")] }), target)).toBeNull();
  });

  it("SQL 表计算：${字段 ID}、${表.字段}、${表计算名} 都换成结果键；引用不在查询里的字段报错", () => {
    const query = q({
      tableCalculations: [
        share("asset_view_book_value"),
        sql(
          "s",
          "${asset_view.book_value} + ${asset_view_book_value} * ${share}",
        ) as TableCalculation,
      ],
    });
    expect(toPost(query, target)?.calculations).toEqual([
      {
        name: "x_c1",
        sql: '"asset_view.book_value" + "asset_view.book_value" * "asset_view.x_c0"',
        whole_column: true,
      },
    ]);
    const bad = q({
      tableCalculations: [sql("s", "${asset_view.asset_count} + 1") as TableCalculation],
    });
    expect(errorOf(() => toPost(bad, target))).toMatch(/^FieldNotFoundError/);
  });

  it("公式：除法走 shuzi_div、聚合 OVER ()、窗口缺省按查询排序；逐行公式不算整列", () => {
    const query = q({
      tableCalculations: [
        formula("wan", "=asset_view_book_value / 10000") as TableCalculation,
        formula("prev", "=LAG(asset_view_book_value)") as TableCalculation,
        formula("pct", "=asset_view_book_value / SUM(asset_view_book_value)") as TableCalculation,
      ],
    });
    expect(toPost(query, target)?.calculations).toEqual([
      { name: "x_c0", sql: 'shuzi_div("asset_view.book_value", 10000)', whole_column: false },
      {
        name: "x_c1",
        sql: `LAG("asset_view.book_value") OVER (ORDER BY "asset_view.valuation_date.month" ASC, ${ROW} ASC)`,
        whole_column: true,
      },
      {
        name: "x_c2",
        sql: 'shuzi_div("asset_view.book_value", SUM("asset_view.book_value") OVER ())',
        whole_column: true,
      },
    ]);
  });

  it("模板移植上游 SQL（除法换 shuzi_div）", () => {


    const asc = [{ fieldId: "asset_view_valuation_date_month", order: "asc" }];
    const desc = [{ fieldId: "asset_view_valuation_date_month", order: "desc" }];
    const query = q({
      tableCalculations: [
        tpl("chg", {
          type: TableCalculationTemplateType.PERCENT_CHANGE_FROM_PREVIOUS,
          fieldId: "asset_view_book_value",
          orderBy: desc,
          partitionBy: [],
        }),
        tpl("prev", {
          type: TableCalculationTemplateType.PERCENT_OF_PREVIOUS_VALUE,
          fieldId: "asset_view_book_value",
          orderBy: desc,
          partitionBy: [],
        }),
        tpl("cum", {
          type: TableCalculationTemplateType.RUNNING_TOTAL,
          fieldId: "asset_view_book_value",
        }),
        share("asset_view_avg_rate"),
        tpl("rn", {
          type: TableCalculationTemplateType.WINDOW_FUNCTION,
          windowFunction: "row_number",
          fieldId: null,
          orderBy: [{ fieldId: "asset_view_book_value", order: "desc" }],
          partitionBy: [],
          frame: {
            frameType: "rows",
            end: { type: "current_row" },
            start: { type: "unbounded_preceding" },
          },
        }),
      ],
    });
    const v = '"asset_view.book_value"';
    const month = '"asset_view.valuation_date.month" ASC';
    expect(toPost(query, target)?.calculations?.map((c) => c.sql)).toEqual([
      `shuzi_div(${v}, LAG(${v}) OVER (ORDER BY ${month}, ${ROW})) - 1`,
      `shuzi_div(${v}, LAG(${v}) OVER (ORDER BY ${month}, ${ROW}))`,

      `SUM(${v}) OVER (ORDER BY ${month}, ${ROW} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`,
      `shuzi_div("asset_view.avg_rate", SUM("asset_view.avg_rate") OVER ())`,
      `ROW_NUMBER() OVER (ORDER BY ${v} DESC, ${ROW} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`,
    ]);
  });

  it("「前一行」是结果表里当前行上面的那一行，不是下面那一行（快速计算生成器 × 编译）", () => {


    const field = { name: "book_value", label: "账面价值", table: "asset_view" };
    const quick = (type: TableCalculationTemplateType, sorts: MetricQuery["sorts"]) =>
      generateTableCalculationTemplate(
        { type, field: field as never, name: "n", displayName: "n" },
        sorts,
      );
    const prev = (type: TableCalculationTemplateType, descending: boolean) =>
      toPost(
        q({
          sorts: [{ fieldId: "asset_view_valuation_date_month", descending }],
          tableCalculations: [
            tpl("c", quick(type, [{ fieldId: "asset_view_valuation_date_month", descending }])),
          ],
        }),
        target,
      )?.calculations?.[0].sql;
    for (const type of [
      TableCalculationTemplateType.PERCENT_CHANGE_FROM_PREVIOUS,
      TableCalculationTemplateType.PERCENT_OF_PREVIOUS_VALUE,
    ]) {

      expect(prev(type, false)).toMatch(/LAG\(.*\) OVER \(ORDER BY "[^"]*month" ASC, /);
      expect(prev(type, true)).toMatch(/LAG\(.*\) OVER \(ORDER BY "[^"]*month" DESC, /);
    }
  });

  it("没有排序时「前一行」按结果行原来的顺序；排序键相同的行也有确定的先后", () => {
    const v = '"asset_view.book_value"';
    const sqls = toPost(
      q({
        sorts: [],
        tableCalculations: [
          tpl("prev", {
            type: TableCalculationTemplateType.PERCENT_OF_PREVIOUS_VALUE,
            fieldId: "asset_view_book_value",
            orderBy: [],
            partitionBy: [],
          }),
          tpl("cum", {
            type: TableCalculationTemplateType.RUNNING_TOTAL,
            fieldId: "asset_view_book_value",
            orderBy: [{ fieldId: "asset_view_valuation_date_month", order: "asc" }],
          }),
        ],
      }),
      target,
    )?.calculations?.map((c) => c.sql);
    expect(sqls?.[0]).toBe(`shuzi_div(${v}, LAG(${v}) OVER (ORDER BY ${ROW}))`);

    expect(sqls?.[1]).toContain(`ORDER BY "asset_view.valuation_date.month" ASC, ${ROW} ROWS`);
  });

  it("按依赖排序；循环引用报 NotSupported", () => {
    const query = q({
      tableCalculations: [
        sql("b", "${a} + 1") as TableCalculation,
        sql("a", "${asset_view_book_value} * 2") as TableCalculation,
      ],
    });
    expect(toPost(query, target)?.calculations?.map((c) => c.name)).toEqual(["x_c1", "x_c0"]);
    const loop = q({
      tableCalculations: [
        sql("a", "${b}") as TableCalculation,
        sql("b", "${a}") as TableCalculation,
      ],
    });
    expect(errorOf(() => toPost(loop, target))).toMatch(/^NotSupportedError.*循环/);
  });

  it("表计算筛选成 WHERE（字面量转义、数值必须是十进制）；按后处理列排序时排序整体交给后处理", () => {
    const query = q({
      tableCalculations: [sql("s", "${asset_view_book_value} * 2") as TableCalculation],
      sorts: [
        { fieldId: "s", descending: true },
        { fieldId: "asset_view_valuation_date_month", descending: false },
      ],
      filters: {
        tableCalculations: {
          id: "g",
          and: [
            {
              id: "1",
              target: { fieldId: "s" },
              operator: FilterOperator.GREATER_THAN,
              values: ["123456789012345678.1"],
            },
            {
              id: "2",
              target: { fieldId: "s" },
              operator: FilterOperator.NOT_EQUALS,
              values: ["O'Neil"],
            },
            { id: "3", target: { fieldId: "s" }, operator: FilterOperator.NOT_NULL, values: [] },
          ],
        },
      },
    });
    const post = toPost(query, target);
    expect(post?.where).toBe(
      `("x_c0" > 123456789012345678.1 AND "x_c0" NOT IN ('O''Neil') AND "x_c0" IS NOT NULL)`,
    );
    expect(post?.order).toEqual([
      ["x_c0", "desc"],
      ["asset_view.valuation_date.month", "asc"],
    ]);

    const request = toNativeQuery(query, target);
    expect(request.query.order).toEqual([["asset_view.valuation_date", "asc"]]);
    expect(request.query.measures).toEqual(["asset_view.book_value", "asset_view.avg_rate"]);
    expect(request.post?.calculations?.[0].name).toBe("x_c0");
  });

  it("分箱排序与窗口排序用 __order 列", () => {
    const bin = {
      id: "band",
      name: "段",
      table: "asset_view",
      type: CustomDimensionType.BIN,
      dimensionId: "asset_view_asset_name",
      binType: BinType.CUSTOM_GROUP,
      customGroups: [{ name: "甲", values: [{ matchType: "exact", value: "A" }] }],
    } as CustomDimension;
    const query = q({
      dimensions: ["band"],
      customDimensions: [bin],
      sorts: [{ fieldId: "band", descending: false }],
      tableCalculations: [formula("prev", "=LAG(asset_view_book_value)") as TableCalculation],
    });
    expect(toPost(query, target)?.calculations?.[0].sql).toBe(
      `LAG("asset_view.book_value") OVER (ORDER BY "asset_view.x_b0__order" ASC, ${ROW} ASC)`,
    );
  });
});

describe("validateFormula（公式编辑器逐字校验）", () => {
  it("合法 → 编出的 DuckDB SQL；列不在查询里、语法错 → valid: false 带原因", () => {
    expect(validateFormula("=asset_view_book_value / 10000", q(), target)).toEqual({
      valid: true,
      compiledSql: 'shuzi_div("asset_view.book_value", 10000)',
    });
    const missing = validateFormula("=asset_view_asset_count + 1", q(), target);
    expect(missing.valid).toBe(false);
    expect(!missing.valid && missing.error).toMatch(/asset_view_asset_count/);
    expect(validateFormula("=asset_view_book_value +", q(), target).valid).toBe(false);
  });

  it("语法错说人话：没写完 / 哪个字符不对，不把解析器那一长串英文期望列表甩给用户；没有名字就不留空括号", () => {
    const incomplete = validateFormula("=asset_view_book_value +", q(), target);
    expect(!incomplete.valid && incomplete.error).toBe(
      "公式有误：没有写完，末尾缺少内容（例如右括号或操作数）",
    );
    const stray = validateFormula("=@", q(), target);
    expect(!stray.valid && stray.error).toBe("公式有误：“@”不符合公式语法");
    expect(JSON.stringify([incomplete, stray])).not.toMatch(/Expected|（）/);
  });

  it("语法规则自己抛的报错（不是「缺什么」）保留原话，不能当成「没有写完」", () => {


    const result = validateFormula(
      '=DATE_TRUNC(asset_view_valuation_date_month, "month")',
      q(),
      target,
    );
    expect(result.valid).toBe(false);
    const message = !result.valid ? result.error : "";
    expect(message).toContain("DATE_TRUNC");
    expect(message).not.toContain("没有写完");
  });

  it("已保存的公式在运行时报错：带上表计算的名字", () => {
    const run = () =>
      toPost(
        q({
          tableCalculations: [formula("毛利率", "=asset_view_book_value +") as TableCalculation],
        }),
        target,
      );
    expect(run).toThrow();
    try {
      run();
    } catch (e) {
      expect((e as { error: { message: string } }).error.message).toBe(
        "公式有误（毛利率）：没有写完，末尾缺少内容（例如右括号或操作数）",
      );
    }
  });
});

describe("1b-2 终审修复", () => {
  const v = '"asset_view.book_value"';

  it("C2：平均不经 DuckDB 的 AVG（DECIMAL 的 AVG 是 DOUBLE）——拆成 SUM / COUNT 走精确除法", () => {
    const compiled = (text: string) =>
      toPost(q({ tableCalculations: [formula("f", text) as TableCalculation] }), target)
        ?.calculations?.[0].sql;
    expect(compiled("=AVERAGE(asset_view_book_value)")).toBe(
      `shuzi_div(SUM(${v}) OVER (), COUNT(${v}) OVER ())`,
    );
    const conditional = compiled("=AVERAGEIF(asset_view_book_value, asset_view_book_value > 0)");
    expect(conditional).toMatch(
      /^shuzi_div\(SUM\(CASE WHEN .* OVER \(\), COUNT\(CASE WHEN .* OVER \(\)\)$/,
    );
    expect(conditional).not.toMatch(/AVG\(/);

    expect(
      errorOf(() =>
        toPost(
          q({
            tableCalculations: [
              formula("m", "=MOVING_AVG(asset_view_book_value, 2)") as TableCalculation,
            ],
          }),
          target,
        ),
      ),
    ).toMatch(/^NotSupportedError.*平均/);

    const avg = tpl("a", {
      type: TableCalculationTemplateType.WINDOW_FUNCTION,
      windowFunction: "avg",
      fieldId: "asset_view_book_value",
      orderBy: [{ fieldId: "asset_view_valuation_date_month", order: "asc" }],
      partitionBy: [],
    });
    expect(toPost(q({ tableCalculations: [avg] }), target)?.calculations?.[0].sql).toBe(
      `shuzi_div(SUM(${v}) OVER (ORDER BY "asset_view.valuation_date.month" ASC, "__shuzi_row"), ` +
        `COUNT(${v}) OVER (ORDER BY "asset_view.valuation_date.month" ASC, "__shuzi_row"))`,
    );
  });

  it("I2：模板的 orderBy 为 null（保存的文档里就是这样）不抛错：不加 ORDER BY", () => {
    const sqls = toPost(
      q({
        tableCalculations: [
          tpl("cum", {
            type: TableCalculationTemplateType.RUNNING_TOTAL,
            fieldId: "asset_view_book_value",
            orderBy: null,
          }),
          tpl("prev", {
            type: TableCalculationTemplateType.PERCENT_OF_PREVIOUS_VALUE,
            fieldId: "asset_view_book_value",
            orderBy: null,
            partitionBy: null,
          }),
          tpl("rn", {
            type: TableCalculationTemplateType.WINDOW_FUNCTION,
            windowFunction: "row_number",
            fieldId: null,
            orderBy: null,
            partitionBy: null,
          }),
        ],
      }),
      target,
    )?.calculations?.map((c) => c.sql);
    expect(sqls).toEqual([
      `SUM(${v}) OVER (ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`,
      `shuzi_div(${v}, LAG(${v}) OVER (ORDER BY ${ROW}))`,
      "ROW_NUMBER() OVER ()",
    ]);
  });

  it("I3：有表计算筛选时合计不可算（筛选作用在表计算之后，合计会把被筛掉的行算进去）", () => {
    const query = q({
      tableCalculations: [sql("s", "${asset_view_book_value} * 2") as TableCalculation],
      filters: {
        tableCalculations: {
          id: "g",
          and: [
            {
              id: "1",
              target: { fieldId: "s" },
              operator: FilterOperator.GREATER_THAN,
              values: ["100"],
            },
          ],
        },
      },
    });
    expect(errorOf(() => totalsQuery(query, target))).toMatch(/^NotSupportedError/);
  });

  it("I5：模板按分箱排序而查询没按它排序时，分箱的 __order 列也要取回", () => {
    const bin = {
      id: "band",
      name: "段",
      table: "asset_view",
      type: CustomDimensionType.BIN,
      dimensionId: "asset_view_asset_name",
      binType: BinType.CUSTOM_GROUP,
      customGroups: [{ name: "甲", values: [{ matchType: "exact", value: "A" }] }],
    } as CustomDimension;
    const request = toNativeQuery(
      q({
        dimensions: ["band"],
        customDimensions: [bin],
        sorts: [],
        tableCalculations: [
          tpl("cum", {
            type: TableCalculationTemplateType.RUNNING_TOTAL,
            fieldId: "asset_view_book_value",
            orderBy: [{ fieldId: "band", order: "asc" }],
          }),
        ],
      }),
      target,
    );
    expect(request.query.dimensions).toContain("asset_view.x_b0__order");
  });
});
