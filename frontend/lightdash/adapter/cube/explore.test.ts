import { describe, expect, it } from "vitest";
import {
  CustomFormatType,
  DimensionType,
  FieldType,
  MetricType,
  TimeFrames,
} from "@lightdash/common";
import { exploreName, resolveExplore, toCubeExplore, toSummaryExplores } from "./explore";
import { MODEL } from "./model.test.fixture";
import fieldCases from "./explore-fields.cases.json";
import type { PublishedSemanticModel } from "@/lib/contracts.gen";

describe("explore", () => {
  const { explore, fields } = toCubeExplore(MODEL, MODEL.members[0]);
  const table = explore.tables.asset_view;

  it("一个 View 一个 Explore，名字带模型", () => {
    expect(exploreName("valuation", "asset_view")).toBe("valuation__asset_view");
    expect(explore.name).toBe("valuation__asset_view");
    expect(explore.label).toBe("资产估值");
    expect(explore.baseTable).toBe("asset_view");
    expect(explore.groupLabel).toBe("估值模型");
  });

  it("维度类型与时间粒度展开", () => {
    expect(table.dimensions.asset_name.type).toBe(DimensionType.STRING);
    expect(table.dimensions.is_active.type).toBe(DimensionType.BOOLEAN);
    expect(table.dimensions.valuation_date).toMatchObject({
      type: DimensionType.TIMESTAMP,
      isIntervalBase: true,
    });
    expect(table.dimensions.valuation_date_month).toMatchObject({
      fieldType: FieldType.DIMENSION,
      type: DimensionType.DATE,
      timeInterval: TimeFrames.MONTH,
      timeIntervalBaseDimensionName: "valuation_date",
      groups: ["估值日"],
    });
    expect(table.dimensions.valuation_date_raw.type).toBe(DimensionType.TIMESTAMP);
    expect(
      Object.keys(table.dimensions).filter((k) => k.startsWith("valuation_date_")),
    ).toHaveLength(6);
  });

  it("度量类型与格式", () => {
    expect(table.metrics.book_value).toMatchObject({
      type: MetricType.SUM,
      description: "期末",
      formatOptions: { type: CustomFormatType.CURRENCY, currency: "CNY" },
    });
    expect(table.metrics.asset_count.type).toBe(MetricType.COUNT);
    expect(table.metrics.avg_rate).toMatchObject({
      type: MetricType.AVERAGE,
      formatOptions: { type: CustomFormatType.PERCENT },
    });
  });

  it("模型里定的小数位、单位进字段默认格式；没定的保持原样", () => {
    const view = MODEL.members[0];
    const decorated = {
      ...view,
      measures: view.measures.map((m) =>
        m.name === "avg_rate"
          ? { ...m, decimals: 2 }
          : m.name === "book_value"
            ? { ...m, decimals: 2, unit: "autoZh" }
            : { ...m, decimals: 0, unit: "wan" },
      ),
    };
    const t = toCubeExplore(MODEL, decorated).explore.tables.asset_view;
    expect(t.metrics.avg_rate.formatOptions).toEqual({ type: CustomFormatType.PERCENT, round: 2 });
    expect(t.metrics.book_value.formatOptions).toEqual({
      type: CustomFormatType.CURRENCY,
      currency: "CNY",
      round: 2,
      compact: "autoZh",
    });

    expect(t.metrics.asset_count.formatOptions).toEqual({
      type: CustomFormatType.NUMBER,
      round: 0,
      compact: "wan",
    });
    expect(table.metrics.asset_count.formatOptions).toBeUndefined();
  });

  it("模型给维度定了可选值：转成上游的固定筛选值，不查库", () => {
    const view = MODEL.members[0];
    const [first, ...rest] = view.dimensions;
    const decorated = {
      ...view,
      dimensions: [
        {
          ...first,
          filter_values: [
            { value: "60", label: "60 日" },
            { value: "120", label: null },
          ],
        },
        ...rest,
      ],
    };
    const t = toCubeExplore(MODEL, decorated).explore.tables[view.name];
    expect(t.dimensions[first.name].filterAutocomplete).toEqual({
      values: [
        { value: "60", label: "60 日" },
        { value: "120", label: "120" },
      ],
      fetchFromWarehouse: false,
    });
    expect(t.dimensions[rest[0].name].filterAutocomplete).toBeUndefined();
  });

  it("模型里写的同义词挂在字段上，字段树搜索按它找（Tree/utils.ts 的 SHUZI-PATCH）", async () => {
    const view = MODEL.members[0];
    const [dim, ...dims] = view.dimensions;
    const [measure, ...measures] = view.measures;
    const decorated = {
      ...view,
      dimensions: [{ ...dim, synonyms: ["名称"] }, ...dims],
      measures: [{ ...measure, synonyms: ["营收", "Revenue"] }, ...measures],
    };
    const t = toCubeExplore(MODEL, decorated).explore.tables[view.name];
    expect(t.dimensions[dim.name]).toMatchObject({ shuziSynonyms: ["名称"] });
    expect(t.metrics[measure.name]).toMatchObject({ shuziSynonyms: ["营收", "Revenue"] });
    expect(t.metrics[measures[0].name]).not.toHaveProperty("shuziSynonyms");
    const { getSearchResults } =
      await import("@/lightdash/frontend/components/Explorer/ExploreTree/TableTree/Tree/utils");
    const items = Object.fromEntries(
      Object.values(t.metrics).map((m) => [`${view.name}_${m.name}`, m]),
    );
    expect(getSearchResults(items, "revenue")).toEqual([`${view.name}_${measure.name}`]);
  });

  it("字段索引：字段 ID → Cube 成员与粒度", () => {
    expect(fields.get("asset_view_asset_name")).toEqual({
      member: "asset_view.asset_name",
      kind: "dimension",
    });
    expect(fields.get("asset_view_valuation_date_month")).toEqual({
      member: "asset_view.valuation_date",
      kind: "dimension",
      granularity: "month",
    });
    expect(fields.get("asset_view_valuation_date_raw")).toEqual({
      member: "asset_view.valuation_date",
      kind: "dimension",
    });
    expect(fields.get("asset_view_book_value")).toEqual({
      member: "asset_view.book_value",
      kind: "measure",
    });
  });

  it("列表与反查", () => {
    expect(toSummaryExplores([MODEL])).toEqual([
      expect.objectContaining({
        name: "valuation__asset_view",
        label: "资产估值",
        groupLabel: "估值模型",
      }),
    ]);
    expect(resolveExplore("valuation__asset_view", [MODEL]).view).toBe("asset_view");
    expect(() => resolveExplore("valuation__gone", [MODEL])).toThrow("不存在");
  });

  it("切换授权元数据译文仅改变显示名，字段引用、币种和模型时区稳定", () => {
    const model = structuredClone(MODEL);
    Object.assign(model, {
      localizations: { en: { name: "Valuation model" } },
      timezone: "Asia/Shanghai",
    });
    Object.assign(model.members[0], {
      localizations: { en: { title: "Asset valuation", description: "By asset" } },
    });
    Object.assign(model.members[0].dimensions[1], {
      localizations: { en: { label: "Valuation date" } },
    });
    Object.assign(model.members[0].measures[0], {
      localizations: { en: { label: "Book value", description: "At period end" } },
    });
    const zh = toCubeExplore(model, model.members[0], "zh-CN");
    const en = toCubeExplore(model, model.members[0], "en");
    expect(en.explore.label).toBe("Asset valuation");
    expect(en.explore.groupLabel).toBe("Valuation model");
    expect(en.explore.tables.asset_view.dimensions.valuation_date_month.label).toBe(
      "Valuation date Month",
    );
    expect(en.explore.tables.asset_view.metrics.book_value).toMatchObject({
      label: "Book value",
      description: "At period end",
      formatOptions: { currency: "CNY" },
    });
    expect(en.explore.tables.asset_view.dimensions.asset_name.label).toBe("资产名称");
    expect(en.fields).toEqual(zh.fields);
    expect(en.explore.name).toBe(zh.explore.name);
    expect(en.timezone).toBe("Asia/Shanghai");
    expect(toSummaryExplores([model], "en")[0].label).toBe("Asset valuation");
  });
});

describe("字段编号和后端 report_fields.py 共用用例", () => {
  for (const c of fieldCases.cases)
    it(c.name, () => {
      const model = c.model as unknown as PublishedSemanticModel;
      const found = Object.fromEntries(
        model.members.map((view) => {
          const { explore, fields } = toCubeExplore(model, view);
          const ids = [...fields.entries()];
          return [
            explore.name,
            {
              dimensions: ids
                .filter(([, ref]) => ref.kind === "dimension")
                .map(([id]) => id)
                .sort(),
              metrics: ids
                .filter(([, ref]) => ref.kind === "measure")
                .map(([id]) => id)
                .sort(),
            },
          ];
        }),
      );
      expect(found).toEqual(c.expected);
    });
});
