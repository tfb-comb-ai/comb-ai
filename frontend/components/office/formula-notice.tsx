"use client";

import { useState } from "react";

import type { FormulaInfo } from "@/components/office/editor-types";
import { Button } from "@/components/ui/button";
import { ot } from "@/lib/office/text";






export function FormulaNotice({ info }: { info: FormulaInfo }) {
  const [external, setExternal] = useState<"ask" | "explained" | "dismissed">("ask");
  const reasons = info.reasons
    .slice(0, 3)
    .map((r) =>
      r.kind === "external"
        ? ot.reasonExternal(r.name)
        : r.kind === "table"
          ? ot.reasonTable(r.name)
          : ot.reasonFunction(r.name),
    )
    .join("、");
  const ext = info.external;
  const sources = ext
    ? [
        ...ext.workbooks.map((w) => ot.externalWorkbook(w)),
        ...(ext.connections.length ? [ot.externalQueries(ext.connections.length)] : []),
      ].join("、")
    : "";
  const showExternal = Boolean(ext) && external !== "dismissed";
  if (!showExternal && !info.unsupported && !info.kept && !info.cell) return null;
  const cellNote = info.cell
    ? info.cell.why === "kept"
      ? ot.cellKept(info.cell.ref)
      : ot.cellUnsupported(info.cell.ref, info.cell.names.join("、"))
    : "";
  const externalNote = showExternal
    ? external === "explained"
      ? ot.externalCannotUpdate()
      : ot.externalData(sources)
    : "";
  const unsupportedNote = info.unsupported ? ot.formulasUnsupported(info.unsupported, reasons) : "";
  const keptNote = info.kept ? ot.formulasKept(info.kept) : "";

  const full = [cellNote, externalNote, unsupportedNote, keptNote].filter(Boolean).join("\n");
  return (
    <div
      className="flex items-center gap-2 border-b bg-sky-50 px-3 py-0.5 text-xs text-sky-950 dark:bg-sky-950/40 dark:text-sky-100"
      data-slot="office-formulas"
      data-unsupported={info.unsupported}
      data-kept={info.kept}
    >
      <p className="min-w-0 flex-1 truncate" title={full}>
        {cellNote ? (
          <span className="mr-2 font-medium" data-slot="office-cell-note">
            {cellNote}
          </span>
        ) : null}
        {externalNote ? (
          <span className="mr-2" data-slot="office-external">
            {externalNote}
          </span>
        ) : null}
        {unsupportedNote ? <span className="mr-2">{unsupportedNote}</span> : null}
        {keptNote ? <span data-slot="office-kept">{keptNote}</span> : null}
      </p>
      {showExternal && external === "ask" ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="shrink-0"
          data-action="office-external-update"
          onClick={() => setExternal("explained")}
        >
          {ot.update()}
        </Button>
      ) : null}
      {showExternal ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="shrink-0"
          data-action="office-external-skip"
          onClick={() => setExternal("dismissed")}
        >
          {ot.dontUpdate()}
        </Button>
      ) : null}
    </div>
  );
}
