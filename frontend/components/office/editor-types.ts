






import type { Ref } from "react";

import type { OfficeSelection } from "@/lib/office/ai/selection";
import type { ExternalData } from "@/lib/office/external-data";
import type { OfficeFormat, SavedAs } from "@/lib/office/formats";
import type { FormulaScan } from "@/lib/office/formula-guard";


export interface FidelityReport {
  readonly dropped: readonly FidelityItem[];
  readonly warnings: readonly FidelityItem[];
}
export interface FidelityItem {
  readonly feature: string;
  readonly where?: string;
  readonly count?: number;
}

export interface SaveOutput {
  bytes: Uint8Array;
  savedAs: SavedAs;
  report: FidelityReport;
}

export type OfficeShow = {
  action: "select" | "scroll_to";
  target: { range?: string; paragraph?: number; slide?: string; element?: string };
};


export type CraftCommand = { command: string; params: Record<string, unknown> };


export interface FormulaInfo {

  unsupported: number;
  reasons: FormulaScan["reasons"];

  kept: number;

  external: ExternalData | null;

  cell: { ref: string; why: "unsupported" | "kept"; names: string[] } | null;
}

export interface OfficeEditorHandle {

  save(): Promise<SaveOutput>;

  edit?(): Promise<void>;

  printHtml?(title: string): string;

  csv?(): string | null;

  selection?(): OfficeSelection | null | Promise<OfficeSelection | null>;




  show?(command: OfficeShow): void | Promise<void>;




  run?(commands: CraftCommand[]): Promise<void>;

  screenshot?(): Promise<string | null>;
}

export interface OfficeEditorProps {
  format: OfficeFormat;

  bytes: Uint8Array | null;





  revision?: string;
  name: string;

  readOnly: boolean;

  locale: string;

  onChange: () => void;

  onReady: (report: FidelityReport) => void;

  onQuick?: (state: "view" | "loading" | null) => void;

  onFormulas?: (info: FormulaInfo) => void;
  onError: (error: Error) => void;
  handle: Ref<OfficeEditorHandle | null>;
}
