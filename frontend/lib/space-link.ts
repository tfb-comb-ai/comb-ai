








import { isSettingsPath } from "./settings-route";

export const SPACE_PARAM = "space";

type LinkSpace = { id: string; name: string; kind: string };


export function shareLinkUrl(origin: string, href: string, spaceId: string): string {
  const [pathname, query = ""] = href.split("?");
  const params = new URLSearchParams(query);
  params.set(SPACE_PARAM, spaceId);
  return `${origin}${pathname}?${params}`;
}


export function readLinkedSpace(search: string, pathname = ""): string | null {
  if (isSettingsPath(pathname)) return null;
  return new URLSearchParams(search).get(SPACE_PARAM) || null;
}


export function withoutSpaceParam(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete(SPACE_PARAM);
  const rest = params.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}

export type SpaceLinkDecision =
  | { kind: "none" }
  | { kind: "wait" }
  | { kind: "here" }
  | { kind: "switch"; space: LinkSpace }
  | { kind: "denied" };






export function decideSpaceLink(input: {
  linked: string | null;
  spaces: LinkSpace[];
  loading: boolean;
  currentId: string | undefined;
}): SpaceLinkDecision {
  const { linked, spaces, loading, currentId } = input;
  if (!linked) return { kind: "none" };
  if (loading) return { kind: "wait" };
  if (linked === currentId) return { kind: "here" };
  const space = spaces.find((s) => s.id === linked);
  return space ? { kind: "switch", space } : { kind: "denied" };
}






export async function findFileSpace<T extends { id: string }>(
  spaces: T[],
  currentId: string,
  read: (spaceId: string) => Promise<unknown>,
): Promise<T | null> {
  for (const space of spaces) {
    if (space.id === currentId) continue;
    try {
      await read(space.id);
      return space;
    } catch {

    }
  }
  return null;
}
