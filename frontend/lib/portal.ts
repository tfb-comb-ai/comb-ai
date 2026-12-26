





import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api";
import type {
  PortalAudienceCheck,
  PortalForest,
  PortalHome,
  PortalItemView,
  PortalNode,
  PortalSearch,
  PortalTree,
} from "@/lib/contracts.gen";
import { useSpace } from "@/components/space-provider";
import { useSpaceIdentity } from "@/lib/space-hooks";

export type { PortalHit, PortalNode, PortalTree } from "@/lib/contracts.gen";
export type Audience = NonNullable<PortalNode["audience"]>;
export const MAX_PINS = 5;
export const MAX_DEPTH = 3;

export const portalKey = (identity: string | undefined, ...rest: unknown[]) => [
  "portal",
  identity,
  ...rest,
];

const spaceBase = (spaceId: string) => `/spaces/${encodeURIComponent(spaceId)}/portal`;


const scope = (space: string | undefined, query = "") =>
  [query, space && `space_id=${encodeURIComponent(space)}`].filter(Boolean).join("&");
const withScope = (path: string, space: string | undefined, query = "") => {
  const qs = scope(space, query);
  return qs ? `${path}?${qs}` : path;
};

export function useForest() {
  const { actor } = useSpaceIdentity();
  const space = useSpace().current?.id;
  return useQuery({
    queryKey: portalKey(actor, "forest", space),
    queryFn: ({ signal }) => api.get<PortalForest>(withScope("/portal/tree", space), signal),
    enabled: !!actor && !!space,
  });
}

export function usePortalHome() {
  const { actor } = useSpaceIdentity();
  const space = useSpace().current?.id;
  return useQuery({
    queryKey: portalKey(actor, "home", space),
    queryFn: ({ signal }) => api.get<PortalHome>(withScope("/portal/home", space), signal),
    enabled: !!actor && !!space,
  });
}

export function usePortalSearch(q: string, enabled = true) {
  const { actor } = useSpaceIdentity();
  const space = useSpace().current?.id;
  return useQuery({
    queryKey: portalKey(actor, "search", space, q),
    queryFn: ({ signal }) =>
      api.get<PortalSearch>(
        withScope("/portal/search", space, `q=${encodeURIComponent(q)}`),
        signal,
      ),
    enabled: !!actor && !!space && enabled,
    staleTime: 10_000,
  });
}

export function usePortalItem(id: string | null) {
  const { actor } = useSpaceIdentity();
  return useQuery({
    queryKey: portalKey(actor, "item", id),
    queryFn: ({ signal }) =>
      api.get<PortalItemView>(`/portal/items/${encodeURIComponent(id!)}`, signal),
    enabled: !!actor && !!id,
    retry: false,
  });
}


export function useMaintainTree(spaceId: string | undefined) {
  const { actor } = useSpaceIdentity();
  return useQuery({
    queryKey: portalKey(actor, "maintain", spaceId),
    queryFn: ({ signal }) => api.get<PortalTree>(`${spaceBase(spaceId!)}?all=1`, signal),
    enabled: !!actor && !!spaceId,
  });
}


export function useInvalidatePortal() {
  const cache = useQueryClient();
  return () => cache.invalidateQueries({ queryKey: ["portal"] });
}

export const portalApi = {
  create: (spaceId: string, body: Record<string, unknown>) =>
    api.post<PortalNode | PortalAudienceCheck>(`${spaceBase(spaceId)}/nodes`, body),
  patch: (spaceId: string, id: string, body: Record<string, unknown>) =>
    api.request<PortalNode>(`${spaceBase(spaceId)}/nodes/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body,
    }),
  move: (spaceId: string, id: string, body: Record<string, unknown>) =>
    api.post<PortalNode>(`${spaceBase(spaceId)}/nodes/${encodeURIComponent(id)}/move`, body),
  remove: (spaceId: string, id: string) =>
    api.delete<void>(`${spaceBase(spaceId)}/nodes/${encodeURIComponent(id)}`),
  check: (spaceId: string, body: Record<string, unknown>) =>
    api.post<PortalAudienceCheck>(`${spaceBase(spaceId)}/audience-check`, body),
  fromFolders: (spaceId: string, folderIds: string[], parentId: string | null) =>
    api.post<PortalTree>(`${spaceBase(spaceId)}/from-folders`, {
      folder_ids: folderIds,
      parent_id: parentId,
    }),
  mark: (id: string, body: { favorite?: boolean; pinned?: boolean }) =>
    api.put<PortalNode>(`/portal/marks/${encodeURIComponent(id)}`, body),
};

export function useMark() {
  const invalidate = useInvalidatePortal();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; favorite?: boolean; pinned?: boolean }) =>
      portalApi.mark(id, body),
    onSuccess: () => void invalidate(),
  });
}



export type TreeNode = PortalNode & { children: TreeNode[]; depth: number };


export function buildTree(nodes: readonly PortalNode[]): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  for (const node of nodes) byId.set(node.id, { ...node, children: [], depth: 0 });
  const roots: TreeNode[] = [];
  for (const node of byId.values()) {
    const parent = node.parent_id ? byId.get(node.parent_id) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  const sort = (list: TreeNode[], depth: number) => {
    list.sort((a, b) => a.position - b.position);
    for (const node of list) {
      node.depth = depth;
      sort(node.children, depth + 1);
    }
  };
  sort(roots, 1);
  return roots;
}


export function countItems(node: TreeNode): number {
  return node.kind === "item" ? 1 : node.children.reduce((sum, c) => sum + countItems(c), 0);
}


export function stepSibling(
  siblings: readonly Pick<PortalNode, "id">[],
  current: string,
  step: 1 | -1,
): string | null {
  if (siblings.length < 2) return null;
  const index = siblings.findIndex((s) => s.id === current);
  if (index < 0) return siblings[0].id;
  return siblings[(index + step + siblings.length) % siblings.length].id;
}



export function planMove(
  nodes: readonly PortalNode[],
  id: string,
  parentId: string | null,
  position: number,
): { parent_id: string | null; position: number; expected_revision: number } | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const node = byId.get(id);
  if (!node) return null;
  if (node.kind === "item" && parentId === null) return null;
  if (parentId !== null && byId.get(parentId)?.kind !== "section") return null;
  for (let p = parentId; p; p = byId.get(p)?.parent_id ?? null) if (p === id) return null;
  if (node.kind === "section") {
    const depthOf = (pid: string | null): number =>
      pid ? 1 + depthOf(byId.get(pid)?.parent_id ?? null) : 0;
    const height = (n: PortalNode): number =>
      1 +
      Math.max(0, ...nodes.filter((c) => c.parent_id === n.id && c.kind === "section").map(height));
    if (depthOf(parentId) + height(node) > MAX_DEPTH) return null;
  }

  const siblings = nodes
    .filter((n) => n.parent_id === parentId)
    .sort((a, b) => a.position - b.position);
  const from = siblings.findIndex((n) => n.id === id);
  const target = from >= 0 && from < position ? position - 1 : position;
  if (node.parent_id === parentId && node.position === target) return null;
  return { parent_id: parentId, position: target, expected_revision: node.revision };
}


export const itemHref = (id: string) => `/reports/view?item=${encodeURIComponent(id)}`;


export const crumb = (spaceName: string, path: readonly string[]) =>
  [spaceName, ...path].filter(Boolean).join(" / ");
