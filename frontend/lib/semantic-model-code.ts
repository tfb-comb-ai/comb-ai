import { sameFiles } from "./open-file-sync";
import { ApiError, api } from "./api";
import { codeApi } from "./code-repo";
import { saveResource } from "./code-change";
import { sameDefinition } from "./code-stash";
import type {
  CodePreviewModel,
  CodePreviewQuery,
  CodeResourceDocument,
  CodeRowCoverage,
  CompiledQuery,
  NativeQueryResult,
  SemanticModelDraft,
  SpacePerson,
} from "./contracts.gen";










export const draftOf = (document: CodeResourceDocument): SemanticModelDraft | null =>
  document.definition
    ? {
        ...(document.definition as unknown as SemanticModelDraft),
        timezone: (document.definition.timezone as string | undefined) ?? "UTC",
      }
    : null;






export const stashDiffers = (stashed: unknown, document: CodeResourceDocument) =>
  !sameDefinition(
    draftOf({ ...document, definition: stashed as CodeResourceDocument["definition"] }),
    draftOf(document),
  );


export const saveModel = (
  spaceId: string,
  change: string,
  draft: SemanticModelDraft,
  base: Record<string, string>,
) => saveResource(spaceId, change, "model", draft.id, { definition: { ...draft }, base });

export const isConflict = (error: unknown) => error instanceof ApiError && error.status === 409;






export const shouldAdopt = (
  current: Record<string, string>,
  incoming: Record<string, string>,
  blocked: boolean,
) => !blocked && !sameFiles(current, incoming);




export const previewKey = (change: string, base: Record<string, string>) =>
  `${change}\n${JSON.stringify(Object.entries(base).sort(([a], [b]) => a.localeCompare(b)))}`;


export const previewBase = (spaceId: string, change: string) =>
  codeApi(spaceId, `/changes/${encodeURIComponent(change)}/preview`);

const previewPath = (spaceId: string, change: string, suffix: string) =>
  `${previewBase(spaceId, change)}/${suffix}`;


export const previewModel = (spaceId: string, change: string, code: string, trial?: string) =>
  api.post<CodePreviewModel>(
    previewPath(spaceId, change, `models/${encodeURIComponent(code)}`) +

      (trial ? `?trial=${encodeURIComponent(trial)}` : ""),
  );






export const rowCoverage = (spaceId: string, change: string, code: string, view: string) =>
  api.post<CodeRowCoverage>(
    previewPath(spaceId, change, `models/${encodeURIComponent(code)}/row-coverage`) +
      `?view=${encodeURIComponent(view)}`,
  );


export const trialView = (cube: string) => `trial__${cube}`.slice(0, 128);


export const previewQuery = (spaceId: string, change: string, body: CodePreviewQuery) =>
  api.post<NativeQueryResult>(previewPath(spaceId, change, "query"), body);





export const viewAsPeople = (spaceId: string, q = "", signal?: AbortSignal) =>
  api.get<SpacePerson[]>(
    codeApi(spaceId, `/preview/view-as-people?q=${encodeURIComponent(q)}`),
    signal,
  );


export const previewSql = (spaceId: string, change: string, body: CodePreviewQuery) =>
  api.post<CompiledQuery>(previewPath(spaceId, change, "sql"), body);






export function restoreGate(state: {
  saving: boolean;
  codeDirty: boolean;
  dirty: boolean;
}): "busy" | "code" | "confirm" | "load" {
  if (state.saving) return "busy";
  if (state.codeDirty) return "code";
  return state.dirty ? "confirm" : "load";
}
