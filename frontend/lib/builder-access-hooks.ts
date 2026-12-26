"use client";

import { useSpace } from "@/components/space-provider";
import { useWhoAmI } from "./hooks";
import { useResourceAccess } from "./authorization-hooks";
import { builderPermission, type BuilderKind } from "./builder-access";

export function useBuilderAccess(
  kind: BuilderKind,
  id: string,
  spaceId: string | null | undefined,
) {
  const who = useWhoAmI();
  const { current, spaces, isLoading } = useSpace();
  const targetId = id ? spaceId : spaceId === undefined ? current?.id : spaceId;
  const target = spaces.find((space) => space.id === targetId);
  const resource = useResourceAccess(targetId ?? "", kind, id);
  const input = {
    kind,
    role: who.data?.role,
    spaceId: targetId,
    capabilities: target?.permissions,
    archived: target?.archived,
    resourceActions: resource.data?.allowed_actions,
  };
  return {
    can: (action: string) => builderPermission(input, action),
    isAdmin: who.data?.role === "admin",
    pending: who.isLoading || isLoading || (!!id && !!targetId && resource.isPending),
    error: resource.error,
  };
}
