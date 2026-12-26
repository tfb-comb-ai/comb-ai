






export function inSpace(owner: string | null | undefined, current: string | undefined): boolean {
  return !owner || !current || owner === current;
}
