

import {
  CustomFormatType,
  DimensionType,
  FieldType,
  MetricType,
  SupportedDbtAdapter,
  timeFrameConfigs,
  TimeFrames,
  type CompiledDimension,
  type CompiledMetric,
  type CustomFormat,
  type Explore,
  type SummaryExplore,
} from "@lightdash/common";
import type {
  PublishedSemanticMember,
  PublishedSemanticModel,
  PublishedSemanticView,
} from "@/lib/contracts.gen";
import { lightdashError } from "../api/errors";
import { metricSql } from "./memberSql";
import { i18n, getLocale } from "@/i18n/runtime";
import type { Locale } from "@/i18n/config";
import { localizedText } from "@/i18n/localized";


export const TIME_GRAINS = [
  TimeFrames.RAW,
  TimeFrames.DAY,
  TimeFrames.WEEK,
  TimeFrames.MONTH,
  TimeFrames.QUARTER,
  TimeFrames.YEAR,
];
const GRAIN_KEY: Partial<Record<TimeFrames, string>> = {
  [TimeFrames.RAW]: "original",
  [TimeFrames.DAY]: "grainDay",
  [TimeFrames.WEEK]: "grainWeek",
  [TimeFrames.MONTH]: "grainMonth",
  [TimeFrames.QUARTER]: "grainQuarter",
  [TimeFrames.YEAR]: "grainYear",
};


export type MemberRef = {
  member: string;
  kind: "dimension" | "measure";
  granularity?: string;
  order?: string;
};
export type CubeExplore = {
  explore: Explore;
  modelId: string;
  view: string;
  fields: Map<string, MemberRef>;

  timezone: string;

  preview?: { path: string; artifactId: string; viewAs?: string };
};

export const exploreName = (modelId: string, view: string) => `${modelId}__${view}`;

export function memberRef(target: CubeExplore, fieldId: string): MemberRef {
  const found = target.fields.get(fieldId);
  if (!found)

    throw lightdashError("FieldNotFoundError", 400, `字段不存在或已从模型中移除：${fieldId}`, {
      fieldId,
    });
  return found;
}

const DIMENSION_TYPE: Record<string, DimensionType> = {
  string: DimensionType.STRING,
  number: DimensionType.NUMBER,
  boolean: DimensionType.BOOLEAN,
  time: DimensionType.TIMESTAMP,
};
const METRIC_TYPE: Record<string, MetricType> = {
  count: MetricType.COUNT,
  countDistinct: MetricType.COUNT_DISTINCT,
  countDistinctApprox: MetricType.COUNT_DISTINCT,
  sum: MetricType.SUM,
  avg: MetricType.AVERAGE,
  min: MetricType.MIN,
  max: MetricType.MAX,
  number: MetricType.NUMBER,
  string: MetricType.STRING,
  boolean: MetricType.BOOLEAN,
  time: MetricType.TIMESTAMP,
};

const FORMAT: Record<string, CustomFormat> = {
  currency: { type: CustomFormatType.CURRENCY, currency: "CNY" },
  percent: { type: CustomFormatType.PERCENT },
  number: { type: CustomFormatType.NUMBER },
  id: { type: CustomFormatType.ID },
};

export function toCubeExplore(
  model: PublishedSemanticModel,
  view: PublishedSemanticView,
  locale: Locale = getLocale(),
): CubeExplore {
  const table = view.name;
  const tableLabel = localizedText(view.localizations, "title", locale, view.title || view.name);
  const fields = new Map<string, MemberRef>();
  const base = (name: string, label: string, description: string, index: number) => ({
    name,
    label,
    table,
    tableLabel,
    description,
    sql: "",
    compiledSql: "",
    tablesReferences: [table],
    hidden: false,
    index,
  });


  const format = (member: PublishedSemanticMember) => {
    const base = member.format ? FORMAT[member.format] : undefined;
    const decimals = member.decimals ?? undefined;
    const unit = member.unit ?? undefined;
    if (decimals === undefined && unit === undefined) return base ? { formatOptions: base } : {};
    return {
      formatOptions: {
        ...(base ?? { type: CustomFormatType.NUMBER }),
        ...(decimals !== undefined ? { round: decimals } : {}),
        ...(unit !== undefined ? { compact: unit as CustomFormat["compact"] } : {}),
      },
    };
  };

  const dimensions: Record<string, CompiledDimension> = {};
  view.dimensions.forEach((d, index) => {
    const member = `${table}.${d.name}`;
    dimensions[d.name] = {
      ...base(
        d.name,
        localizedText(d.localizations, "label", locale, d.label || d.name),
        localizedText(d.localizations, "description", locale, d.description ?? ""),
        index,
      ),
      fieldType: FieldType.DIMENSION,
      type: DIMENSION_TYPE[d.type] ?? DimensionType.STRING,
      sql: d.sql ?? "",
      ...(d.type === "time" ? { isIntervalBase: true } : {}),
      ...format(d),
      // SHUZI-PATCH
      ...(d.synonyms?.length ? { shuziSynonyms: d.synonyms } : {}),

      // SHUZI-PATCH
      ...(d.filter_values?.length
        ? {
            filterAutocomplete: {
              values: d.filter_values.map((v) => ({ value: v.value, label: v.label ?? v.value })),
              fetchFromWarehouse: false,
            },
          }
        : {}),
    } as CompiledDimension;
    fields.set(`${table}_${d.name}`, { member, kind: "dimension" });
    if (d.type !== "time") return;
    for (const grain of TIME_GRAINS) {
      const name = `${d.name}_${grain.toLowerCase()}`;
      dimensions[name] = {
        ...base(
          name,
          `${localizedText(d.localizations, "label", locale, d.label || d.name)} ${i18n.t(`common:${GRAIN_KEY[grain]}`, { lng: locale })}`,
          localizedText(d.localizations, "description", locale, d.description ?? ""),
          index,
        ),
        fieldType: FieldType.DIMENSION,
        type: timeFrameConfigs[grain].getDimensionType(DimensionType.TIMESTAMP),
        timeInterval: grain,
        timeIntervalBaseDimensionName: d.name,
        timeIntervalBaseDimensionType: DimensionType.TIMESTAMP,
        groups: [localizedText(d.localizations, "label", locale, d.label || d.name)],
      } as CompiledDimension;
      fields.set(
        `${table}_${name}`,
        grain === TimeFrames.RAW
          ? { member, kind: "dimension" }
          : { member, kind: "dimension", granularity: grain.toLowerCase() },
      );
    }
  });

  const metrics: Record<string, CompiledMetric> = {};
  view.measures.forEach((m, index) => {
    metrics[m.name] = {
      ...base(
        m.name,
        localizedText(m.localizations, "label", locale, m.label || m.name),
        localizedText(m.localizations, "description", locale, m.description ?? ""),
        index,
      ),
      fieldType: FieldType.METRIC,
      type: METRIC_TYPE[m.agg_type ?? ""] ?? MetricType.NUMBER,
      ...metricSql(m),
      ...format(m),

      ...(m.metric ? { shuziMetric: m.metric } : {}),
      ...(m.synonyms?.length ? { shuziSynonyms: m.synonyms } : {}),

      ...(m.drill_members?.length ? { showUnderlyingValues: m.drill_members } : {}),
    } as CompiledMetric;
    fields.set(`${table}_${m.name}`, { member: `${table}.${m.name}`, kind: "measure" });
  });

  const explore: Explore = {
    name: exploreName(model.id, table),
    label: tableLabel,
    tags: [],
    groupLabel: modelGroupLabel(model, locale),
    baseTable: table,
    joinedTables: [],
    targetDatabase: SupportedDbtAdapter.POSTGRES,
    tables: {
      [table]: {
        name: table,
        label: tableLabel,
        description: localizedText(
          view.localizations,
          "description",
          locale,
          view.description ?? "",
        ),
        database: "",
        schema: "",
        sqlTable: "",
        dimensions,
        metrics,
        lineageGraph: {},
      },
    },
  };
  return { explore, modelId: model.id, view: table, fields, timezone: model.timezone ?? "UTC" };
}





export function modelGroupLabel(
  model: Pick<PublishedSemanticModel, "id" | "name" | "localizations" | "space_name">,
  locale: Locale = getLocale(),
): string {
  const name = localizedText(model.localizations, "name", locale, model.name || model.id);
  return model.space_name ? `${name}（${model.space_name}）` : name;
}

export function toSummaryExplores(
  models: PublishedSemanticModel[],
  locale: Locale = getLocale(),
): SummaryExplore[] {
  return models.flatMap((model) =>
    model.members.map((view) => ({
      name: exploreName(model.id, view.name),
      label: localizedText(view.localizations, "title", locale, view.title || view.name),
      tags: [],
      groupLabel: modelGroupLabel(model, locale),
      description: localizedText(view.localizations, "description", locale, view.description ?? ""),
      schemaName: "",
      databaseName: "",
    })),
  );
}



export function resolveExplore(
  name: string,
  models: PublishedSemanticModel[],
): { model: PublishedSemanticModel; view: string } {
  const hits = models.flatMap((model) =>
    model.members
      .filter((v) => exploreName(model.id, v.name) === name)
      .map((v) => ({ model, view: v.name })),
  );
  if (hits.length !== 1)
    throw new Error(
      hits.length ? `Explore 名有歧义：${name}` : `Explore 不存在或无权访问：${name}`,
    );
  return hits[0];
}
