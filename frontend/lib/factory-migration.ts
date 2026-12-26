import { strFromU8, unzipSync } from "fflate";

import { translate } from "@/i18n/runtime";
import { api } from "./api";
import { codeApi } from "./code-repo";
import type {
  DownloadItem,
  FactoryExportItem,
  FactoryExportResource,
  FactoryExportTable,
  FactoryImportConfirm,
  FactoryImportOptions,
  FactoryImportPreview,
  FactoryImportResult,
  FactoryImportSeedOut,
  FactorySeedRef,
} from "./contracts.gen";







const FORMATS = ["shuzi-factory/1", "shuzi-factory/2"];

export const REPORT_KINDS = ["chart", "dashboard", "dataapp", "graphic", "perspective"] as const;
export type PackageKind = "dataset" | "model" | "table" | (typeof REPORT_KINDS)[number];

export type PackageResource = {
  kind: PackageKind;
  code: string;
  name: string;

  directory: string;

  tables: number;
  rows: number;

  tableList: { id: string; name: string; rows: number }[];

  uses: string[];
};

export const packageKey = (r: { kind: string; code: string }) => `${r.kind}:${r.code}`;

const pad = (n: number) => String(n).padStart(2, "0");


export const stamp = (at: Date) =>
  `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-` +
  `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;


export function exportTitle(
  codes: string[],
  at = new Date(),

  from: "factory" | "reports" = "factory",
): string {
  const unique = [...new Set(codes)];
  if (unique.length === 1) return `${unique[0]}_${stamp(at)}`;
  return from === "reports"
    ? translate("host:m_b1d6ebd79e8c", { v0: stamp(at) })
    : translate("host:m_cfdbe08f5101", { v0: stamp(at) });
}

export type ExportData = { include_data: boolean; skip_tables: string[] };


export const exportPackage = (
  spaceId: string,
  items: FactoryExportItem[],
  title: string,
  deploymentId?: string,
  data: ExportData = { include_data: true, skip_tables: [] },
) =>
  api.post<DownloadItem>(codeApi(spaceId, "/factory-export"), {
    items,
    title,
    ...data,
    ...(deploymentId ? { deployment_id: deploymentId } : {}),
  });


export const exportResources = (spaceId: string, deploymentId?: string, signal?: AbortSignal) =>
  api.get<FactoryExportResource[]>(
    codeApi(
      spaceId,
      "/factory-export/resources" +
        (deploymentId ? `?deployment_id=${encodeURIComponent(deploymentId)}` : ""),
    ),
    signal,
  );


export const exportTables = (spaceId: string, items: FactoryExportItem[], deploymentId?: string) =>
  api.post<FactoryExportTable[]>(codeApi(spaceId, "/factory-export/tables"), {
    items,
    ...(deploymentId ? { deployment_id: deploymentId } : {}),
  });

export const exportTableKey = (t: Pick<FactoryExportTable, "kind" | "code" | "table_id">) =>
  `${t.kind}:${t.code}:${t.table_id}`;


export function exportData(
  mode: "all" | "none" | "custom",
  tables: FactoryExportTable[],
  kept: Set<string>,
): ExportData {
  if (mode === "none") return { include_data: false, skip_tables: [] };
  return {
    include_data: true,
    skip_tables: tables
      .filter((t) => mode === "custom" && !kept.has(exportTableKey(t)))
      .map(exportTableKey),
  };
}

type Manifest = {
  format?: string;

  commit?: string;
  deployed_at?: string;
  resources?: {
    kind: PackageKind;
    code: string;
    name?: string;
    directory?: string;
    files?: Record<string, string>;
  }[];
  tables?: {
    kind: string;
    code: string;
    table_id?: string;
    rows?: number;

    included?: boolean;
  }[];
};

const yamlName = (text: string | undefined) =>
  /^name:\s*["']?(.+?)["']?\s*$/m.exec(text ?? "")?.[1] ?? "";


export async function readPackage(file: File): Promise<{
  resources: PackageResource[];

  version?: { commit: string; deployedAt?: string };
}> {
  let manifest: Manifest;
  try {
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter: (entry) => entry.name === "manifest.json",
    });
    manifest = JSON.parse(strFromU8(entries["manifest.json"]!)) as Manifest;
  } catch {
    manifest = {};
  }
  if (!FORMATS.includes(manifest.format ?? "") || !manifest.resources?.length)
    throw new Error(translate("host:m_165f47f647b0"));
  const tables = (manifest.tables ?? []).filter((t) => t.included !== false);
  const all = manifest.resources;
  return {
    version: manifest.commit
      ? { commit: manifest.commit, deployedAt: manifest.deployed_at }
      : undefined,
    resources: all.map((r) => {
      const own = tables.filter((t) => t.kind === r.kind && t.code === r.code);
      const texts = Object.values(r.files ?? {});
      return {
        kind: r.kind,
        code: r.code,
        name: r.name || r.code,
        directory: r.directory || r.code,
        tables: own.length,
        rows: own.reduce((sum, t) => sum + (t.rows ?? 0), 0),
        tableList: own.map((t) => ({
          id: t.table_id ?? "",
          name: yamlName(r.files?.[`${t.table_id}.yaml`]) || (t.table_id ?? ""),
          rows: t.rows ?? 0,
        })),

        uses: all
          .filter(
            (o) =>
              o !== r &&

              (o.kind !== "model" || (REPORT_KINDS as readonly string[]).includes(r.kind)) &&
              texts.some((text) => new RegExp(`\\b${o.code}\\b`).test(text)),
          )
          .map(packageKey),
      };
    }),
  };
}

export type PackageNode<T = PackageResource> = {
  key: string;

  name: string;
  children: PackageNode<T>[];
  resource?: T;
};


export function packageTree<T extends { directory: string }>(resources: T[]): PackageNode<T>[] {
  const root: PackageNode<T> = { key: "", name: "", children: [] };
  for (const resource of resources) {
    const parts = resource.directory.split("/");
    let node = root;
    parts.slice(0, -1).forEach((part, i) => {
      const key = parts.slice(0, i + 1).join("/");
      let next: PackageNode<T> | undefined = node.children.find(
        (c) => c.key === key && !c.resource,
      );
      if (!next) node.children.push((next = { key, name: part, children: [] }));
      node = next;
    });
    node.children.push({ key: resource.directory, name: parts.at(-1)!, children: [], resource });
  }
  return root.children;
}


export const treeKeys = <T>(node: PackageNode<T>, key: (resource: T) => string): string[] =>
  node.resource ? [key(node.resource)] : node.children.flatMap((child) => treeKeys(child, key));



export function missingDependencies(
  picked: Set<string>,
  resources: PackageResource[],
): { model: string; used: string }[] {
  const byKey = new Map(resources.map((r) => [packageKey(r), r]));
  return resources
    .filter((r) => r.kind === "model" && picked.has(packageKey(r)))
    .flatMap((r) =>
      r.uses
        .filter((key) => !picked.has(key))
        .map((key) => ({ model: r.name, used: byKey.get(key)?.name ?? key })),
    );
}

export function withDependencies(picked: Set<string>, resources: PackageResource[]): Set<string> {
  const next = new Set(picked);
  for (let grew = true; grew;) {
    grew = false;
    for (const r of resources)
      if (next.has(packageKey(r)))
        for (const used of r.uses)
          if (!next.has(used)) {
            next.add(used);
            grew = true;
          }
  }
  return next;
}


export function stageImport(spaceId: string, file: File, options: FactoryImportOptions) {
  const form = new FormData();
  form.append("file", file);
  form.append("options", JSON.stringify(options));
  return api.post<FactoryImportPreview>(codeApi(spaceId, "/factory-import"), form);
}

export const confirmImport = (spaceId: string, changeId: string, body: FactoryImportConfirm) =>
  api.post<FactoryImportResult>(codeApi(spaceId, `/factory-import/${changeId}/confirm`), body);

export const cancelImport = (spaceId: string, changeId: string) =>
  api.delete<void>(codeApi(spaceId, `/factory-import/${changeId}`));


export const importSeeds = (spaceId: string, importId?: string, signal?: AbortSignal) =>
  api.get<FactoryImportSeedOut[]>(
    codeApi(
      spaceId,
      "/factory-seeds" + (importId ? `?import_id=${encodeURIComponent(importId)}` : ""),
    ),
    signal,
  );

export const applySeeds = (spaceId: string, ref: FactorySeedRef) =>
  api.post<FactoryImportSeedOut[]>(codeApi(spaceId, "/factory-seeds/use"), ref);

export const discardSeeds = (spaceId: string, ref: FactorySeedRef) =>
  api.post<void>(codeApi(spaceId, "/factory-seeds/discard"), ref);



export function importConfirmState(preview: FactoryImportPreview, ignoreRowPolicy: boolean) {
  const kinds = (preview.blockers ?? []).map((b) => b.kind);
  const hard = kinds.some(
    (kind) => kind !== "needs_admin" && (kind !== "row_policy" || !ignoreRowPolicy),
  );
  const dataOnly = !!preview.data_only;
  return {
    dataOnly,
    canPublish: !hard,
    askAdmin: kinds.includes("needs_admin"),
    needsApproval: preview.approval === "needed",
    canDraft: !dataOnly,
  };
}


export function receiptOf(
  seed: FactoryImportSeedOut,
  deploying: boolean,
): "used" | "pending" | "unused" {
  if (seed.status === "used") return "used";
  if (seed.status === "staged" || seed.status === "running" || deploying) return "pending";
  return "unused";
}
