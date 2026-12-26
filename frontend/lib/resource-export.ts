import { api } from "./api";
import type { ResourceKind } from "./contracts.gen";


export async function assertResourceExport(
  spaceId: string,
  kind: ResourceKind,
  resourceId: string,
): Promise<void> {
  await api.request<void>(
    `/spaces/${encodeURIComponent(spaceId)}/resources/${kind}/${encodeURIComponent(resourceId)}/export-check`,
  );
}
