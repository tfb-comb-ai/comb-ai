








import { toast } from "sonner";
import { localizedText, type Localizations } from "@/i18n/localized";
import { getLocale, translate } from "@/i18n/runtime";
import {
  ApplyCancelled,
  askApplyOrWithModel,
  confirmDashboards,
  requestedDefinition,
  runApply,
  runRequest,
  type RequestHttp,
} from "@/lib/apply-flow";
import { confirmKey, readRef, reportModels, saveMode } from "@/lib/code-apply";
import { baseOf, reportId, resourcePath } from "@/lib/code-change";
import { folderPath } from "@/lib/report-code";
import { atLeast, codeApi } from "@/lib/code-repo";
import type {
  CodeApplyItem,
  CodeApplyRecord,
  CodeReferences,
  CodeRepoSummary,
  CodeResource,
  CodeResourceDocument,
  CodeResourceSave,
  LibraryItem,
  LibraryPage,
  ReportDocument,
  ReportFile,
  ReportVersion,
  NewCodes,
} from "@/lib/contracts.gen";
import { NewCode } from "@/lib/new-code";
import { lightdashError, toLightdashError } from "../errors";
import type { ChangeRef, Session } from "./session";

export type ReportKind = "chart" | "dashboard";


export type Report = Pick<
  ReportFile,
  | "id"
  | "kind"
  | "name"
  | "parent_id"
  | "document"
  | "latest_version"
  | "updated_at"
  | "updated_by"
  | "updated_by_name"
>;


export type ReportItem = Pick<
  LibraryItem,
  | "id"
  | "name"
  | "parent_id"
  | "created_at"
  | "created_by"
  | "created_by_name"
  | "updated_at"
  | "updated_by"
  | "updated_by_name"
  | "localizations"
> & { deployed: boolean };


export const shownName = (
  name: string,
  localizations: Localizations | null | undefined,
  field: "name" | "description" = "name",
) => localizedText(localizations, field, getLocale(), name);


export const storedName = (file: Pick<Report, "name" | "document">, name: string | undefined) =>
  name === undefined || name === shownName(file.name, file.document?.localizations)
    ? file.name
    : name;



export const renamedDocument = <D extends { localizations?: unknown } | null | undefined>(
  doc: D,
  before: string,
  name: string,
  field: "name" | "description" = "name",
): D => {
  if (!doc || name === before) return doc;
  const localizations = Object.entries((doc.localizations ?? {}) as Record<string, object>)
    .map(
      ([locale, text]) =>
        [locale, Object.fromEntries(Object.entries(text).filter(([f]) => f !== field))] as const,
    )
    .filter(([, text]) => Object.keys(text).length > 0);
  return { ...doc, localizations: Object.fromEntries(localizations) } as D;
};


export type Baseline = { kind: ReportKind; code: string; files: Record<string, string> };


export type Resources = { all: CodeResource[]; byId: Map<string, CodeResource> };

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:codeRepo.lightdash.${key}`, params);

const asDefinition = (document: ReportDocument) =>
  document as unknown as CodeResourceSave["definition"];
const isReport = (r: CodeResource) => r.kind === "chart" || r.kind === "dashboard";
const statusOf = (e: unknown) => (e as { status?: unknown } | null)?.status;

export const filesPath = (session: Session) => `/spaces/${session.ctx().space.id}/files`;


export const canonical = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );



const newCode = (session: Session, kind: ReportKind) =>
  (session.codes[kind] ??= new NewCode(kind, (kind, names, spaceId) =>
    session.backend
      .send<NewCodes>("POST", "/codes", { kind, names, space_id: spaceId })
      .then((result) => result.codes),
  ));



const scopeOf = (session: Session) =>
  `${session.ctx().space.id}:${session.ctx().change?.current()?.id ?? ""}`;

async function loadResources(session: Session): Promise<Resources> {
  const { space, change } = session.ctx();
  const current = change?.current()?.id;
  const all = await session.backend.get<CodeResource[]>(
    current
      ? codeApi(space.id, `/changes/${encodeURIComponent(current)}/resources`)
      : codeApi(space.id, "/resources"),
  );
  const byId = new Map<string, CodeResource>();
  await Promise.all(
    all.filter(isReport).map(async (r) => byId.set(await reportId(space.id, r.kind, r.code), r)),
  );
  return { all, byId };
}


export function resources(session: Session, fresh = false): Promise<Resources> {
  const key = scopeOf(session);
  const hit = session.index;
  if (hit && hit.key === key && !fresh) return hit.resources;
  const next = { key, at: Date.now(), resources: loadResources(session) };
  session.index = next;
  next.resources.catch(() => {
    if (session.index === next) session.index = undefined;
  });
  return next.resources;
}


async function lookup(session: Session, id: string): Promise<CodeResource | undefined> {
  const hit = (await resources(session)).byId.get(id);
  if (hit || Date.now() - (session.index?.at ?? 0) < 1_000) return hit;
  return (await resources(session, true)).byId.get(id);
}



type Meta = Pick<
  Report,
  "parent_id" | "latest_version" | "updated_at" | "updated_by" | "updated_by_name"
>;

function toReport(
  session: Session,
  id: string,
  doc: CodeResourceDocument,
  meta: Meta | null,
): Report {
  const { userId, userName } = session.ctx();
  return {
    id,
    kind: doc.kind as ReportKind,
    name: doc.name,
    document: doc.definition as unknown as ReportDocument,
    parent_id: meta?.parent_id ?? null,
    latest_version: meta?.latest_version ?? 0,
    updated_at: meta?.updated_at ?? new Date().toISOString(),
    updated_by: meta?.updated_by ?? userId,
    updated_by_name: meta?.updated_by_name ?? userName ?? null,
  };
}

const fromProjection = (session: Session, id: string) =>
  session.backend.get<ReportFile>(`${filesPath(session)}/${encodeURIComponent(id)}`);

async function loadReport(session: Session, id: string): Promise<Report> {
  const entry = await lookup(session, id);

  if (!entry) return fromProjection(session, id);
  const { space, change } = session.ctx();
  const kind = entry.kind as ReportKind;
  const [doc, shown] = await Promise.all([
    session.backend
      .get<CodeResourceDocument>(

        resourcePath(
          space.id,
          change?.apply
            ? readRef(change.apply(), change.current()?.id ?? null, kind, entry.code)
            : (change?.current()?.id ?? null),
          kind,
          entry.code,
        ),
      )
      .catch((e: unknown) => {
        if (statusOf(e) === 404) return null;
        throw e;
      }),

    fromProjection(session, id).catch(() => null),
  ]);
  if (!doc) return shown ?? fromProjection(session, id);
  if (!doc.definition)
    throw lightdashError(
      "ParameterError",
      422,
      t("unavailable", {
        name: doc.name,
        reason: [...new Set(doc.issues.map((issue) => issue.message))].join("；"),
      }),
    );
  if (!session.bases.has(id)) session.bases.set(id, { kind, code: entry.code, files: baseOf(doc) });

  if (change?.apply?.()?.review) {
    const asked = await requestedDefinition(
      space.id,
      session.ctx().userId,
      kind,
      entry.code,
      httpOf(session),
    );
    if (asked)
      return toReport(
        session,
        id,
        {
          ...doc,
          definition: asked.definition as CodeResourceDocument["definition"],
          name: asked.name ?? doc.name,
        },
        shown,
      );
  }
  return toReport(session, id, doc, shown);
}


const FRESH_MS = 5_000;

function load(session: Session, id: string): Promise<Report> {
  const report = loadReport(session, id);
  session.reads.set(id, { key: scopeOf(session), at: Date.now(), report });
  report.catch(() => {
    if (session.reads.get(id)?.report === report) session.reads.delete(id);
  });
  return report;
}


export function readReport(session: Session, id: string): Promise<Report> {
  const hit = session.reads.get(id);
  if (hit && hit.key === scopeOf(session) && Date.now() - hit.at < FRESH_MS) return hit.report;
  return load(session, id);
}


export const freshReport = load;


export function remember(session: Session, report: Report) {
  session.reads.set(report.id, {
    key: scopeOf(session),
    at: Date.now(),
    report: Promise.resolve(report),
  });
}


export function forget(session: Session, id: string) {
  session.reads.delete(id);
  session.bases.delete(id);
}




async function deployed(session: Session, kind: ReportKind, search: string) {
  const items: LibraryItem[] = [];
  for (let offset = 0; ; offset += 200) {
    const q = new URLSearchParams({
      kind,
      search,
      recursive: "true",
      limit: "200",
      offset: String(offset),
    });
    const page = await session.backend.get<LibraryPage>(`${filesPath(session)}?${q}`);
    items.push(...page.items);
    if (!page.items.length || offset + page.items.length >= page.total) break;
  }

  return items.filter((i) => i.kind === kind);
}


export async function listReports(
  session: Session,
  kind: ReportKind,
  search = "",
): Promise<ReportItem[]> {
  const [live, { byId }] = await Promise.all([deployed(session, kind, search), resources(session)]);
  const { userId, userName } = session.ctx();
  const now = new Date().toISOString();
  const wanted = search.toLowerCase();
  const listed = new Set(live.map((item) => item.id));
  return [

    ...live.map((item) => ({
      ...item,
      name: byId.get(item.id)?.name ?? item.name,
      deployed: true,
    })),
    ...[...byId]
      .filter(
        ([id, r]) => r.kind === kind && !listed.has(id) && r.name.toLowerCase().includes(wanted),
      )
      .map(([id, r]) => ({
        id,
        name: r.name,
        parent_id: null,
        created_at: now,
        created_by: userId,
        created_by_name: userName ?? null,
        updated_at: now,
        updated_by: userId,
        updated_by_name: userName ?? null,
        deployed: false,
      })),
  ];
}


export const deployedVersions = (session: Session, id: string) =>
  session.backend
    .get<ReportVersion[]>(`${filesPath(session)}/${encodeURIComponent(id)}/versions`)
    .catch((e: unknown) => {
      if (statusOf(e) === 404) return [];
      throw e;
    });


export async function hasReports(session: Session, kind: ReportKind) {
  const page = await session.backend.get<LibraryPage>(`${filesPath(session)}?kind=${kind}&limit=1`);
  if (page.total > 0) return true;
  return [...(await resources(session)).byId.values()].some((r) => r.kind === kind);
}



async function assertCanEdit(session: Session) {
  const repo = await session.backend.get<CodeRepoSummary>(codeApi(session.ctx().space.id));
  if (!atLeast(repo.level, "edit"))
    throw lightdashError("ForbiddenError", 403, translate("common:codeRepo.change.readOnly"));
}


export const refuse = (reason: "noRollback") => lightdashError("NotSupportedError", 400, t(reason));

const notManaged = () => lightdashError("NotSupportedError", 400, t("notManaged"));

async function ensureChange(session: Session, name: string): Promise<ChangeRef> {
  const access = session.ctx().change;
  if (!access)
    throw lightdashError("ForbiddenError", 403, translate("common:codeRepo.change.readOnly"));
  return access.ensure(translate("common:codeRepo.change.autoTitle", { name }));
}



const hostChanged = (session: Session) => session.ctx().change?.changed?.();


function announce(change: ChangeRef) {
  toast.success(translate("common:codeRepo.change.saved", { title: change.title }), {
    id: "shuzi-code-change",
    duration: 6_000,
  });
}







export const conflict = (e: unknown, files: Record<string, string>) =>
  statusOf(e) === 409 &&
  (e as { code?: unknown } | null)?.code === "EDIT_CONFLICT" &&
  Object.keys(files).length
    ? lightdashError("ConflictError", 409, t("conflict"))
    : e;


async function directoryOf(session: Session, folderId: string | null): Promise<string> {
  if (!folderId) return "";
  const folders = await session.backend.get<LibraryItem[]>(`${filesPath(session)}/folders`);
  return folderPath(folders, folderId);
}





async function modeOf(
  session: Session,
  kind: ReportKind,
  code: string,
  document: ReportDocument,
): Promise<"draft" | "apply"> {
  const state = session.ctx().change?.apply?.();
  if (!state) return "draft";
  const mode = saveMode(state, kind, code, reportModels(kind, document));
  if (mode === "ask") return (await askApplyOrWithModel()) ? "apply" : "draft";

  return mode === "request" ? "apply" : mode;
}


const inReview = (session: Session) => !!session.ctx().change?.apply?.()?.review;


const httpOf = (session: Session): RequestHttp => ({
  get: (path) => session.backend.get(path),
  post: (path, body) => session.backend.send("POST", path, body),
});


function applyVia(
  session: Session,
  items: CodeApplyItem[],
  confirmed = false,
): Promise<CodeApplyRecord> {
  const { space } = session.ctx();
  if (inReview(session)) return runRequest(space.id, items, { http: httpOf(session) });
  return runApply(space.id, items, {

    alwaysConfirm: !!session.ctx().change?.apply?.()?.alwaysConfirm,
    confirmed,
    send: (body) =>
      session.backend.send<CodeApplyRecord>("POST", codeApi(space.id, "/apply"), body),
  });
}


async function dashboardsUsing(session: Session, code: string): Promise<number> {
  try {
    const refs = await session.backend.get<CodeReferences>(
      `${codeApi(session.ctx().space.id, `/resources/chart/${encodeURIComponent(code)}`)}/references`,
    );
    return refs.used_by.filter((r) => r.kind === "dashboard").length;
  } catch {
    return 0;
  }
}


async function reloadLive(
  session: Session,
  id: string,
  kind: ReportKind,
  code: string,
  meta: Parameters<typeof toReport>[3],
  fallback: ReportDocument,
): Promise<Report> {
  const doc = await session.backend.get<CodeResourceDocument>(
    resourcePath(session.ctx().space.id, null, kind, code),
  );
  session.bases.set(id, { kind, code, files: baseOf(doc) });
  const result = toReport(
    session,
    id,
    doc.definition ? doc : { ...doc, definition: asDefinition(fallback) },
    meta,
  );
  remember(session, result);
  return result;
}

type SaveInput = {
  kind: ReportKind;
  name: string;
  document: ReportDocument;
  before?: Report;
  parent?: string | null;
};


export async function saveReport(session: Session, input: SaveInput): Promise<Report> {
  if (input.before) return writeReport(session, input, "");

  await assertCanEdit(session);
  const holder = newCode(session, input.kind);
  const code = await holder.get(input.name, session.ctx().space.id);
  try {
    const made = await writeReport(session, input, code);
    holder.reset();
    return made;
  } catch (e) {
    if (toLightdashError(e).error.statusCode === 409) holder.reset();
    throw e;
  }
}





async function writeReport(session: Session, input: SaveInput, fresh: string): Promise<Report> {
  const { before } = input;
  const same =
    !!before &&
    before.name === input.name &&
    canonical(before.document) === canonical(input.document);
  if (same && input.parent === undefined) return before!;
  const { space, userId, userName } = session.ctx();
  const known = before ? session.bases.get(before.id) : undefined;
  if (before && !known) throw notManaged();

  const where = input.parent !== undefined ? await directoryOf(session, input.parent) : null;
  const directory =
    before && known
      ? ((await resources(session)).byId.get(before.id)?.directory ?? known.code)
      : null;
  const moving =
    !!known && where !== null && (where ? `${where}/${known.code}` : known.code) !== directory;
  if (same && !moving) return before!;
  await assertCanEdit(session);
  const code = known?.code ?? fresh;
  const id = before?.id ?? (await reportId(space.id, input.kind, code));
  const files = known?.files ?? {};
  const parent = input.parent !== undefined ? input.parent : (before?.parent_id ?? null);

  const mode =
    !before && inReview(session)
      ? "draft"
      : await modeOf(session, input.kind, code, input.document);
  if (mode === "apply") {
    const meta = {
      parent_id: parent,
      latest_version: before?.latest_version ?? 0,
      updated_at: new Date().toISOString(),
      updated_by: userId,
      updated_by_name: userName ?? null,
    };
    try {

      let asked = false;
      if (input.kind === "chart" && before && !same) {
        const { userId: user } = session.ctx();
        asked = await confirmDashboards(
          await dashboardsUsing(session, code),
          confirmKey("", space.id, user),
          !!session.ctx().change?.apply?.()?.alwaysConfirm,
        );
      }

      let base = files;
      if (moving) {
        await applyVia(
          session,
          [{ kind: input.kind, code, op: "move", parent: where ?? "", base }],
          asked,
        );
        asked = true;
        session.index = undefined;
        base = baseOf(
          await session.backend.get<CodeResourceDocument>(
            resourcePath(space.id, null, input.kind, code),
          ),
        );
      }
      if (!same || !before) {
        await applyVia(
          session,
          [
            {
              kind: input.kind,
              code,
              op: "save",
              definition: asDefinition(input.document),
              name: input.name,
              base,
              ...(before ? {} : { directory: where ? `${where}/${code}` : code }),
            },
          ],
          asked,
        );
      }
    } catch (e) {
      if (e instanceof ApplyCancelled) throw lightdashError("ConflictError", 409, e.message);
      throw conflict(e, files);
    }
    if (!known) session.index = undefined;
    hostChanged(session);
    if (inReview(session)) {

      const pending: Report = {
        ...before!,
        name: input.name,
        document: input.document,
        parent_id: parent,
      };
      remember(session, pending);
      return pending;
    }
    return reloadLive(session, id, input.kind, code, meta, input.document);
  }
  const change = await ensureChange(session, input.name);
  if (moving)

    await session.backend.send(
      "POST",
      `${resourcePath(space.id, change.id, input.kind, code)}/move`,
      { parent: where },
    );
  if (moving) session.index = undefined;
  const report = (saved: CodeResourceDocument, definition: ReportDocument) =>
    toReport(
      session,
      id,
      saved.definition ? saved : { ...saved, definition: asDefinition(definition) },
      {
        parent_id: parent,
        latest_version: before?.latest_version ?? 0,
        updated_at: new Date().toISOString(),
        updated_by: userId,
        updated_by_name: userName ?? null,
      },
    );
  if (same && before) {

    const moved = { ...before, parent_id: parent };
    remember(session, moved);
    announce(change);
    hostChanged(session);
    return moved;
  }
  const body: CodeResourceSave = {
    definition: asDefinition(input.document),
    base: files,
    name: input.name,
    ...(before ? {} : { directory: where ? `${where}/${code}` : code }),
  };
  let saved: CodeResourceDocument;
  try {
    saved = await session.backend.send<CodeResourceDocument>(
      "PUT",
      resourcePath(space.id, change.id, input.kind, code),
      body,
    );
  } catch (e) {
    throw conflict(e, files);
  }
  session.bases.set(id, { kind: input.kind, code, files: baseOf(saved) });
  if (!known) session.index = undefined;

  const result = report(saved, input.document);
  remember(session, result);
  announce(change);
  hostChanged(session);
  return result;
}


export async function deleteReport(session: Session, id: string) {
  await assertCanEdit(session);
  const report = await freshReport(session, id);
  const known = session.bases.get(id);
  if (!known) throw notManaged();
  if (
    (await modeOf(session, known.kind, known.code, report.document ?? ({} as ReportDocument))) ===
    "apply"
  ) {
    try {
      await applyVia(session, [
        { kind: known.kind, code: known.code, op: "delete", base: known.files },
      ]);
    } catch (e) {
      if (e instanceof ApplyCancelled) throw lightdashError("ConflictError", 409, e.message);
      throw conflict(e, known.files);
    }
    forget(session, id);
    session.index = undefined;
    hostChanged(session);
    return;
  }
  const change = await ensureChange(session, report.name);
  try {
    await session.backend.send(
      "DELETE",
      resourcePath(session.ctx().space.id, change.id, known.kind, known.code),
      { base: known.files },
    );
  } catch (e) {
    throw conflict(e, known.files);
  }
  forget(session, id);
  session.index = undefined;
  announce(change);
  hostChanged(session);
}
