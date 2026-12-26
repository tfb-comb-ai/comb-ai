





import { Chunk, unifiedMergeView } from "@codemirror/merge";
import { Text, type Extension } from "@codemirror/state";

import { dumpDefinitionCode } from "./definition-code";


export type DiffMode = "off" | "live" | "saved";


export function definitionYaml(definition: unknown): string {
  if (definition === undefined) return "";
  if (definition !== null && typeof definition === "object") {
    try {
      return dumpDefinitionCode(definition, "yaml");
    } catch {

    }
  }
  try {
    return JSON.stringify(definition) ?? "";
  } catch {
    return "";
  }
}

const lines = (text: string) => Text.of(text.split("\n"));





export function inlineDiff(baseline: string | null): Extension {
  return baseline === null
    ? []
    : unifiedMergeView({
        original: baseline,
        mergeControls: false,
        gutter: true,
        highlightChanges: true,
      });
}


export function changedChunks(original: string, modified: string): number {
  if (original === modified) return 0;
  return Chunk.build(lines(original), lines(modified)).length;
}

export type WholeDiff = { original: string; modified: string; chunks: number };


export function textsDiff(original: string, modified: string): WholeDiff {
  return { original, modified, chunks: changedChunks(original, modified) };
}


export function textDiff(before: unknown, after: unknown): WholeDiff {
  return textsDiff(definitionYaml(before), definitionYaml(after));
}
