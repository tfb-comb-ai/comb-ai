

import {
  convertItemTypeToDimensionType,
  formatItemValue,
  getFieldFormatOverrideProps,
  getItemMap,
  getMetricOverridesWithPopInheritance,
  type ItemsMap,
  type MetricQuery,
  type ResultColumn,
  type ResultColumns,
  type ResultRow,
  type TimeFrames,
} from "@lightdash/common";
import type { CubeExplore, MemberRef } from "./explore";
import { customFields } from "./overlay";


export const cubeKey = (ref: MemberRef) =>
  ref.granularity ? `${ref.member}.${ref.granularity}` : ref.member;

const NAIVE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/;

type Custom = Partial<
  Pick<
    MetricQuery,
    | "additionalMetrics"
    | "customDimensions"
    | "tableCalculations"
    | "metricOverrides"
    | "dimensionOverrides"
  >
>;












export function itemsFor(fieldIds: string[], target: CubeExplore, custom: Custom = {}): ItemsMap {
  const all = getItemMap(
    target.explore,
    custom.additionalMetrics,
    custom.tableCalculations,
    custom.customDimensions,
  );
  const metricOverrides = getMetricOverridesWithPopInheritance({
    metricOverrides: custom.metricOverrides,
    additionalMetrics: custom.additionalMetrics,
  });
  const withoutLegacyFormat = (item: unknown) => {
    const { format: _format, round: _round, ...rest } = item as Record<string, unknown>;
    return rest;
  };
  return Object.fromEntries(
    fieldIds
      .filter((id) => id in all)
      .map((id) => {
        const metric = metricOverrides[id];
        if (metric) return [id, { ...withoutLegacyFormat(all[id]), ...metric }];
        const dimension = custom.dimensionOverrides?.[id]?.formatOptions;
        if (dimension) {
          return [
            id,
            { ...withoutLegacyFormat(all[id]), ...getFieldFormatOverrideProps(dimension) },
          ];
        }
        return [id, all[id]];
      }),
  );
}

export function toResultRows(
  data: Record<string, unknown>[],
  fieldIds: string[],
  target: CubeExplore,
  custom: Custom = {},
): ResultRow[] {
  const items = itemsFor(fieldIds, target, custom);
  const fields = customFields(custom, target);
  const keys = fieldIds.map((id) => {
    const ref = fields.get(id) ?? target.fields.get(id);
    if (!ref) throw new Error(`字段不存在或已从模型中移除：${id}`);
    return [id, cubeKey(ref)] as const;
  });
  return data.map((row) => {
    const out: ResultRow = {};
    for (const [id, key] of keys) {
      if (!(key in row)) throw new Error(`查询结果缺少请求的成员：${key}`);
      let raw = row[key];

      if (typeof raw === "string" && NAIVE_TIME.test(raw)) raw = `${raw}Z`;
      out[id] = { value: { raw, formatted: formatItemValue(items[id], raw, true) } };
    }
    return out;
  });
}

export function toResultColumns(
  fieldIds: string[],
  target: CubeExplore,
  custom: Custom = {},
): ResultColumns {
  const items = itemsFor(fieldIds, target, custom);
  return Object.fromEntries(
    fieldIds.map((id) => {
      const item = items[id];
      const interval = "timeInterval" in item ? (item.timeInterval as TimeFrames) : undefined;
      const column: ResultColumn = {
        reference: id,
        type: convertItemTypeToDimensionType(item),
        ...(interval ? { timeInterval: interval } : {}),
      };
      return [id, column];
    }),
  );
}
