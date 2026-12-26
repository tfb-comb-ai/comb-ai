


import {
  DashboardTileTypes,
  getDimensions,
  getItemId,
  getMetrics,
  isFilterableDimension,
  type CompiledField,
  type CreateDashboard,
  type DashboardAvailableFilters,
  type DashboardFilterRule,
  type DashboardFilters,
  type Dashboard,
  type DashboardBasicDetails,
  type DashboardHistory,
  type DashboardTile,
  type DashboardVersion,
  type FilterableDimension,
  type Metric,
  type SavedChartsInfoForDashboardAvailableFilters,
  type UpdateDashboard,
} from "@lightdash/common";
import type { LibraryItem, ReportDocument, ReportVersionDetail } from "@/lib/contracts.gen";
import { lightdashError } from "../errors";
import { recordDashboardName } from "../../ask-ai";
import { registerHandler } from "../router";
import type { CubeExplore } from "../../cube/explore";
import {
  deleteReport,
  deployedVersions,
  filesPath,
  freshReport,
  listReports,
  readReport,
  refuse,
  renamedDocument,
  saveReport,
  shownName,
  storedName,
  type Report,
  type ReportItem,
} from "./code";
import { ROOT, chartDocumentOf, dashboardsWithChart, folders, parentOf, userAccess } from "./saved";
import { assertProject, notSupported, parse, type Session } from "./session";

export type DashboardDoc = {
  tiles: DashboardTile[];
  filters?: Dashboard["filters"];
  tabs?: Dashboard["tabs"];
  config?: Dashboard["config"];
  parameters?: Dashboard["parameters"];
  description?: string;
  charts?: Record<string, { binding: unknown; config: Record<string, unknown> }>;
};

const EMPTY_FILTERS: Dashboard["filters"] = { dimensions: [], metrics: [], tableCalculations: [] };


export const embeddedChartId = (dashboardId: string, key: string) => `${dashboardId}~${key}`;

const chartRef = (tile: DashboardTile): string | undefined =>
  tile.type === DashboardTileTypes.SAVED_CHART
    ? ((tile.properties as { savedChartUuid?: string | null }).savedChartUuid ?? undefined)
    : undefined;

const withRef = (tile: DashboardTile, ref: string, extra: object = {}): DashboardTile =>
  ({ ...tile, properties: { ...tile.properties, savedChartUuid: ref, ...extra } }) as DashboardTile;


const exposeTiles = (id: string, tiles: DashboardTile[]) =>
  tiles.map((t) => {
    const ref = chartRef(t);
    return ref?.startsWith("~") ? withRef(t, `${id}${ref}`, { belongsToDashboard: true }) : t;
  });


const storeTiles = (id: string, tiles: DashboardTile[]) =>
  tiles.map((t) => {
    const ref = chartRef(t);
    return ref?.startsWith(`${id}~`) ? withRef(t, ref.slice(id.length)) : t;
  });

export const dashboardDoc = (file: Pick<Report, "document">): DashboardDoc => {
  const doc = file.document;
  if (doc?.kind !== "dashboard") throw lightdashError("NotFoundError", 404, "不是看板");
  const config = (doc.config ?? {}) as unknown as Partial<DashboardDoc>;
  return { ...config, tiles: config.tiles ?? [] };
};

export const asDocument = (
  config: DashboardDoc,
  original?: ReportDocument | null,
): ReportDocument =>
  ({ ...original, kind: "dashboard", binding: null, config }) as unknown as ReportDocument;



function keptDescription(file: Report, doc: DashboardDoc, value: string | undefined) {
  const before = doc.description ?? "";
  const shown = shownName(before, file.document?.localizations, "description");
  const description = value === undefined || value === shown ? doc.description : value;
  return {
    description,
    document: renamedDocument(file.document, before, description ?? "", "description"),
  };
}

export function toDashboard(session: Session, file: Report, all: LibraryItem[]): Dashboard {
  const { space } = session.ctx();
  const doc = dashboardDoc(file);
  const folder = all.find((f) => f.id === file.parent_id);
  return {
    organizationUuid: space.tenant_id,
    projectUuid: space.id,
    dashboardVersionId: file.latest_version,
    versionUuid: String(file.latest_version),
    uuid: file.id,
    name: shownName(file.name, file.document?.localizations),
    description:
      doc.description && shownName(doc.description, file.document?.localizations, "description"),
    verification: null,
    updatedAt: new Date(file.updated_at),
    tiles: exposeTiles(file.id, doc.tiles),
    filters: doc.filters ?? EMPTY_FILTERS,
    parameters: doc.parameters,
    updatedByUser: {
      userUuid: file.updated_by,
      firstName: file.updated_by_name || file.updated_by,
      lastName: "",
    },
    spaceUuid: file.parent_id ?? ROOT,
    spaceName: folder?.name ?? space.name,
    views: 0,
    firstViewedAt: null,
    pinnedListUuid: null,
    pinnedListOrder: null,
    tabs: doc.tabs ?? [],
    inheritsFromOrgOrProject: true,
    access: [userAccess(session) as never],
    slug: file.id,
    config: doc.config,
    colorPaletteUuid: null,
    owner: null,
  };
}

const toBasic = (session: Session, item: ReportItem): DashboardBasicDetails => ({
  uuid: item.id,
  slug: item.id,
  name: shownName(item.name, item.localizations),
  updatedAt: new Date(item.updated_at),
  projectUuid: session.ctx().space.id,
  updatedByUser: {
    userUuid: item.updated_by,
    firstName: item.updated_by_name || item.updated_by,
    lastName: "",
  },
  organizationUuid: session.ctx().space.tenant_id,
  spaceUuid: item.parent_id ?? ROOT,
  views: 0,
  firstViewedAt: null,
  pinnedListUuid: null,
  pinnedListOrder: null,
  verification: null,
});


const create = (
  session: Session,
  name: string,
  doc: DashboardDoc,
  original?: ReportDocument | null,
  parent: string | null = null,
) => saveReport(session, { kind: "dashboard", name, document: asDocument(doc, original), parent });

const VERSIONED = ["tiles", "filters", "tabs", "config", "parameters"] as const;


async function tileExplores(session: Session, doc: DashboardDoc) {
  const out = new Map<string, string>();
  await Promise.all(
    doc.tiles.map(async (t) => {
      const ref = chartRef(t);
      if (!ref) return;
      const config = ref.startsWith("~")
        ? doc.charts?.[ref.slice(1)]?.config
        : (await readReport(session, ref).catch(() => null))?.document?.config;
      const table = (config as { tableName?: string } | undefined)?.tableName;
      if (table) out.set(t.uuid, table);
    }),
  );
  return out;
}





function pinTileTargets(
  filters: DashboardFilters,
  explores: Map<string, string>,
): DashboardFilters {
  const pin = (rules: DashboardFilterRule[], follow: boolean) =>
    rules.map((r) => {
      const tileTargets = { ...r.tileTargets };
      const sources = new Set(
        [...explores]
          .filter(([tile]) => {
            const t = tileTargets[tile];
            return t && t.fieldId === r.target.fieldId;
          })
          .map(([, explore]) => explore),
      );
      for (const [tile, explore] of explores)
        if (tileTargets[tile] === undefined)
          tileTargets[tile] =
            follow && sources.has(explore)
              ? { fieldId: r.target.fieldId, tableName: r.target.tableName }
              : false;
      return { ...r, tileTargets };
    });
  return {
    dimensions: pin(filters.dimensions ?? [], true),
    metrics: pin(filters.metrics ?? [], true),
    tableCalculations: pin(filters.tableCalculations ?? [], false),
  };
}

async function update(session: Session, id: string, body: UpdateDashboard): Promise<Report> {
  const file = await freshReport(session, id);
  const patch = body as Partial<CreateDashboard>;
  const doc = dashboardDoc(file);
  const { description, document } = keptDescription(file, doc, patch.description);
  let next = doc;

  if (patch.tiles) {
    next = { ...doc, description };
    for (const k of VERSIONED)
      if (patch[k] !== undefined) (next as Record<string, unknown>)[k] = patch[k];
    next.tiles = storeTiles(id, next.tiles);


    const used = new Set(next.tiles.map(chartRef));
    next.charts = Object.fromEntries(
      Object.entries(next.charts ?? {}).filter(([key]) => used.has(`~${key}`)),
    );
    const f = next.filters;
    if (f && [...f.dimensions, ...f.metrics, ...f.tableCalculations].length)
      next.filters = pinTileTargets(f, await tileExplores(session, next));
  } else if (patch.description !== undefined) next = { ...doc, description };

  const name = storedName(file, patch.name);
  return saveReport(session, {
    kind: "dashboard",
    name,
    document: asDocument(next, renamedDocument(document, file.name, name)),
    before: file,

    parent: patch.spaceUuid !== undefined ? parentOf(patch.spaceUuid) : undefined,
  });
}





async function availableFilters(
  session: Session,
  tiles: SavedChartsInfoForDashboardAvailableFilters,
): Promise<DashboardAvailableFilters> {
  const loaded = await Promise.all(
    tiles.map(async ({ tileUuid, savedChartUuid }) => {

      try {
        const doc = await chartDocumentOf(session, savedChartUuid);
        const table = (doc?.config as { tableName?: string } | undefined)?.tableName;
        return table ? { tileUuid, target: await session.explore(table) } : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  const explores = new Map<string, CubeExplore>();
  for (const x of loaded) if (x) explores.set(x.target.explore.name, x.target);
  const models = new Map((await session.published()).map((m) => [m.id, m.name]));
  const dims = (t: CubeExplore) =>
    getDimensions(t.explore).filter((f) => isFilterableDimension(f) && !f.hidden);
  const metrics = (t: CubeExplore) => getMetrics(t.explore).filter((f) => !f.hidden);
  const seen = new Map<string, Set<string>>();
  for (const t of explores.values())
    for (const f of [...dims(t), ...metrics(t)])
      seen.set(getItemId(f), (seen.get(getItemId(f)) ?? new Set()).add(t.explore.name));
  const label = <T extends CompiledField>(t: CubeExplore, f: T): T =>
    seen.get(getItemId(f))!.size > 1
      ? { ...f, tableLabel: `${f.tableLabel}（${models.get(t.modelId) ?? t.modelId}）` }
      : f;

  const out: DashboardAvailableFilters = {
    savedQueryFilters: {},
    allFilterableFields: [],
    allFilterableMetrics: [],
    savedQueryMetricFilters: {},
    defaultTimeDimensions: {},
  };
  const dimIndex = new Map<string, number[]>();
  const metricIndex = new Map<string, number[]>();
  for (const [name, t] of explores) {
    dimIndex.set(
      name,
      dims(t).map((f) => out.allFilterableFields.push(label(t, f) as FilterableDimension) - 1),
    );
    metricIndex.set(
      name,
      metrics(t).map((f) => out.allFilterableMetrics.push(label(t, f) as Metric) - 1),
    );
  }
  for (const x of loaded) {
    if (!x) continue;
    out.savedQueryFilters[x.tileUuid] = dimIndex.get(x.target.explore.name)!;
    out.savedQueryMetricFilters[x.tileUuid] = metricIndex.get(x.target.explore.name)!;
  }
  return out;
}

export function register(session: Session): Array<() => void> {
  const read = async (id: string) => {
    const dashboard = toDashboard(session, await readReport(session, id), await folders(session));
    recordDashboardName(dashboard.uuid, dashboard.name);
    return dashboard;
  };
  const one = async (req: Parameters<typeof parse>[0], id: string) => {
    if (req.method === "GET") return read(id);
    if (req.method === "DELETE") {
      await deleteReport(session, id);
      return undefined;
    }
    if (req.method !== "PATCH") throw notSupported(`不支持 ${req.method} 看板`);
    const file = await update(session, id, parse(req).body as UpdateDashboard);
    return toDashboard(session, file, await folders(session));
  };
  return [
    registerHandler("/dashboards/availableFilters", async (req) =>
      availableFilters(session, parse(req).body as SavedChartsInfoForDashboardAvailableFilters),
    ),
    registerHandler("/projects/*/dashboards", async (req) => {
      const { segments, body, query } = parse(req);
      assertProject(session, segments[1]);
      if (req.method === "GET") {

        const chart = query.get("chartUuid");
        const items = chart
          ? await dashboardsWithChart(session, chart)
          : await listReports(session, "dashboard");
        return items.map((i) => toBasic(session, i));
      }
      if (req.method !== "POST") throw notSupported(`不支持 ${req.method} 看板列表`);
      const from = query.get("duplicateFrom");
      if (from) {


        const source = await readReport(session, from);
        const doc = dashboardDoc(source);
        const name = body.dashboardName ?? `${source.name} 副本`;
        const kept = keptDescription(source, doc, body.dashboardDesc);
        const copy = await create(
          session,
          name,
          { ...doc, description: kept.description },
          renamedDocument(kept.document, source.name, name),
        );
        return toDashboard(session, copy, await folders(session));
      }
      const create_ = body as CreateDashboard;
      const file = await create(
        session,
        create_.name,
        {

          tiles: create_.tiles as DashboardTile[],
          filters: create_.filters ?? EMPTY_FILTERS,
          tabs: create_.tabs ?? [],
          config: create_.config,
          parameters: create_.parameters,
          description: create_.description,
        },
        undefined,
        parentOf(create_.spaceUuid),
      );
      return toDashboard(session, file, await folders(session));
    }),
    registerHandler("/projects/*/dashboards/*", async (req) => {
      const { segments } = parse(req);
      assertProject(session, segments[1]);
      return one(req, decodeURIComponent(segments[3]));
    }),
    registerHandler("/dashboards/*", async (req) =>
      one(req, decodeURIComponent(parse(req).segments[1])),
    ),
    registerHandler("/dashboards/*/history", async (req): Promise<DashboardHistory> => {
      const id = decodeURIComponent(parse(req).segments[1]);
      const versions = await deployedVersions(session, id);
      return {
        history: versions.map((v) => ({
          dashboardUuid: id,
          versionUuid: String(v.version),
          createdAt: new Date(v.created_at),
          createdBy: { userUuid: v.actor_id, firstName: v.actor_name || v.actor_id, lastName: "" },
        })),
      };
    }),
    registerHandler("/dashboards/*/version/*", async (req): Promise<DashboardVersion> => {
      const { segments } = parse(req);
      const id = decodeURIComponent(segments[1]);
      const [file, detail] = await Promise.all([
        readReport(session, id),
        session.backend.get<ReportVersionDetail>(
          `${filesPath(session)}/${encodeURIComponent(id)}/versions/${encodeURIComponent(segments[3])}`,
        ),
      ]);
      return {
        dashboardUuid: id,
        versionUuid: String(detail.version),
        createdAt: new Date(detail.created_at),
        createdBy: {
          userUuid: detail.actor_id,
          firstName: detail.actor_name || detail.actor_id,
          lastName: "",
        },
        dashboard: toDashboard(
          session,
          { ...file, document: detail.document },
          await folders(session),
        ),
      };
    }),

    registerHandler("/dashboards/*/rollback/*", async () => {
      throw refuse("noRollback");
    }),
  ];
}
