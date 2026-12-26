




import { api } from "../api";
import type { ArtifactDetail, ChatContextItem } from "../assistant.gen";
import type { NativeQueryRequest } from "../contracts.gen";
import type { PickedElement } from "../data-app";
import { dock } from "./dock-store";


export const MAX_PAGE_CHARS = 100_000;


export type PageSource = { spaceId: string; code: string; name: string; html: string };


export type PageRequest = {
  page: PageSource;
  items: PickedElement[];
  text: string;
  mode: "send" | "add";

  query?: NativeQueryRequest;
};


export function pageBlock(html: string, multiFile: boolean): "multi" | "long" | "empty" | null {
  if (multiFile) return "multi";
  if (!html) return "empty";
  return html.length > MAX_PAGE_CHARS ? "long" : null;
}

type ReadResource = (
  spaceId: string,
  change: string | null,
  kind: "dataapp",
  code: string,
) => Promise<{ files?: unknown; definition?: unknown } | null>;






export async function pageForCopy(
  page: Omit<PageSource, "html">,
  ref: string | null,
  read: ReadResource,
): Promise<{ page: PageSource } | { block: "multi" | "long" | "missing" }> {
  const current = await read(page.spaceId, ref, "dataapp", page.code);
  if (!current) return { block: "missing" };
  const html =
    (current.definition as { config?: { html?: string } } | null | undefined)?.config?.html ?? "";
  const files = Object.keys((current.files as Record<string, string> | undefined) ?? {});

  const block = pageBlock(
    html,
    files.some((name) => name !== "dataapp.yaml" && name !== "index.html"),
  );
  if (block) return { block: block === "empty" ? "missing" : block };
  return { page: { ...page, html } };
}


export function copyOf(
  artifacts: { id: string; origin?: { kind: string; code: string } | null }[] | undefined,
  code: string,
): string | undefined {
  return artifacts?.find((a) => a.origin?.kind === "dataapp" && a.origin.code === code)?.id;
}


export const importPage = (sessionId: string, page: PageSource): Promise<ArtifactDetail> =>
  api.post<ArtifactDetail>(`/assistant/sessions/${sessionId}/artifacts/import`, {
    title: page.name.slice(0, 200) || page.code,
    html: page.html,
    origin: {
      space_id: page.spaceId,
      kind: "dataapp",
      code: page.code,
      name: page.name.slice(0, 200) || page.code,
    },
  });


export const requestChange = (item: ChatContextItem, request: PageRequest): void =>
  dock.ask({ item, suggestions: [], page: request });
