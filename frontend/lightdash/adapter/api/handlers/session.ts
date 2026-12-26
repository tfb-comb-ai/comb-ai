

import type {
  ResultColumns,
  ResultRow,
  MetricQuery,
  ItemsMap,
  ReadyQueryResultsPage,
} from "@lightdash/common";
import type {
  PublishedSemanticModel,
  SemanticModelMetadata,
  SpaceSummary,
} from "@/lib/contracts.gen";
import { resolveExplore, toCubeExplore, type CubeExplore } from "../../cube/explore";
import type { Backend } from "../backend";
import { lightdashError } from "../errors";
import type { LightdashApiRequest } from "../router";
import { getLocale } from "@/i18n/runtime";
import type { Baseline, Report, ReportKind, Resources } from "./code";
import type { NewCode } from "@/lib/new-code";
import type { ApplyState } from "@/lib/code-apply";
import { isPreviewExplore, previewExploreName, type PreviewSource } from "../../preview";
import type { ClientTiming, TimingKey } from "../../perf";
import { modelsGeneration } from "../../models-changed";


export type ChangeRef = { id: string; title: string };
export type CurrentChange = {

  current(): ChangeRef | null;

  ensure(title: string): Promise<ChangeRef>;

  apply?(): ApplyState;

  changed?(): void;
};

export type AdapterContext = {
  space: SpaceSummary;
  userId: string;

  userName?: string;
  reportId?: string;

  change?: CurrentChange;

  preview?: PreviewSource;
};

export type QueryEntry = {
  spaceId?: string;
  actorId?: string;
  exportResources?: { spaceId: string; resourceId: string }[];
  status: "pending" | "ready" | "error" | "cancelled";
  metricQuery: MetricQuery;
  exploreName: string;

  target?: CubeExplore;

  pivotDetails?: ReadyQueryResultsPage["pivotDetails"];
  fields: ItemsMap;
  rows?: ResultRow[];

  truncated?: boolean;
  columns?: ResultColumns;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  abort: AbortController;


  timing?: { key: TimingKey; value: ClientTiming; readyAt: number };

  perfKey?: TimingKey;
};

export type Session = {
  backend: Backend;
  ctx: () => AdapterContext;
  published(): Promise<PublishedSemanticModel[]>;
  explore(name: string): Promise<CubeExplore>;

  byTable(table: string | undefined): CubeExplore;
  queries: Map<string, QueryEntry>;

  reads: Map<string, { key: string; at: number; report: Promise<Report> }>;

  bases: Map<string, Baseline>;

  codes: Partial<Record<ReportKind, NewCode>>;

  index?: { key: string; at: number; resources: Promise<Resources> };
};


export const PUBLISHED_TTL_MS = 30_000;

export function createSession(backend: Backend, ctx: () => AdapterContext): Session {
  let published:
    { at: number; generation: number; models: Promise<PublishedSemanticModel[]> } | undefined;
  const explores = new Map<string, Promise<CubeExplore>>();
  const loaded = new Map<string, CubeExplore>();



  const metadata = new Map<string, Promise<SemanticModelMetadata>>();
  const session: Session = {
    backend,
    ctx,
    published() {
      const now = Date.now();
      if (
        !published ||
        published.generation !== modelsGeneration() ||
        now - published.at > PUBLISHED_TTL_MS
      ) {
        const entry = {
          at: now,
          generation: modelsGeneration(),
          models: backend
            .get<PublishedSemanticModel[]>("/semantic-models/published")


            .catch((e) => {
              if (published === entry) published = undefined;
              throw e;
            }),
        };
        published = entry;
      }
      return published.models;
    },
    explore(name) {
      const locale = getLocale();
      if (isPreviewExplore(name))
        return new Promise((resolve) => resolve(previewTarget(name, locale)));
      return session
        .published()
        .then((models) => {
          const { model, view } = resolveExplore(name, models);
          const release = `${name}@${model.artifact_id}`;
          const cacheKey = `${locale}:${release}`;
          let hit = explores.get(cacheKey);
          if (hit) return hit;
          let raw = metadata.get(release);
          if (!raw) {

            const q = new URLSearchParams({ model_id: model.id, view });
            raw = backend.get<SemanticModelMetadata>(`/schema?${q}`).catch((e) => {
              metadata.delete(release);
              throw e;
            });
            metadata.set(release, raw);
          }
          hit = raw
            .then((meta) => {
              const found = meta.members.find((v) => `${meta.id}__${v.name}` === name);
              if (!found)
                throw lightdashError("NotFoundError", 404, `Explore 不存在或无权访问：${name}`);
              const target = toCubeExplore(meta, found, locale);
              target.explore.customMeta = { shuziQueryReady: meta.snapshot_set_id !== null };
              return target;
            })
            .catch((e) => {
              explores.delete(cacheKey);
              throw e;
            });
          explores.set(cacheKey, hit);
          return hit;
        })
        .catch((e) => {

          const plain = e instanceof Error && (e as { status?: unknown }).status === undefined;
          throw plain ? lightdashError("NotFoundError", 404, e.message) : e;
        })
        .then((target) => {
          loaded.set(name, target);
          return target;
        });
    },
    byTable(table) {

      const artifact = ctx().preview?.artifactId;
      const hits = [...loaded.values()].filter(
        (t) => t.view === table && t.preview?.artifactId === artifact,
      );
      if (hits.length !== 1)
        throw lightdashError(
          "NotFoundError",
          404,
          hits.length ? `多个模型都有视图 ${table}，无法确定字段来源` : `视图未加载：${table}`,
        );
      return hits[0];
    },
    queries: new Map(),
    reads: new Map(),
    bases: new Map(),
    codes: {},
  };

  function previewTarget(name: string, locale: ReturnType<typeof getLocale>): CubeExplore {
    const source = ctx().preview;
    const view = source?.model.members.find(
      (v) => previewExploreName(source.model.id, v.name) === name,
    );
    if (!source || !view) throw lightdashError("NotFoundError", 404, `试查询的视图不存在：${name}`);
    const target = toCubeExplore(source.model, view, locale);
    target.explore.name = name;
    target.explore.customMeta = { shuziQueryReady: true };
    target.preview = {
      path: source.path,
      artifactId: source.artifactId,
      ...(source.viewAs ? { viewAs: source.viewAs } : {}),
    };
    loaded.set(name, target);
    return target;
  }
  return session;
}


export function parse(req: LightdashApiRequest) {
  const [path, search = ""] = req.url.split("?");
  const segments = path.split("/").filter(Boolean);
  const body = typeof req.body === "string" && req.body ? JSON.parse(req.body) : undefined;
  return { path, segments, query: new URLSearchParams(search), body };
}


export function assertProject(session: Session, projectUuid: string | undefined) {
  if (projectUuid !== session.ctx().space.id)
    throw lightdashError("ForbiddenError", 403, "只能访问当前空间的内容");
}

export const notSupported = (message: string) => lightdashError("NotSupportedError", 400, message);
