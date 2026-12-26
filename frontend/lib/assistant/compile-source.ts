












import type { CodeResourceDocument, NativeQueryRequest } from "../contracts.gen";

import { dataappDefinition } from "../report-code";
import type { CreateChange, EditChange, SourceChange } from "./apply-proposal";
import type { AssistantIndex } from "./charts";
import { newDashboard, newTiles, type DashboardConfig } from "./dashboard-tiles";
import type { EditOp } from "./edit-ops";
import { textsDiff, type WholeDiff } from "../code-diff";

export type Warning =
  | { kind: "dropped"; count: number }
  | { kind: "dashboardFilters"; count: number }

  | { kind: "liveChanged" };

export type SourceSummary =
  | {
      kind: "chart";
      modelName: string;
      view: string;
      dimensions: string[];
      measures: string[];
      chartType: string;
    }
  | { kind: "dashboard"; tiles: string[]; existing: boolean }
  | {
      kind: "dataapp";
      chars: number;

      replacing?: true;
      diff?: WholeDiff;
    };

export type Compiled = {
  change: CreateChange | EditChange;
  warnings: Warning[];
  summary: SourceSummary;
};

export type CompileContext = {
  spaceId: string;

  owner: string;
  index: AssistantIndex;

  loadChartDocument: (
    request: NativeQueryRequest,
    chart: never,
    owner: string,
    spaceId: string | undefined,
  ) => Promise<{
    document: Record<string, unknown>;
    dropped: number;
    summary: {
      modelId: string;
      modelName: string;
      view: string;
      dimensions: string[];
      measures: string[];
      chartType: string;
    };
  }>;

  fetchArtifact: (artifactId: string) => Promise<{
    kind: string;
    content: string;
    versions?: string[];
    origin?: { kind: string; code: string } | null;
  }>;

  existing: (kind: string, code: string) => Promise<CodeResourceDocument | null>;
};


export type PendingCharts = ReadonlyMap<string, { big?: boolean }>;

const nameOf = (item: SourceChange) => item.name?.trim() || item.code;

async function compileChart(item: SourceChange, ctx: CompileContext): Promise<Compiled> {
  const versions = ctx.index.charts.get(item.chart_id ?? "");
  const latest = versions?.at(-1);
  if (!latest)
    throw new Error(
      `对话里找不到这张图（chart_id：${item.chart_id}），可能已被改动，请让助手重新画`,
    );
  const request = ctx.index.queries.get(latest.queryId);
  if (!request)
    throw new Error(`这张图用的查询（${latest.queryId}）不在对话里，请让助手重新取数、重新画`);
  const chart = await ctx.loadChartDocument(request, latest.spec as never, ctx.owner, ctx.spaceId);
  return {
    change: {
      kind: "chart",
      code: item.code,
      create: chart.document,
      name: nameOf(item),
      directory: item.code,
    },
    warnings: chart.dropped > 0 ? [{ kind: "dropped", count: chart.dropped }] : [],
    summary: { kind: "chart", ...chart.summary },
  };
}


const isMultiFile = (files: Record<string, string> | undefined) =>
  Object.keys(files ?? {}).some((name) => name !== "dataapp.yaml" && name !== "index.html");

async function compileDataApp(item: SourceChange, ctx: CompileContext): Promise<Compiled> {
  const artifact = await ctx.fetchArtifact(item.artifact_id ?? "");
  if (artifact.kind !== "html")
    throw new Error(`这份产物是 ${artifact.kind}，只有 html 页面能存成数据应用`);
  if (!item.base) {
    return {
      change: {
        kind: "dataapp",
        code: item.code,
        create: dataappDefinition(artifact.content),
        name: nameOf(item),
        directory: item.code,
      },
      warnings: [],
      summary: { kind: "dataapp", chars: artifact.content.length },
    };
  }

  const current = await ctx.existing("dataapp", item.code);
  if (!current) throw new Error(`数据应用「${item.code}」不存在或读不到`);
  if (isMultiFile(current.files as Record<string, string> | undefined)) {
    throw new Error(
      `数据应用「${item.code}」是多文件的（脚本 / 样式表单独成文件）：整份替换会把它们压成一个文件，请到代码页改`,
    );
  }
  const before = (current.definition as { config?: { html?: string } } | null)?.config?.html ?? "";
  const ops: EditOp[] =
    before === artifact.content
      ? []
      : [{ op: "replace", path: "/config/html", value: artifact.content }];



  const isCopy = artifact.origin?.kind === "dataapp" && artifact.origin.code === item.code;
  const liveChanged = isCopy && !!artifact.versions && !artifact.versions.includes(before);
  return {
    change: { kind: "dataapp", code: item.code, base: item.base, ops },
    warnings: liveChanged ? [{ kind: "liveChanged" }] : [],
    summary: {
      kind: "dataapp",
      chars: artifact.content.length,
      replacing: true,
      diff: textsDiff(before, artifact.content),
    },
  };
}

async function compileDashboard(
  item: SourceChange,
  ctx: CompileContext,
  pending: PendingCharts,
): Promise<Compiled> {
  const charts = item.tiles ?? [];
  for (const { chart } of charts) {
    if (pending.has(chart)) continue;
    if (!(await ctx.existing("chart", chart))) {
      throw new Error(
        `图表「${chart}」不在仓库里：先用 code_list 确认编码，或在同一次提议里先新建它`,
      );
    }
  }
  const forTiles = charts.map(({ chart }) => ({ code: chart, big: pending.get(chart)?.big }));
  if (!item.base) {
    const tiles = await newTiles({
      spaceId: ctx.spaceId,
      dashboardCode: item.code,
      config: { tiles: [] },
      charts: forTiles,
    });
    return {
      change: {
        kind: "dashboard",
        code: item.code,
        create: newDashboard(tiles, item.description),
        name: nameOf(item),
        directory: item.code,
      },
      warnings: [],
      summary: { kind: "dashboard", tiles: charts.map((c) => c.chart), existing: false },
    };
  }
  const current = await ctx.existing("dashboard", item.code);
  if (!current) throw new Error(`看板「${item.code}」不存在或读不到`);
  const config = ((current.definition as { config?: DashboardConfig } | null)?.config ??
    {}) as DashboardConfig;
  const tiles = await newTiles({
    spaceId: ctx.spaceId,
    dashboardCode: item.code,
    config,
    charts: forTiles,
  });
  const filters = config.filters as { dimensions?: unknown[]; metrics?: unknown[] } | undefined;
  const filterCount = (filters?.dimensions?.length ?? 0) + (filters?.metrics?.length ?? 0);
  const ops: EditOp[] = tiles.map((tile) => ({ op: "add", path: "/config/tiles/-", value: tile }));
  return {
    change: { kind: "dashboard", code: item.code, base: item.base, ops },
    warnings: filterCount > 0 ? [{ kind: "dashboardFilters", count: filterCount }] : [],
    summary: { kind: "dashboard", tiles: charts.map((c) => c.chart), existing: true },
  };
}

export function compileSource(
  item: SourceChange,
  ctx: CompileContext,
  pending: PendingCharts = new Map(),
): Promise<Compiled> {
  if (item.kind === "chart") return compileChart(item, ctx);
  if (item.kind === "dataapp") return compileDataApp(item, ctx);
  if (item.kind === "dashboard") return compileDashboard(item, ctx, pending);
  return Promise.reject(new Error(`${item.kind} 不是报表，没有来源项`));
}


export function warningText(warning: Warning): string {
  if (warning.kind === "liveChanged")
    return "线上这份在取副本之后被别人改过，发布会覆盖那些改动（请提醒用户先确认）";
  return warning.kind === "dropped"
    ? `有 ${warning.count} 个筛选没能带到平台图表里（还原不了），存下来的图和对话里的数可能不一样`
    : `这个看板有 ${warning.count} 个筛选，新图块里有同名字段的会被它们筛选`;
}





export function pendingBefore(
  edits: { kind: string; code: string; chart_id?: string }[],
  at: number,
  index: AssistantIndex,
): PendingCharts {
  const pending = new Map<string, { big?: boolean }>();
  for (const edit of edits.slice(0, at)) {
    if (edit.kind !== "chart" || !edit.chart_id) continue;
    const spec = index.charts.get(edit.chart_id)?.at(-1)?.spec as { type?: string } | undefined;
    pending.set(edit.code, { big: spec?.type === "big_number" });
  }
  return pending;
}
