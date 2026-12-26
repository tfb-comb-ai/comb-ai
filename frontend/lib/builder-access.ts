import type { ResourceSummary } from "./contracts.gen";

export type BuilderKind = "table" | "collection" | "model" | "workflow";

const modules: Record<BuilderKind, string> = {
  table: "tables",
  collection: "datasets",
  model: "models",
  workflow: "workflows",
};






function catalogDiscovers(
  resources: readonly ResourceSummary[] = [],
  spaceId: string | undefined,
  kinds: readonly ResourceSummary["kind"][],
): boolean {
  return (
    !!spaceId &&
    resources.some(
      (resource) =>
        resource.space_id === spaceId &&
        !resource.shared &&
        kinds.includes(resource.kind) &&
        resource.permissions.some(
          (action) =>
            action === "manage" ||
            action === "edit" ||
            (action === "view" && resource.kind !== "folder" && resource.kind !== "model"),
        ),
    )
  );
}

export function canDiscoverBuilders(
  capabilities: readonly string[] = [],
  resources: readonly ResourceSummary[] = [],
  spaceId?: string,
): boolean {
  return (
    catalogDiscovers(resources, spaceId, ["table", "model", "collection"]) ||
    capabilities.some(
      (capability) =>
        /^(tables|datasets)\.[a-z]+$/.test(capability) ||
        /^models\.(create|edit|publish|delete|manage)$/.test(capability),
    )
  );
}





export function canQueryRaw(capabilities: readonly string[] = []): boolean {
  return capabilities.some((c) => c === "datasets.preview" || c === "datasets.run");
}






export function canUpload(role: string | undefined, capabilities: readonly string[] = []): boolean {
  return role === "admin" || capabilities.some((c) => c === "tables.create" || c === "tables.edit");
}

export function canDiscoverWorkflows(
  capabilities: readonly string[] = [],
  resources: readonly ResourceSummary[] = [],
  spaceId?: string,
): boolean {
  return (
    catalogDiscovers(resources, spaceId, ["workflow"]) ||
    capabilities.some((capability) => /^workflows\.(view|create|edit)$/.test(capability))
  );
}






export function canSeeTaskCenter(
  capabilities: readonly string[] = [],
  resources: readonly ResourceSummary[] = [],
  spaceId?: string,
): boolean {
  return (
    catalogDiscovers(resources, spaceId, ["collection", "workflow"]) ||
    capabilities.some((capability) => /^(datasets|workflows)\.[a-z]+$/.test(capability))
  );
}






export function canSeeDataBuilding(
  role: string | undefined,
  capabilities: readonly string[] = [],
  resources: readonly ResourceSummary[] = [],
  spaceId?: string,
): boolean {
  return (
    role === "admin" ||
    canDiscoverBuilders(capabilities, resources, spaceId) ||
    canDiscoverWorkflows(capabilities, resources, spaceId)
  );
}

export type BuilderAccess = {
  kind: BuilderKind;
  role?: string;
  spaceId: string | null | undefined;
  capabilities?: readonly string[];
  resourceActions?: readonly string[];
  archived?: boolean;
};


export function builderPermission(access: BuilderAccess, action: string): boolean {
  if (access.spaceId === undefined) return false;
  if (access.archived && action !== "view" && action !== "use") return false;
  const admin = access.role === "admin";
  if (access.spaceId === null) return admin;
  if (action === "create")
    return access.capabilities?.includes(`${modules[access.kind]}.create`) ?? false;
  if (!access.resourceActions?.includes(action)) return false;
  const execution =
    ["preview", "run", "schedule"].includes(action) ||
    (action === "publish" && ["collection", "workflow"].includes(access.kind)) ||
    (action === "export" && access.kind === "model");
  return !execution || admin;
}
