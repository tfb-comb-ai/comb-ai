import { useQuery } from "@tanstack/react-query";

import { translate } from "@/i18n/runtime";

import { api } from "./api";
import { askApplyOrWithModel, runApply, runRequest } from "./apply-flow";
import { NO_APPLY, reportModels, saveMode } from "./code-apply";
import { codeApi } from "./code-repo";
import { NewCode } from "./new-code";
import {
  baseOf,
  deleteResource,
  fetchResource,
  reportId,
  saveResource,
  useCodeChange,
  useCodeResources,
  type CurrentChange,
} from "./code-change";
import type {
  CodeResource,
  CodeResourceDocument,
  LibraryPage,
  ReportDocument,
} from "./contracts.gen";





export const CODE_REPORT_KINDS = [
  "chart",
  "dashboard",
  "dataapp",
  "graphic",
  "perspective",
] as const;
export type CodeReportKind = (typeof CODE_REPORT_KINDS)[number];
export const isCodeReport = (kind: string): kind is CodeReportKind =>
  (CODE_REPORT_KINDS as readonly string[]).includes(kind);
export type ReportResource = CodeResource & { kind: CodeReportKind };


const codes = Object.fromEntries(
  CODE_REPORT_KINDS.map((kind) => [kind, new NewCode(kind)]),
) as Record<CodeReportKind, NewCode>;


export const dataappDefinition = (
  html: string,
  localizations: unknown = {},
): Record<string, unknown> => ({
  kind: "dataapp",
  binding: null,
  config: { html },
  localizations,
});


export const emptyDashboard = (): Record<string, unknown> => ({
  kind: "dashboard",
  binding: null,
  config: { tiles: [] },
});



type Target = { id: string; title: string };


async function target(change: CurrentChange, name: string): Promise<Target> {
  return change.current ?? change.create(translate("common:codeRepo.change.autoTitle", { name }));
}


async function latest(
  change: CurrentChange,
  changeId: string | null,
  resource: Pick<CodeResource, "kind" | "code">,
) {
  const current = await fetchResource(change.spaceId, changeId, resource.kind, resource.code);
  if (!current) throw new Error(translate("common:codeRepo.reports.gone"));
  return current;
}






async function modeFor(
  change: CurrentChange,
  kind: string,
  code: string,
  definition?: unknown,
): Promise<"draft" | "apply"> {
  const mode = saveMode(change.apply ?? NO_APPLY, kind, code, reportModels(kind, definition));
  if (mode === "ask") return (await askApplyOrWithModel()) ? "apply" : "draft";

  return mode === "request" ? "apply" : mode;
}





export function folderPath(
  folders: { id: string; name: string; parent_id?: string | null }[],
  folderId: string | null,
): string {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const names: string[] = [];
  for (let id = folderId; id; id = byId.get(id)?.parent_id ?? null) {
    const folder = byId.get(id);
    if (!folder) break;
    names.unshift(folder.name);
  }
  return names.join("/");
}


const applyIn = (
  change: CurrentChange,
  items: Parameters<typeof runApply>[1],
  options: Parameters<typeof runApply>[2] = {},
) =>
  (change.apply ?? NO_APPLY).review
    ? runRequest(change.spaceId, items, { note: options.note })
    : runApply(change.spaceId, items, {
        alwaysConfirm: (change.apply ?? NO_APPLY).alwaysConfirm,
        ...options,
      });

const inside = (parent: string, code: string) => (parent ? `${parent}/${code}` : code);


export async function moveReport(
  change: CurrentChange,
  resource: ReportResource,
  parent: string,
): Promise<string | null> {
  if (resource.kind === "graphic")
    throw new Error(translate("common:reports.graphicRetired.title"));
  if ((await modeFor(change, resource.kind, resource.code)) === "apply") {
    const current = await latest(change, null, resource);
    await applyIn(change, [
      { kind: resource.kind, code: resource.code, op: "move", parent, base: baseOf(current) },
    ]);
    await change.refresh();
    return null;
  }
  const into = await target(change, resource.name);
  await api.post(
    codeApi(
      change.spaceId,
      `/changes/${encodeURIComponent(into.id)}/resources/${resource.kind}/${encodeURIComponent(resource.code)}/move`,
    ),
    { parent },
  );
  await change.refresh();
  return into.title;
}


export type ExploreKind = "graphic" | "perspective";
export const isExploreKind = (kind: string): kind is ExploreKind =>
  kind === "graphic" || kind === "perspective";






export const createReport = (
  change: CurrentChange,
  kind: "dashboard" | "dataapp" | ExploreKind,
  name: string,
  html = "",
  parent = "",
): Promise<{ id: string; title: string | null }> =>
  codes[kind].create(name, change.spaceId, (code) =>
    createAs(change, kind, code, name, html, parent),
  );

async function createAs(
  change: CurrentChange,
  kind: "dashboard" | "dataapp" | ExploreKind,
  code: string,
  name: string,
  html: string,
  parent: string,
): Promise<{ id: string; title: string | null }> {
  if (kind === "graphic") throw new Error(translate("common:reports.graphicRetired.title"));

  if (!isExploreKind(kind) && (change.apply ?? NO_APPLY).ready) {
    await applyIn(change, [
      {
        kind,
        code,
        op: "save",
        definition: kind === "dataapp" ? dataappDefinition(html) : emptyDashboard(),
        name,
        directory: inside(parent, code),
        base: {},
      },
    ]);
    await change.refresh();
    return { id: await reportId(change.spaceId, kind, code), title: null };
  }
  const into = await target(change, name);
  if (isExploreKind(kind))
    await api.put(codeApi(change.spaceId, `/changes/${encodeURIComponent(into.id)}/files`), {
      path: `${inside(parent, code)}/${kind}.yaml`,

      content: `name: ${JSON.stringify(name)}\n`,
      expected_blob: null,
    });
  else
    await saveResource(change.spaceId, into.id, kind, code, {
      definition: kind === "dataapp" ? dataappDefinition(html) : emptyDashboard(),
      base: {},
      name,
      directory: inside(parent, code),
    });
  await change.refresh();
  return { id: await reportId(change.spaceId, kind, code), title: into.title };
}


export const copyReport = (
  change: CurrentChange,
  kind: ExploreKind,
  name: string,
  definition: ReportDocument,
  parent = "",
): Promise<{ id: string; title: string | null }> =>
  codes[kind].create(name, change.spaceId, (code) =>
    copyAs(change, kind, code, name, definition, parent),
  );

async function copyAs(
  change: CurrentChange,
  kind: ExploreKind,
  code: string,
  name: string,
  definition: ReportDocument,
  parent: string,
): Promise<{ id: string; title: string | null }> {
  if (kind === "graphic") throw new Error(translate("common:reports.graphicRetired.title"));
  if ((change.apply ?? NO_APPLY).ready) {
    if ((await modeFor(change, kind, code, definition)) === "apply") {
      await applyIn(change, [
        {
          kind,
          code,
          op: "save",
          definition: { ...definition },
          name,
          directory: inside(parent, code),
          base: {},
        },
      ]);
      await change.refresh();
      return { id: await reportId(change.spaceId, kind, code), title: null };
    }
  }
  const into = await target(change, name);

  await saveResource(change.spaceId, into.id, kind, code, {
    definition: { ...definition },
    base: {},
    name,
    directory: inside(parent, code),
  });
  await change.refresh();
  return { id: await reportId(change.spaceId, kind, code), title: into.title };
}






export async function saveExplore(
  change: CurrentChange,
  document: CodeResourceDocument,
  definition: ReportDocument,
  base: Record<string, string>,
): Promise<{ title: string | null; saved: CodeResourceDocument }> {
  if (document.kind === "graphic" || definition.kind === "graphic")
    throw new Error(translate("common:reports.graphicRetired.title"));
  if ((await modeFor(change, document.kind, document.code, definition)) === "apply") {
    await applyIn(change, [
      {
        kind: document.kind as "graphic" | "perspective",
        code: document.code,
        op: "save",
        definition: { ...definition },
        name: document.name,
        base,
      },
    ]);
    await change.refresh();

    if ((change.apply ?? NO_APPLY).review)
      return { title: null, saved: { ...document, definition: { ...definition } } };
    return { title: null, saved: await latest(change, null, document) };
  }
  const into = await target(change, document.name);
  const saved = await saveResource(change.spaceId, into.id, document.kind, document.code, {
    definition: { ...definition },
    base,
    name: document.name,
  });
  await change.refresh();
  return { title: into.title, saved };
}


export async function renameReport(
  change: CurrentChange,
  resource: CodeResource,
  name: string,
): Promise<string | null> {
  if ((await modeFor(change, resource.kind, resource.code)) === "apply") {
    const live = await latest(change, null, resource);
    if (!live.definition) throw new Error(translate("common:codeRepo.reports.renameUnavailable"));
    await applyIn(change, [
      {
        kind: resource.kind as "chart",
        code: resource.code,
        op: "save",
        definition: live.definition,
        name,
        base: baseOf(live),
      },
    ]);
    await change.refresh();
    return null;
  }
  const into = await target(change, name);
  const current = await latest(change, into.id, resource);
  if (!current.definition) throw new Error(translate("common:codeRepo.reports.renameUnavailable"));
  await saveResource(change.spaceId, into.id, resource.kind, resource.code, {
    definition: current.definition,
    base: baseOf(current),
    name,
  });
  await change.refresh();
  return into.title;
}





export async function restoreReport(
  change: CurrentChange,
  resource: CodeResource,
  version: CodeResourceDocument,
): Promise<string | null> {
  if (!version.definition) throw new Error(translate("common:codeRepo.reports.renameUnavailable"));
  if ((await modeFor(change, resource.kind, resource.code, version.definition)) === "apply") {
    const live = await latest(change, null, resource);
    await applyIn(change, [
      {
        kind: resource.kind as "chart",
        code: resource.code,
        op: "save",
        definition: version.definition,
        name: version.name,
        base: baseOf(live),
      },
    ]);
    await change.refresh();
    return null;
  }
  const into = await target(change, version.name || resource.name);
  const current = await latest(change, into.id, resource);
  await saveResource(change.spaceId, into.id, resource.kind, resource.code, {
    definition: version.definition,
    base: baseOf(current),
    name: version.name,
  });
  await change.refresh();
  return into.title;
}


export async function deleteReport(
  change: CurrentChange,
  resource: CodeResource,
): Promise<string | null> {
  if ((await modeFor(change, resource.kind, resource.code)) === "apply") {
    const live = await latest(change, null, resource);
    await applyIn(change, [
      { kind: resource.kind as "chart", code: resource.code, op: "delete", base: baseOf(live) },
    ]);
    await change.refresh();
    return null;
  }
  const into = await target(change, resource.name);
  const current = await latest(change, into.id, resource);
  await deleteResource(change.spaceId, into.id, resource.kind, resource.code, baseOf(current));
  await change.refresh();
  return into.title;
}


export async function saveDataApp(
  change: CurrentChange,
  document: CodeResourceDocument,
  html: string,
): Promise<string | null> {
  const localizations = (document.definition as { localizations?: unknown } | null)?.localizations;
  if ((await modeFor(change, "dataapp", document.code)) === "apply") {
    await applyIn(change, [
      {
        kind: "dataapp",
        code: document.code,
        op: "save",
        definition: dataappDefinition(html, localizations),
        name: document.name,
        base: baseOf(document),
      },
    ]);
    await change.refresh();
    return null;
  }
  const into = await target(change, document.name);
  await saveResource(change.spaceId, into.id, "dataapp", document.code, {
    definition: dataappDefinition(html, localizations),
    base: baseOf(document),
    name: document.name,
  });
  await change.refresh();
  return into.title;
}







export function useReportIndex() {
  const { spaceId, identity } = useCodeChange();
  const resources = useCodeResources();
  const reports = (resources.data ?? []).filter((r): r is ReportResource => isCodeReport(r.kind));
  const index = useQuery({
    queryKey: [
      "code",
      identity,
      spaceId,
      "report-ids",
      reports.map((r) => `${r.kind}/${r.code}`).join("|"),
    ],
    queryFn: async () =>
      new Map(
        await Promise.all(
          reports.map(async (r) => [await reportId(spaceId, r.kind, r.code), r] as const),
        ),
      ),
    enabled: resources.isSuccess,
    staleTime: Infinity,
  });
  return {
    byId: index.data,


    loading:
      resources.isPending || resources.isFetching || (resources.isSuccess && index.isPending),
  };
}

const PAGE = 200;


async function deployedReportIds(spaceId: string, signal?: AbortSignal): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const kind of CODE_REPORT_KINDS) {
    for (let offset = 0; ; offset += PAGE) {
      const page = await api.get<LibraryPage>(
        `/spaces/${encodeURIComponent(spaceId)}/files?` +
          new URLSearchParams({
            recursive: "true",
            kind,
            limit: String(PAGE),
            offset: String(offset),
          }),
        signal,
      );
      for (const item of page.items) ids.add(item.id);
      if (offset + PAGE >= page.total) break;
    }
  }
  return ids;
}


export function useUndeployedReports(byId: Map<string, ReportResource> | undefined) {
  const { spaceId } = useCodeChange();
  const deployed = useQuery({

    queryKey: ["library", spaceId, "deployed-reports"],
    queryFn: ({ signal }) => deployedReportIds(spaceId, signal),
    enabled: !!byId?.size,
  });
  if (!byId || !deployed.data) return [];
  return [...byId]
    .filter(([id]) => !deployed.data.has(id))
    .map(([id, resource]) => ({ id, resource }));
}
