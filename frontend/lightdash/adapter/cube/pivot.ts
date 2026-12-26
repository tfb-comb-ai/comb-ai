



import {
  SortByDirection,
  VizAggregationOptions,
  convertItemTypeToDimensionType,
  getPivotValueColumnName,
  getResultColumnMetadataFromItem,
  normalizeIndexColumns,
  type ItemsMap,
  type PivotConfiguration,
  type PivotValuesColumn,
  type ReadyQueryResultsPage,
  type ResultColumns,
  type ResultRow,
} from "@lightdash/common";
import { lightdashError } from "../api/errors";

type PivotDetails = NonNullable<ReadyQueryResultsPage["pivotDetails"]>;

const DECIMAL = /^-?\d+(\.\d+)?$/;


export function compareValues(a: unknown, b: unknown): number {
  const x = String(a);
  const y = String(b);
  if (!DECIMAL.test(x) || !DECIMAL.test(y)) return x < y ? -1 : x > y ? 1 : 0;
  const neg = (s: string) => s.startsWith("-");
  if (neg(x) !== neg(y)) return neg(x) ? -1 : 1;
  const sign = neg(x) ? -1 : 1;
  const [xi, xf = ""] = x
    .replace("-", "")
    .replace(/^0+(?=\d)/, "")
    .split(".");
  const [yi, yf = ""] = y
    .replace("-", "")
    .replace(/^0+(?=\d)/, "")
    .split(".");
  if (xi.length !== yi.length) return sign * (xi.length < yi.length ? -1 : 1);
  const width = Math.max(xf.length, yf.length);
  const xs = xi + xf.padEnd(width, "0");
  const ys = yi + yf.padEnd(width, "0");
  return sign * (xs < ys ? -1 : xs > ys ? 1 : 0);
}

const raw = (row: ResultRow, id: string) => row[id]?.value.raw ?? null;

export function pivotRows(
  rows: ResultRow[],
  columns: ResultColumns,
  config: PivotConfiguration,
  items: ItemsMap,
  limit: number,
  columnLimit: number,
): { rows: ResultRow[]; columns: ResultColumns; pivotDetails: PivotDetails } {
  const index = normalizeIndexColumns(config.indexColumn).map((c) => c.reference);
  const groupBy = (config.groupByColumns ?? []).map((c) => c.reference);
  const values = config.valuesColumns;
  for (const v of values)
    if (v.aggregation !== VizAggregationOptions.ANY)
      throw lightdashError("NotSupportedError", 400, `透视暂不支持该聚合：${v.aggregation}`);


  const groups = new Map<string, unknown[]>();
  for (const r of rows) {
    const key = groupBy.map((id) => raw(r, id));
    groups.set(JSON.stringify(key), key);
  }
  const directions = groupBy.map((id) => {
    const sort = config.sortBy?.find((s) => s.reference === id);
    const desc = sort?.direction === SortByDirection.DESC;
    return { desc, nullsFirst: sort?.nullsFirst ?? desc };
  });
  const ordered = [...groups.values()].sort((a, b) => {
    for (let i = 0; i < a.length; i++) {
      const { desc, nullsFirst } = directions[i];
      if (a[i] === null || b[i] === null) {
        if (a[i] === b[i]) continue;
        return (a[i] === null) === nullsFirst ? -1 : 1;
      }
      const c = compareValues(a[i], b[i]);
      if (c) return desc ? -c : c;
    }
    return 0;
  });
  const perValue = config.metricsAsRows
    ? columnLimit
    : Math.floor(columnLimit / Math.max(1, values.length));
  const kept = ordered.slice(0, Math.max(0, perValue));

  const valuesColumns: PivotValuesColumn[] = [];
  const nameOf = new Map<string, string>();
  for (const key of kept)
    for (const v of values) {
      const pivotColumnName = getPivotValueColumnName(v.reference, v.aggregation, key);

      if (valuesColumns.some((c) => c.pivotColumnName === pivotColumnName))
        throw lightdashError(
          "NotSupportedError",
          400,
          `透视列名冲突：${pivotColumnName}（分组值里含下划线，拼出了同一个列名）`,
        );
      nameOf.set(`${JSON.stringify(key)}|${v.reference}`, pivotColumnName);
      valuesColumns.push({
        referenceField: v.reference,
        pivotColumnName,
        aggregation: v.aggregation,
        pivotValues: groupBy.map((id, i) => ({
          referenceField: id,
          value: key[i],
          formatted: rows.find((r) => raw(r, id) === key[i])?.[id]?.value.formatted,
        })),
        columnIndex: valuesColumns.length,
      });
    }


  const out = new Map<string, ResultRow>();
  for (const r of rows) {
    const rowKey = JSON.stringify(index.map((id) => raw(r, id)));
    let target = out.get(rowKey);
    if (!target) {
      if (out.size >= limit) continue;
      target = Object.fromEntries(index.map((id) => [id, r[id]]));
      out.set(rowKey, target);
    }
    const groupKey = JSON.stringify(groupBy.map((id) => raw(r, id)));
    for (const v of values) {
      const name = nameOf.get(`${groupKey}|${v.reference}`);

      if (name && (target[name] === undefined || target[name].value.raw === null) && r[v.reference])
        target[name] = r[v.reference];
    }
  }

  const pivotColumns: ResultColumns = {};
  for (const c of valuesColumns) {
    const item = items[c.referenceField];
    const metadata = getResultColumnMetadataFromItem(item, c.referenceField);
    const suffix = c.pivotValues.map((p) => p.formatted ?? String(p.value)).join(" - ");
    if (metadata.label && suffix) metadata.label = `${metadata.label} - ${suffix}`;
    pivotColumns[c.pivotColumnName] = {
      reference: c.pivotColumnName,
      type: item ? convertItemTypeToDimensionType(item) : ("number" as never),
      ...metadata,
    };
  }

  return {
    rows: [...out.values()],
    columns: {
      ...Object.fromEntries(index.filter((id) => columns[id]).map((id) => [id, columns[id]])),
      ...pivotColumns,
    },
    pivotDetails: {
      totalColumnCount: config.metricsAsRows ? groups.size : groups.size * values.length,
      indexColumn: config.indexColumn,
      valuesColumns,
      groupByColumns: config.groupByColumns,
      sortBy: config.sortBy,
      originalColumns: columns,
    },
  };
}
