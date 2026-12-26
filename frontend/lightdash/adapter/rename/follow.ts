










import { RenameType } from "@lightdash/common";
import {
  getNameChanges,
  renameDashboard,
  renameSavedChart,
} from "../../backend/services/RenameService/rename";






export type ReportRename = {
  explore: string;
  type: "field" | "view";
  from: string;
  to: string;
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  !!value && typeof value === "object" && !Array.isArray(value);

const viewOf = (explore: string) => explore.slice(explore.indexOf("__") + 2);
const modelOf = (explore: string) => explore.slice(0, explore.indexOf("__"));

function nameChanges(rename: ReportRename) {
  return rename.type === "field"
    ? getNameChanges({
        from: rename.from,
        to: rename.to,
        table: viewOf(rename.explore),
        type: RenameType.FIELD,
      })
    : getNameChanges({ from: rename.from, to: rename.to, table: "", type: RenameType.MODEL });
}

const exploreOf = (config: Json) => {
  const query = isObject(config.metricQuery) ? config.metricQuery : {};
  return String(query.exploreName ?? config.tableName ?? "");
};


function renameChartConfig(config: Json, rename: ReportRename): Json {
  if (exploreOf(config) !== rename.explore) return config;
  const dao = {
    name: "",
    tableName: config.tableName,
    metricQuery: config.metricQuery,
    chartConfig: config.chartConfig,
    tableConfig: config.tableConfig ?? { columnOrder: [] },
    ...(config.pivotConfig ? { pivotConfig: config.pivotConfig } : {}),
  };
  const type = rename.type === "field" ? RenameType.FIELD : RenameType.MODEL;
  const { updatedChart, hasChanges } = renameSavedChart({
    type,
    chart: dao as never,
    nameChanges: nameChanges(rename),
    validate: false,
  });
  if (!hasChanges && rename.type === "field") return config;
  const next: Json = {
    ...config,
    metricQuery: updatedChart.metricQuery,
    chartConfig: updatedChart.chartConfig,
    ...(config.tableConfig ? { tableConfig: updatedChart.tableConfig } : {}),
    ...(config.pivotConfig ? { pivotConfig: updatedChart.pivotConfig } : {}),
  };
  if (rename.type === "view") {

    const explore = `${modelOf(rename.explore)}__${rename.to}`;
    next.tableName = explore;
    next.metricQuery = { ...(next.metricQuery as Json), exploreName: explore };
  }
  return next;
}





function renameViewInFilters(filters: Json, rename: ReportRename): Json {
  const target = (t: unknown) =>
    isObject(t) && t.tableName === rename.from && typeof t.fieldId === "string"
      ? {
          ...t,
          tableName: rename.to,
          fieldId: t.fieldId.startsWith(`${rename.from}_`)
            ? `${rename.to}_${t.fieldId.slice(rename.from.length + 1)}`
            : t.fieldId,
        }
      : t;
  const rules = (list: unknown) =>
    Array.isArray(list)
      ? list.map((rule) =>
          isObject(rule)
            ? {
                ...rule,
                target: target(rule.target),
                ...(isObject(rule.tileTargets)
                  ? {
                      tileTargets: Object.fromEntries(
                        Object.entries(rule.tileTargets).map(([k, v]) => [k, target(v)]),
                      ),
                    }
                  : {}),
              }
            : rule,
        )
      : list;
  return Object.fromEntries(Object.entries(filters).map(([group, list]) => [group, rules(list)]));
}


function explores(kind: string, definition: Json): Set<string> {
  const config = isObject(definition.config) ? definition.config : {};
  if (kind !== "dashboard") return new Set([exploreOf(config)]);
  const charts = isObject(config.charts) ? Object.values(config.charts) : [];
  return new Set(
    charts
      .filter(isObject)
      .map((chart) => (isObject(chart.config) ? exploreOf(chart.config) : ""))
      .filter(Boolean),
  );
}






export function followRenames(
  kind: string,
  definition: Json,
  renames: ReportRename[],
): { definition: Json; changed: boolean; error?: string } {
  if (kind !== "chart" && kind !== "dashboard") return { definition, changed: false };
  try {
    let config = isObject(definition.config) ? definition.config : {};
    const used = explores(kind, definition);
    for (const rename of renames) {
      if (kind === "chart") {
        config = renameChartConfig(config, rename);
        continue;
      }
      const charts = isObject(config.charts) ? config.charts : {};
      config = {
        ...config,
        charts: Object.fromEntries(
          Object.entries(charts).map(([key, chart]) =>
            isObject(chart) && isObject(chart.config)
              ? [key, { ...chart, config: renameChartConfig(chart.config, rename) }]
              : [key, chart],
          ),
        ),
      };
      if (used.has(rename.explore) && isObject(config.filters) && rename.type === "view") {
        config = { ...config, filters: renameViewInFilters(config.filters, rename) };
      } else if (used.has(rename.explore) && isObject(config.filters)) {
        const { updatedDashboard } = renameDashboard(
          rename.type === "field" ? RenameType.FIELD : RenameType.MODEL,
          { name: "", filters: config.filters } as never,
          nameChanges(rename),
        );
        config = { ...config, filters: updatedDashboard.filters };
      }
    }
    const next = { ...definition, config };
    return { definition: next, changed: JSON.stringify(next) !== JSON.stringify(definition) };
  } catch (error) {
    return {
      definition,
      changed: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
