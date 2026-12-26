import { shareLinkUrl } from "@/lib/space-link";
import { toHostUrl } from "./shell/routing";










export function shareLinkFor(path: string, origin: string): string | null {
  const space = path.match(/^\/projects\/([^/]+)\/(?:saved|dashboards)\/[^/?]+/)?.[1];
  const href = space ? toHostUrl(path) : null;
  return space && href ? shareLinkUrl(origin, href, decodeURIComponent(space)) : null;
}
