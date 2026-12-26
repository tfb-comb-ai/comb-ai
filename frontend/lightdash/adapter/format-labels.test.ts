import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  Compact,
  CompactConfigMap,
  CustomFormatType,
  FilterOperator,
  FilterType,
  getConditionalRuleLabel,
  getFilterOperatorOptions,
  type CustomFormat,
} from "@lightdash/common";
import { LOCALES } from "@/i18n/config";
import { setRuntimeLocale } from "@/i18n/runtime";
import { biTranslateSource, resolveBiUiString } from "./i18n";
import {
  describeCustomFormat,
  getFormatTypeLabel,
} from "../frontend/components/Explorer/FormatForm/getFormatSummary";



beforeAll(async () => {
  for (const locale of LOCALES) await setRuntimeLocale(locale);
  await setRuntimeLocale("zh-CN");
}, 60_000);
afterEach(() => setRuntimeLocale("zh-CN"));
describe("BI 格式和筛选显示", () => {
  it("上游原始产品标签仍能翻译成梳子，任意用户文本不做品牌替换", async () => {
    for (const locale of LOCALES) {
      await setRuntimeLocale(locale);
      const label = biTranslateSource("About Lightdash");
      expect(label).not.toMatch(/Lightdash|Cube Core/i);
      expect(label).toContain(locale === "zh-CN" ? "梳子" : "Comb AI");
      expect(biTranslateSource("A user's Lightdash dataset")).toBe("A user's Lightdash dataset");
    }
  });
  it("八种语言即时切换类型、缩写及摘要，原始格式配置和用户前后缀不变", async () => {
    const format: CustomFormat = {
      type: CustomFormatType.NUMBER,
      compact: Compact.THOUSANDS,
      round: 2,
      prefix: "资产 <A>",
      suffix: "km/h",
    };
    const before = JSON.stringify(format);
    const english = JSON.parse(
      readFileSync(new URL("../../i18n/locales/en/lightdash.json", import.meta.url), "utf8"),
    );
    for (const locale of LOCALES) {
      await setRuntimeLocale(locale);
      const resource = JSON.parse(
        readFileSync(
          new URL(`../../i18n/locales/${locale}/lightdash.json`, import.meta.url),
          "utf8",
        ),
      );
      expect(getFormatTypeLabel(CustomFormatType.NUMBER)).toBe(resource.ui_number_913c1a62);
      expect(getFormatTypeLabel(CustomFormatType.BYTES_SI)).toBe(resource.format_bytes_si);
      for (const config of Object.values(CompactConfigMap)) {
        const key = Object.keys(english).find((k) => english[k] === config.label);
        expect(key, config.label).toBeTruthy();
        expect(biTranslateSource(config.label)).toBe(resource[key!]);
      }
      expect(biTranslateSource(CompactConfigMap[Compact.THOUSANDS].label)).toBe(
        resource.format_thousands,
      );
      const summary = describeCustomFormat(format);
      expect(summary).toContain(resource.format_decimals.replace("{{v0}}", "2"));
      expect(summary).toContain("资产 <A>");
      expect(summary).toContain("km/h");
      expect(JSON.stringify(format)).toBe(before);
      expect(CompactConfigMap[Compact.THOUSANDS].orderOfMagnitude).toBe(3);
      expect(CompactConfigMap[Compact.BILLIONS].orderOfMagnitude).toBe(9);
    }
  });
  it("筛选操作符、空值及日期单位翻译，业务值和操作符 ID 不翻译", async () => {
    const rule = {
      id: "r",
      target: { fieldId: "asset_name" },
      operator: FilterOperator.EQUALS,
      values: ["债券 A"],
    };
    const before = JSON.stringify(rule);
    for (const locale of LOCALES) {
      await setRuntimeLocale(locale);
      const labels = getConditionalRuleLabel(
        rule,
        FilterType.STRING,
        "资产名称",
        resolveBiUiString,
      );
      expect(labels.field).toBe("资产名称");
      expect(labels.value).toContain("债券 A");
      expect(labels.operator).toBe(resolveBiUiString("filters.operators.equals"));
      expect(
        getFilterOperatorOptions(FilterType.STRING, undefined, resolveBiUiString).find(
          (x) => x.value === FilterOperator.EQUALS,
        )?.label,
      ).toBe(labels.operator);
      expect(resolveBiUiString("filters.nullValue")).toBeTruthy();
      expect(resolveBiUiString("filters.unitsOfTime.days.plural")).toBeTruthy();
      expect(JSON.stringify(rule)).toBe(before);
    }
  });
});
