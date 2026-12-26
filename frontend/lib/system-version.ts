





import { useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";
import type { SystemVersionOut } from "@/lib/contracts.gen";

export function useSystemVersion(enabled: boolean) {
  return useQuery({
    queryKey: ["system-version"],
    queryFn: () => api.get<SystemVersionOut>("/system-version"),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}


export function versionParts(version: SystemVersionOut): string[] | null {
  const revision = (version.revision ?? "").trim();
  if (!revision) return null;
  return [version.version?.trim() ?? "", revision.slice(0, 12)].filter(Boolean);
}
