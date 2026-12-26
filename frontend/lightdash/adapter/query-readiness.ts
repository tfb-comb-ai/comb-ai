import type { Explore } from "@lightdash/common";


export function queryDataReady(explore?: Pick<Explore, "customMeta">): boolean {
  return explore?.customMeta?.shuziQueryReady !== false;
}
