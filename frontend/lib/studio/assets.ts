import type { ChatContextItem } from "@/lib/assistant.gen";
import type { AssetKind, AssetRef, OpenTab } from "@/lib/studio/tabs";







export type AssetFilter = "all" | "model" | "dataset" | "report" | "file";
export type SectionKind = Exclude<AssetFilter, "all">;

export type GroupKey = "files" | "space" | "platform" | `space:${string}`;

export type AssetLeaf = {
  key: string;
  label: string;

  ref?: AssetRef;

  icon: "model" | Exclude<AssetKind, "artifact" | "repofile" | "codeblock" | "table">;

  file?: string;

  pinned?: boolean;
  children?: AssetLeaf[];
};
export type AssetSection = { kind: SectionKind; items: AssetLeaf[] };
export type AssetGroup = {
  key: GroupKey;
  sections: AssetSection[];

  space?: { id: string; name: string };

  pending?: boolean;

  viewOnly?: boolean;

  hits: number;
};

export type ModelInput = {
  id: string;
  name: string;
  space_id?: string | null;
  views: { name: string; label: string }[];
};
export type DatasetInput = { id: string; name: string; space_id?: string | null };
export const REPORT_KINDS = ["chart", "dashboard", "dataapp"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export type ReportInput = {
  id: string;
  name: string;
  kind: ReportKind;

  space_id?: string;

  found?: boolean;
};

export type SpaceInput = { id: string; name: string; loaded: boolean };

export type FileInput = { id: string; name: string; file?: string; pinned?: boolean };

const byLabel = (a: { label: string }, b: { label: string }) =>
  a.label.localeCompare(b.label, "zh-CN");






export const askable = (owner: string | null | undefined, chatSpace: string | null | undefined) =>
  !owner || !chatSpace || owner === chatSpace;






export const officeOwner = (files: { id: string; space_id?: string | null }[], id: string) =>
  files.find((file) => file.id === id)?.space_id;





export function askFromOtherSpace(
  open: OpenTab[],
  item: ChatContextItem,
  currentSpace: string | undefined,
): boolean {
  const from = open.find(
    (tab) =>
      tab.key === `${item.kind}:${item.id}` ||
      (!!item.report && tab.key === `dashboard:${item.report}`),
  );
  return !!from?.space && from.space !== currentSpace;
}


export const REPORT_PAGE = 200;


export function reportsPath(spaceId: string, kind: ReportKind, search = ""): string {
  const params = new URLSearchParams({ recursive: "true", kind, limit: String(REPORT_PAGE) });
  if (search.trim()) params.set("search", search.trim());
  return `/spaces/${encodeURIComponent(spaceId)}/files?${params}`;
}


export const isTruncated = (page: { total: number; offset: number; items: unknown[] }) =>
  page.total > page.offset + page.items.length;


export function mergeFound(base: ReportInput[], found: ReportInput[]): ReportInput[] {
  const hit = new Set(found.map((r) => r.id));
  return [
    ...base.map((r) => (hit.has(r.id) ? { ...r, found: true } : r)),
    ...found.filter((r) => !base.some((b) => b.id === r.id)).map((r) => ({ ...r, found: true })),
  ];
}

export function buildAssetGroups({
  models,
  datasets,
  reports,
  files,
  officeFiles = [],
  spaceId,
  query,
  filter,
  spaces = [],
  chatSpace,
}: {
  models: ModelInput[];
  datasets: DatasetInput[];
  reports: ReportInput[];

  files: FileInput[];

  officeFiles?: FileInput[];
  spaceId?: string;
  query: string;
  filter: AssetFilter;
  spaces?: SpaceInput[];

  chatSpace?: string | null;
}): AssetGroup[] {
  const q = query.trim().toLocaleLowerCase();
  const hit = (text: string) => !q || text.toLocaleLowerCase().includes(q);
  const wants = (kind: SectionKind) => filter === "all" || filter === kind;
  const sections = new Map<GroupKey, AssetSection[]>(
    (["files", "space", "platform", ...spaces.map((s) => `space:${s.id}` as const)] as const).map(
      (key) => [key, []],
    ),
  );

  const placeOf = (owner: string | null | undefined): GroupKey =>
    !owner ? "platform" : !spaceId || owner === spaceId ? "space" : `space:${owner}`;
  const push = (group: GroupKey, kind: SectionKind, item: AssetLeaf) => {
    const list = sections.get(group);
    if (!list) return;
    let section = list.find((s) => s.kind === kind);
    if (!section) list.push((section = { kind, items: [] }));
    section.items.push(item);
  };

  if (wants("file")) {
    for (const file of officeFiles)
      if (hit(file.name))
        push("files", "file", {
          key: `office:${file.id}`,
          label: file.name,
          icon: "office",
          file: file.file ?? file.name,
          ...(file.pinned ? { pinned: true } : {}),
          ref: { kind: "office", id: file.id },
        });
    for (const file of files)
      if (hit(file.name))
        push("files", "file", {
          key: `file:${file.id}`,
          label: file.name,
          icon: "file",
          file: file.name,
          ref: { kind: "file", id: file.id },
        });
  }
  if (wants("model"))
    for (const model of models) {

      const views = model.views
        .filter((view) => hit(model.name) || hit(view.label) || hit(view.name))
        .map((view) => ({
          key: `view:${model.id}.${view.name}`,
          label: view.label || view.name,
          icon: "view" as const,
          ref: { kind: "view" as const, id: `${model.id}.${view.name}` },
        }))
        .sort(byLabel);
      if (views.length)
        push(placeOf(model.space_id), "model", {
          key: `model:${model.id}`,
          label: model.name,
          icon: "model",
          children: views,
        });
    }
  if (wants("dataset"))
    for (const dataset of datasets)
      if (hit(dataset.name) || hit(dataset.id))
        push(placeOf(dataset.space_id), "dataset", {
          key: `dataset:${dataset.id}`,
          label: dataset.name,
          icon: "dataset",
          ref: { kind: "dataset", id: dataset.id },
        });
  if (wants("report"))
    for (const report of reports)
      if (report.found || hit(report.name)) {
        const group = placeOf(report.space_id ?? spaceId);
        push(group, "report", {
          key: `${report.kind}:${report.id}`,
          label: report.name,
          icon: report.kind,
          ref:
            group === "space"
              ? { kind: report.kind, id: report.id }
              : { kind: report.kind, id: report.id, space: report.space_id },
        });
      }

  const order: SectionKind[] = ["file", "model", "dataset", "report"];
  const chat = chatSpace === undefined ? spaceId : chatSpace;
  const count = (items: AssetLeaf[]): number =>
    items.reduce((n, item) => n + (item.children ? count(item.children) : 1), 0);
  const group = (key: GroupKey, owner?: string, extra?: Partial<AssetGroup>): AssetGroup => {
    const list = sections
      .get(key)!
      .map((s) => ({ ...s, items: [...s.items].sort(byLabel) }))
      .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    return {
      key,
      sections: list,
      hits: list.reduce((n, s) => n + count(s.items), 0),
      ...(askable(owner, chat) ? {} : { viewOnly: true }),
      ...extra,
    };
  };
  return [
    ...[group("files"), group("space", spaceId), group("platform")].filter(
      (g) => g.sections.length > 0,
    ),

    ...spaces
      .map((space) =>
        group(`space:${space.id}`, space.id, {
          space: { id: space.id, name: space.name },
          ...(space.loaded ? {} : { pending: true }),
        }),
      )
      .filter((g) => g.sections.length > 0 || (wants("report") && (g.pending || !q))),
  ];
}


export function labelIndex(groups: AssetGroup[]): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (items: AssetLeaf[]) => {
    for (const item of items) {
      if (item.ref) out.set(item.key, item.label);
      if (item.children) walk(item.children);
    }
  };
  for (const group of groups) for (const section of group.sections) walk(section.items);
  return out;
}
