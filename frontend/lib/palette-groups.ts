









import type { ComponentType } from "react";

export type PaletteGroupProps = { query: string; onGo: (href: string) => void };
export type PaletteGroup = {
  key: string;

  order: number;
  Group: ComponentType<PaletteGroupProps>;
};

const groups = new Map<string, PaletteGroup>();

export function registerPaletteGroup(group: PaletteGroup): void {
  groups.set(group.key, group);
}

export function paletteGroups(): PaletteGroup[] {
  return [...groups.values()].sort((a, b) => a.order - b.order);
}
