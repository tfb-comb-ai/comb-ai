import { translate } from "@/i18n/runtime";
import type { DatasetCollectionDraft } from "./contracts.gen";






export function datasetDefinitionDraft(
  value: unknown,
  current: DatasetCollectionDraft,
): DatasetCollectionDraft {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(translate("common:codeEditor.rootObject"));
  const candidate = value as Record<string, unknown>;
  if (candidate.id !== current.id)
    throw new Error(translate("common:codeEditor.datasetIdentityChanged"));
  return {
    ...candidate,
    space_id: current.space_id,
    folder_id: current.folder_id,
  } as unknown as DatasetCollectionDraft;
}
