


import {
  ChartKind,
  ChartSourceType,
  ContentType,
  SpaceMemberRole,
  type ChartContent,
  type ChartHistory,
  type ChartVersion,
  type CreateSavedChart,
  type CreateSavedChartVersion,
  type KnexPaginatedData,
  type SavedChart,
  type Space,
  type SpaceSummary,
  type UpdateSavedChart,
  type ViewStatistics,
} from "@lightdash/common";
import { translate } from "@/i18n/runtime";
import type {
  LibraryItem,
  PublishedSemanticModel,
  ReportDocument,
  ReportVersionDetail,
} from "@/lib/contracts.gen";
import { lightdashError } from "../errors";
import { registerHandler } from "../router";
import { isPreviewExplore, PREVIEW_PREFIX } from "../../preview";
import {
  deleteReport,
  deployedVersions,
  filesPath,
  freshReport,
  hasReports,
  listReports,
  readReport,
  refuse,
  renamedDocument,
  saveReport,
  shownName,
  storedName,
  type Report,
} from "./code";
import { chartPalette, resolvedPalette } from "./context";
import { assertProject, notSupported, parse, type Session } from "./session";

export const ROOT = "root";

type ChartConfigDoc = {
  tableName: string;
  metricQuery: SavedChart["metricQuery"];
  chartConfig: SavedChart["chartConfig"];
  tableConfig: SavedChart["tableConfig"];
  pivotConfig?: SavedChart["pivotConfig"];
  description?: string;
};

export const parentOf = (spaceUuid: string | null | undefined) =>
  !spaceUuid || spaceUuid === ROOT ? null : spaceUuid;

function editable(session: Session) {
  const { space } = session.ctx();
  return !space.archived && space.permissions.includes("reports.edit");
}

export function userAccess(session: Session) {
  return {
    userUuid: session.ctx().userId,
    role: editable(session) ? SpaceMemberRole.EDITOR : SpaceMemberRole.VIEWER,
    hasDirectAccess: true,
    projectRole: undefined,
    inheritedRole: undefined,
    inheritedFrom: undefined,
  };
}

function chartConfigOf(file: Pick<Report, "document">): ChartConfigDoc {
  const doc = file.document;
  if (doc?.kind !== "chart" || !doc.config)
    throw lightdashError("NotFoundError", 404, "不是图表，或图表还没有保存过查询");
  return doc.config as unknown as ChartConfigDoc;
}


export function embeddedId(id: string): { dashboardId: string; key: string } | null {
  const i = id.indexOf("~");
  return i < 0 ? null : { dashboardId: id.slice(0, i), key: id.slice(i + 1) };
}

type EmbeddedChart = {
  binding: ReportDocument["binding"];
  config: ChartConfigDoc & { name?: string };
  localizations?: ReportDocument["localizations"];
};
type DashboardCharts = {
  tiles?: { properties?: { savedChartUuid?: string | null } }[];
  charts?: Record<string, EmbeddedChart>;
};

const dashboardCharts = (doc: ReportDocument | null | undefined): DashboardCharts => {
  if (doc?.kind !== "dashboard") throw lightdashError("NotFoundError", 404, "不是看板");
  return (doc.config ?? {}) as unknown as DashboardCharts;
};


export function embeddedFile(dashboard: Report, key: string): Report {
  const chart = dashboardCharts(dashboard.document).charts?.[key];
  if (!chart) throw lightdashError("NotFoundError", 404, "看板里没有这张图表（已删除或被回滚掉）");
  return {
    ...dashboard,
    id: `${dashboard.id}~${key}`,
    kind: "chart",
    name: chart.config.name ?? key,
    document: {
      kind: "chart",
      binding: chart.binding,
      config: chart.config,
      localizations: chart.localizations,
    } as unknown as ReportDocument,
  };
}

type ChartRef = { file: Report; dashboard?: Report; key: string };



async function chartFile(session: Session, id: string, write = false): Promise<ChartRef> {
  const read = write ? freshReport : readReport;
  const embedded = embeddedId(id);
  if (!embedded) return { file: await read(session, id), key: "" };
  const dashboard = await read(session, embedded.dashboardId);
  return { file: embeddedFile(dashboard, embedded.key), dashboard, key: embedded.key };
}


export async function chartVersionDocument(session: Session, id: string, version: string) {
  const embedded = embeddedId(id);
  const detail = await session.backend.get<ReportVersionDetail>(
    `${filesPath(session)}/${encodeURIComponent(embedded?.dashboardId ?? id)}/versions/${encodeURIComponent(version)}`,
  );
  if (!embedded) return detail.document;
  const dashboard = await readReport(session, embedded.dashboardId);
  return embeddedFile({ ...dashboard, document: detail.document }, embedded.key).document;
}


export const chartDocumentOf = async (session: Session, id: string) =>
  (await chartFile(session, id)).file.document;


export const chartNameOf = async (session: Session, id: string) => {
  const { file } = await chartFile(session, id);
  return shownName(file.name, file.document?.localizations);
};


function writeDashboard(
  session: Session,
  dashboard: Report,
  change: (config: DashboardCharts) => DashboardCharts,
) {
  const config = change(structuredClone(dashboardCharts(dashboard.document)));
  return saveReport(session, {
    kind: "dashboard",
    name: dashboard.name,
    document: { ...dashboard.document, config } as ReportDocument,
    before: dashboard,
  });
}

const withChart = (key: string, chart: EmbeddedChart) => (config: DashboardCharts) => ({
  ...config,
  charts: { ...config.charts, [key]: chart },
});

const embeddedChart = (doc: ReportDocument, name: string): EmbeddedChart => ({
  binding: doc.binding,
  config: { ...(doc.config as unknown as ChartConfigDoc), name },
  localizations: doc.localizations,
});

function toSavedChart(
  session: Session,
  file: Report,
  folders: LibraryItem[],
  dashboard?: Report,
): SavedChart {
  const { space } = session.ctx();
  const config = chartConfigOf(file);
  const folder = folders.find((f) => f.id === file.parent_id);
  return {
    uuid: file.id,
    projectUuid: space.id,
    name: shownName(file.name, file.document?.localizations),
    description: config.description,
    tableName: config.tableName,
    metricQuery: config.metricQuery,
    chartConfig: config.chartConfig,
    tableConfig: config.tableConfig,
    pivotConfig: config.pivotConfig,
    updatedAt: new Date(file.updated_at),
    updatedByUser: {
      userUuid: file.updated_by,
      firstName: file.updated_by_name || file.updated_by,
      lastName: "",
    },
    organizationUuid: space.tenant_id,
    spaceUuid: file.parent_id ?? ROOT,
    spaceName: folder?.name ?? space.name,
    pinnedListUuid: null,
    pinnedListOrder: null,
    dashboardUuid: dashboard?.id ?? null,
    dashboardName: dashboard?.name ?? null,
    colorPalette: chartPalette().colors,
    colorPaletteUuid: null,
    resolvedColorPalette: resolvedPalette(),
    inheritsFromOrgOrProject: true,
    access: [userAccess(session)],
    slug: file.id,
    verification: null,
  };
}

function toSpaceSummary(session: Session, item: LibraryItem | null, charts = 0): SpaceSummary {
  const { space } = session.ctx();
  const uuid = item?.id ?? ROOT;
  return {
    organizationUuid: space.tenant_id,
    projectUuid: space.id,
    uuid,
    name: item?.name ?? space.name,
    inheritParentPermissions: true,
    projectMemberAccessRole: null,
    pinnedListUuid: null,
    pinnedListOrder: null,
    slug: uuid,
    parentSpaceUuid: item ? (item.parent_id ?? ROOT) : null,
    path: item ? item.path : ROOT,
    chartCount: charts,
    dashboardCount: 0,
    childSpaceCount: 0,
    appCount: 0,
    documentCount: 0,
    inheritsFromOrgOrProject: true,
    userAccess: userAccess(session),
    access: [session.ctx().userId],
  };
}

async function document(
  session: Session,
  body: Pick<
    CreateSavedChart,
    "tableName" | "metricQuery" | "chartConfig" | "tableConfig" | "pivotConfig"
  > & {
    description?: string;
  },
  original?: ReportDocument | null,
): Promise<ReportDocument> {

  if (isPreviewExplore(body.tableName)) body = await liveChart(session, body);
  const previous = original?.config as unknown as ChartConfigDoc | undefined;
  let binding = original?.binding;

  if (
    binding?.kind !== "cube" ||
    previous?.tableName !== body.tableName ||
    `${binding.model.id}__${binding.view_name}` !== body.tableName
  ) {
    const target = await session.explore(body.tableName);
    const model = (await session.published()).find((m) => m.id === target.modelId);
    if (!model)
      throw lightdashError("NotFoundError", 404, `模型未发布或无权访问：${target.modelId}`);


    if (model.space_id && model.space_id !== session.ctx().space.id)
      throw lightdashError(
        "ForbiddenError",
        403,
        `这个模型属于空间「${model.space_name || model.space_id}」：要存成报表，请切到那个空间再保存`,
      );
    binding = { kind: "cube", model: model as PublishedSemanticModel, view_name: target.view };
  }
  const config: ChartConfigDoc = {
    ...previous,
    tableName: body.tableName,
    metricQuery: body.metricQuery,
    chartConfig: body.chartConfig,
    tableConfig: body.tableConfig,
    pivotConfig: body.pivotConfig,
    ...(body.description ? { description: body.description } : {}),
  };
  if (body.pivotConfig === undefined) delete config.pivotConfig;
  if (!body.description) delete config.description;
  return {
    kind: "chart",
    binding,
    config: config as unknown as ReportDocument["config"],
  };
}






async function liveChart<
  T extends { tableName: string; metricQuery: CreateSavedChart["metricQuery"] },
>(session: Session, body: T): Promise<T> {
  const live = body.tableName.slice(PREVIEW_PREFIX.length);
  const draft = await session.explore(body.tableName);
  const target = await session.explore(live).catch(() => {
    throw lightdashError("NotFoundError", 404, "这个视图还没发布：先发布模型，再保存图表");
  });
  const query = body.metricQuery;
  const own = new Set([
    ...(query.additionalMetrics ?? []).map((m) => `${m.table}_${m.name}`),
    ...(query.customDimensions ?? []).map((d) => d.id),
    ...(query.tableCalculations ?? []).map((c) => c.name),
  ]);
  const missing = [...query.dimensions, ...query.metrics].filter(
    (id) => !own.has(id) && !target.fields.has(id),
  );
  if (missing.length) {
    const labels = Object.values(draft.explore.tables).flatMap((table) =>
      [...Object.values(table.dimensions), ...Object.values(table.metrics)].map(
        (field) => [`${field.table}_${field.name}`, field.label] as const,
      ),
    );
    const label = (id: string) => labels.find(([key]) => key === id)?.[1] ?? id;
    throw lightdashError(
      "ParameterError",
      400,
      `草稿里这几个字段还没发布：${missing.map(label).join("、")}。先发布模型，再保存图表`,
    );
  }
  return { ...body, tableName: live, metricQuery: { ...query, exploreName: live } };
}



export async function dashboardsWithChart(session: Session, chartId: string) {
  const embedded = embeddedId(chartId);
  const all = await listReports(session, "dashboard");
  const docs = await Promise.all(all.map((d) => readReport(session, d.id)));
  return all.filter((d, i) =>
    (dashboardCharts(docs[i].document).tiles ?? []).some((t) => {
      const ref = t.properties?.savedChartUuid;
      return embedded
        ? d.id === embedded.dashboardId && ref === `~${embedded.key}`
        : ref === chartId;
    }),
  );
}

export const folders = (session: Session) =>
  session.backend.get<LibraryItem[]>(`${filesPath(session)}/folders`);

export function register(session: Session): Array<() => void> {
  const saved = (req: Parameters<typeof parse>[0]) => decodeURIComponent(parse(req).segments[1]);
  const read = async (id: string) => {
    const ref = await chartFile(session, id);
    return toSavedChart(session, ref.file, await folders(session), ref.dashboard);
  };


  const duplicate = async (from: string, body: { chartName?: string; chartDesc?: string }) => {
    const ref = await chartFile(session, from, true);
    const name = body.chartName || `${ref.file.name} 副本`;
    const source = renamedDocument(ref.file.document!, ref.file.name, name);
    const config = {
      ...(source.config as unknown as ChartConfigDoc),
      description: body.chartDesc ?? chartConfigOf(ref.file).description,
    };
    if (ref.dashboard) {
      const key = crypto.randomUUID();
      const dashboard = await writeDashboard(
        session,
        ref.dashboard,
        withChart(key, {
          binding: source.binding,
          config: { ...config, name },
          localizations: source.localizations,
        }),
      );
      return toSavedChart(session, embeddedFile(dashboard, key), await folders(session), dashboard);
    }
    const created = await saveReport(session, {
      kind: "chart",
      name,
      document: { ...source, config } as unknown as ReportDocument,
    });
    return toSavedChart(session, created, await folders(session));
  };

  const remove = async (id: string) => {
    const embedded = embeddedId(id);
    if (!embedded) {


      for (const d of await dashboardsWithChart(session, id))
        await writeDashboard(session, await freshReport(session, d.id), (config) => ({
          ...config,
          tiles: (config.tiles ?? []).filter((t) => t.properties?.savedChartUuid !== id),
        }));
      await deleteReport(session, id);
      return undefined;
    }
    await writeDashboard(session, await freshReport(session, embedded.dashboardId), (config) => {
      const { [embedded.key]: _, ...charts } = config.charts ?? {};
      const tiles = (config.tiles ?? []).filter(
        (t) => t.properties?.savedChartUuid !== `~${embedded.key}`,
      );
      return { ...config, charts, tiles };
    });
    return undefined;
  };
  return [
    registerHandler("/projects/*/saved", async (req): Promise<SavedChart> => {
      const { segments, body, query } = parse(req);
      assertProject(session, segments[1]);
      if (req.method !== "POST") throw notSupported("图表列表请在报表目录中查看");
      const from = query.get("duplicateFrom");
      if (from) return duplicate(from, body as { chartName?: string; chartDesc?: string });
      const create = body as CreateSavedChart;
      const doc = await document(session, create);
      if (create.dashboardUuid) {


        const key = crypto.randomUUID();
        const dashboard = await writeDashboard(
          session,
          await freshReport(session, create.dashboardUuid),
          withChart(key, embeddedChart(doc, create.name)),
        );
        return toSavedChart(
          session,
          embeddedFile(dashboard, key),
          await folders(session),
          dashboard,
        );
      }

      const created = await saveReport(session, {
        kind: "chart",
        name: create.name,
        document: doc,
        parent: parentOf(create.spaceUuid),
      });
      return toSavedChart(session, created, await folders(session));
    }),
    registerHandler("/saved/*", async (req) => {
      const id = saved(req);
      if (req.method === "GET") return read(id);
      if (req.method === "DELETE") return remove(id);
      if (req.method !== "PATCH") throw notSupported(`不支持 ${req.method} /saved`);
      const update = parse(req).body as UpdateSavedChart;
      const ref = await chartFile(session, id, true);
      if (ref.dashboard) {
        if (update.spaceUuid !== undefined) throw notSupported("看板里的图表不能移到文件夹");
        const { config } = embeddedChart(ref.file.document!, ref.file.name);
        const name = storedName(ref.file, update.name);
        const dashboard = await writeDashboard(
          session,
          ref.dashboard,
          withChart(ref.key, {
            binding: ref.file.document!.binding,
            localizations: renamedDocument(ref.file.document!, ref.file.name, name).localizations,
            config: {
              ...config,
              name,
              description: update.description ?? config.description,
            },
          }),
        );
        return toSavedChart(
          session,
          embeddedFile(dashboard, ref.key),
          await folders(session),
          dashboard,
        );
      }
      const current = ref.file;
      const description = update.description;
      const name = storedName(current, update.name);
      const result = await saveReport(session, {
        kind: "chart",
        name,
        document: renamedDocument(
          description !== undefined && current.document
            ? ({
                ...current.document,
                config: { ...chartConfigOf(current), description },
              } as ReportDocument)
            : current.document!,
          current.name,
          name,
        ),
        before: current,

        parent: update.spaceUuid !== undefined ? parentOf(update.spaceUuid) : undefined,
      });
      return toSavedChart(session, result, await folders(session));
    }),

    registerHandler("/projects/*/saved/*", async (req) => {
      const { segments } = parse(req);
      assertProject(session, segments[1]);
      const id = decodeURIComponent(segments[3]);
      if (req.method === "DELETE") return remove(id);
      if (req.method !== "GET") throw notSupported(`不支持 ${req.method} /projects/*/saved/*`);
      return read(id);
    }),
    registerHandler("/saved/*/version", async (req): Promise<SavedChart> => {
      const ref = await chartFile(session, saved(req), true);
      const body = parse(req).body as CreateSavedChartVersion;
      const doc = {
        ...ref.file.document,
        ...(await document(
          session,
          { ...body, description: body.description ?? chartConfigOf(ref.file).description },
          ref.file.document,
        )),
      } as ReportDocument;
      if (ref.dashboard) {
        const dashboard = await writeDashboard(
          session,
          ref.dashboard,
          withChart(ref.key, embeddedChart(doc, ref.file.name)),
        );
        return toSavedChart(
          session,
          embeddedFile(dashboard, ref.key),
          await folders(session),
          dashboard,
        );
      }
      const result = await saveReport(session, {
        kind: "chart",
        name: ref.file.name,
        document: doc,
        before: ref.file,
      });
      return toSavedChart(session, result, await folders(session));
    }),
    registerHandler("/saved/*/history", async (req): Promise<ChartHistory> => {
      const id = saved(req);
      const embedded = embeddedId(id);
      let versions = await deployedVersions(session, embedded?.dashboardId ?? id);
      if (embedded) {


        const has = await Promise.all(
          versions.map(async (v) => {
            const detail = await session.backend.get<ReportVersionDetail>(
              `${filesPath(session)}/${encodeURIComponent(embedded.dashboardId)}/versions/${v.version}`,
            );
            return !!dashboardCharts(detail.document).charts?.[embedded.key];
          }),
        );
        versions = versions.filter((_, i) => has[i]);
      }
      return {
        history: versions.map((v) => ({
          chartUuid: id,
          versionUuid: String(v.version),
          createdAt: new Date(v.created_at),
          createdBy: { userUuid: v.actor_id, firstName: v.actor_name || v.actor_id, lastName: "" },
        })),
      };
    }),
    registerHandler("/saved/*/version/*", async (req): Promise<ChartVersion> => {
      const { segments } = parse(req);
      const id = decodeURIComponent(segments[1]);
      const embedded = embeddedId(id);
      const fileId = embedded?.dashboardId ?? id;
      const [file, detail] = await Promise.all([
        readReport(session, fileId),
        session.backend.get<ReportVersionDetail>(
          `${filesPath(session)}/${encodeURIComponent(fileId)}/versions/${encodeURIComponent(segments[3])}`,
        ),
      ]);
      const old = { ...file, document: detail.document };
      return {
        chartUuid: id,
        versionUuid: String(detail.version),
        createdAt: new Date(detail.created_at),
        createdBy: {
          userUuid: detail.actor_id,
          firstName: detail.actor_name || detail.actor_id,
          lastName: "",
        },
        chart: embedded
          ? toSavedChart(session, embeddedFile(old, embedded.key), await folders(session), file)
          : toSavedChart(session, old, await folders(session)),
      };
    }),

    registerHandler("/saved/*/rollback/*", async () => {
      throw refuse("noRollback");
    }),


    registerHandler("/content", async (req): Promise<KnexPaginatedData<ChartContent[]>> => {
      const { query } = parse(req);
      if (query.get("contentTypes") !== ContentType.CHART)
        throw notSupported("内容中心只列图表（看板添加图块用）");
      assertProject(session, query.get("projectUuids") ?? "");
      const page = Math.max(1, Number(query.get("page")) || 1);
      const pageSize = Math.max(1, Number(query.get("pageSize")) || 25);
      const only = query.get("spaceUuids")?.split(",");
      const [charts, all] = await Promise.all([
        listReports(session, "chart", query.get("search") ?? ""),
        folders(session),
      ]);
      const hits = only ? charts.filter((c) => only.includes(c.parent_id ?? ROOT)) : charts;
      const { space } = session.ctx();
      const person = (id: string, name?: string | null) => ({
        uuid: id,
        firstName: name || id,
        lastName: "",
      });
      return {
        data: hits.slice((page - 1) * pageSize, page * pageSize).map((c) => ({
          contentType: ContentType.CHART,
          uuid: c.id,
          slug: c.id,
          name: shownName(c.name, c.localizations),

          description: c.deployed ? null : translate("common:codeRepo.lightdash.undeployed"),
          createdAt: new Date(c.created_at),
          createdBy: person(c.created_by, c.created_by_name),
          lastUpdatedAt: new Date(c.updated_at),
          lastUpdatedBy: person(c.updated_by, c.updated_by_name),
          project: { uuid: space.id, name: space.name },
          organization: { uuid: space.tenant_id, name: space.tenant_id },
          space: {
            uuid: c.parent_id ?? ROOT,
            name: all.find((f) => f.id === c.parent_id)?.name ?? space.name,
          },
          pinnedList: null,
          views: 0,
          firstViewedAt: null,
          verification: null,
          directAccessRoles: [],
          source: ChartSourceType.DBT_EXPLORE,

          chartKind: ChartKind.TABLE,
          dashboard: null,
        })),
        pagination: {
          page,
          pageSize,
          totalPageCount: Math.max(1, Math.ceil(hits.length / pageSize)),
          totalResults: hits.length,
        },
      };
    }),

    registerHandler("/projects/*/favorites", async (req) => {
      assertProject(session, parse(req).segments[1]);
      if (req.method !== "GET") throw notSupported("收藏不在本系统范围内");
      return [];
    }),
    registerHandler("/saved/*/views", async (): Promise<ViewStatistics> => ({
      views: 0,
      firstViewedAt: null,
    })),
    registerHandler("/projects/*/hasSavedCharts", async (req) => {
      assertProject(session, parse(req).segments[1]);
      return hasReports(session, "chart");
    }),
    registerHandler("/projects/*/spaces", async (req) => {
      assertProject(session, parse(req).segments[1]);

      if (req.method === "POST") {
        const create = parse(req).body as { name: string; parentSpaceUuid?: string | null };
        const created = await session.backend.send<LibraryItem>("POST", filesPath(session), {
          kind: "folder",
          name: create.name,
          parent_id: parentOf(create.parentSpaceUuid),
        });
        return toSpaceSummary(session, created);
      }
      return [
        toSpaceSummary(session, null),
        ...(await folders(session)).map((f) => toSpaceSummary(session, f)),
      ];
    }),
    registerHandler("/projects/*/spaces/*", async (req): Promise<Space> => {
      const { segments } = parse(req);
      assertProject(session, segments[1]);
      const uuid = decodeURIComponent(segments[3]);
      const all = await folders(session);
      const item = uuid === ROOT ? null : all.find((f) => f.id === uuid);
      if (item === undefined) throw lightdashError("NotFoundError", 404, "文件夹不存在");
      const summary = toSpaceSummary(session, item);
      return {
        ...summary,
        queries: [],
        dashboards: [],
        access: [],
        groupsAccess: [],
        childSpaces: all
          .filter((f) => (f.parent_id ?? ROOT) === uuid)
          .map((f) => toSpaceSummary(session, f)),
        colorPaletteUuid: null,
      };
    }),
  ];
}
