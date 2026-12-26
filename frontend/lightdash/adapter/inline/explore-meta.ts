


import type { SemanticModelMetadata } from "@/lib/contracts.gen";
import type { Locale } from "@/i18n/config";
import type { Backend } from "../api/backend";
import { toCubeExplore, type CubeExplore } from "../cube/explore";

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; target: Promise<CubeExplore> }>();

export function loadTarget(
  backend: Backend,
  owner: string,
  modelId: string,
  view: string,
  locale: Locale,
): Promise<CubeExplore> {
  const key = `${owner}|${locale}|${modelId}|${view}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.target;
  const target = backend
    .get<SemanticModelMetadata>(`/schema?${new URLSearchParams({ model_id: modelId, view })}`)
    .then((meta) => {
      const member = meta.members.find((m) => m.name === view);
      if (!member) throw new Error(`模型 ${modelId} 里没有视图 ${view}，或你没有权限访问`);
      return toCubeExplore(meta, member, locale);
    })
    .catch((error: unknown) => {
      cache.delete(key);
      throw error;
    });
  cache.set(key, { at: Date.now(), target });
  return target;
}


export const clearTargetCache = () => cache.clear();
