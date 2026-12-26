


import type { CodePreviewModel, PublishedSemanticModel } from "@/lib/contracts.gen";

export type PreviewSource = {

  model: PublishedSemanticModel;

  path: string;
  artifactId: string;


  viewAs?: string;
};

export const PREVIEW_PREFIX = "draft~";


export const previewExploreName = (modelId: string, view: string) =>
  `${PREVIEW_PREFIX}${modelId}__${view}`;

export const isPreviewExplore = (name: string | undefined) => !!name?.startsWith(PREVIEW_PREFIX);


export function previewSource(
  preview: CodePreviewModel,
  options: { name: string; path: string; spaceId: string; viewAs?: string },
): PreviewSource {
  return {
    model: {
      id: preview.model,
      name: options.name,
      semantic_revision: "",
      views: preview.views,
      release_id: "",
      artifact_id: preview.artifact_id,
      members: preview.members,
      timezone: preview.timezone,
      space_id: options.spaceId,
    },
    path: options.path,
    artifactId: preview.artifact_id,
    ...(options.viewAs ? { viewAs: options.viewAs } : {}),
  };
}
