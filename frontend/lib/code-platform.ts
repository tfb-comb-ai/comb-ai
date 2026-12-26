import { api } from "./api";
import { codeApi } from "./code-repo";
import type { CodeEnvironmentOut, CodeEnvironmentSave } from "./contracts.gen";





export const CODE_KIND = { collection: "dataset", model: "model", table: "table" } as const;
export type CodeFactoryKind = keyof typeof CODE_KIND;
export const isCodeKind = (kind: string): kind is CodeFactoryKind => kind in CODE_KIND;





export function minimalDefinition(
  kind: "collection" | "model",
  code: string,
  name: string,
  spaceId: string,
): Record<string, unknown> {
  const head = { id: code, name, space_id: spaceId };
  return kind === "collection"
    ? { ...head, tables: [] }
    : { ...head, native: { cubes: [], views: [] }, bindings: {} };
}





export function environmentSaveBody(
  environment: Pick<CodeEnvironmentOut, "revision">,
  edit: { autoDeploy: boolean; parsed: Record<string, unknown>; refreshCron: string },
): CodeEnvironmentSave {
  const { parsed } = edit;
  return {
    auto_deploy: edit.autoDeploy,
    connections: (parsed.connections ?? {}) as CodeEnvironmentSave["connections"],
    uploads: (parsed.uploads ?? {}) as CodeEnvironmentSave["uploads"],
    row_policies: (parsed.row_policies ?? {}) as CodeEnvironmentSave["row_policies"],
    refresh_cron: edit.refreshCron.trim() || null,
    expected_revision: environment.revision,
  };
}


export function environmentWithConnection(
  environment: CodeEnvironmentOut,
  name: string,
  connectionId: string,
): CodeEnvironmentSave {


  const current = environment.connections ?? {};
  const mapped = Object.values(current).includes(name);
  const connections = mapped
    ? Object.fromEntries(
        Object.entries(current).map(([key, value]) => [key, value === name ? connectionId : value]),
      )
    : { ...current, [name]: connectionId };
  return {
    auto_deploy: environment.auto_deploy,
    connections,
    uploads: environment.uploads,
    row_policies: environment.row_policies,
    refresh_cron: environment.refresh_cron ?? null,
    expected_revision: environment.revision,
  };
}


export async function mapConnection(spaceId: string, name: string, connectionId: string) {
  const environments = await api.get<CodeEnvironmentOut[]>(codeApi(spaceId, "/environments"));
  const production = environments.find((item) => item.name === "production");
  if (!production) throw new Error("production environment not found");
  return api.put<CodeEnvironmentOut>(
    codeApi(spaceId, "/environments/production"),
    environmentWithConnection(production, name, connectionId),
  );
}



export async function registerUpload(spaceId: string, key: string, uploadId: string) {
  return api.put<CodeEnvironmentOut>(codeApi(spaceId, "/environments/production/uploads"), {
    key,
    upload_id: uploadId,
  });
}
