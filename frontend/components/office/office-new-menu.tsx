"use client";

import { FileCode2, FileSpreadsheet, FileText, FileUp, Presentation, Upload } from "lucide-react";
import { useRef } from "react";

import { Plus } from "@/components/icons/animated";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLocale } from "@/i18n/provider";
import type { NewOffice } from "@/lib/office/use-new-office";
import { ot } from "@/lib/office/text";
import { st } from "@/lib/studio/text";

const ACCEPT = ".xlsx,.xlsm,.docx,.pptx,.md,.markdown,.csv,.tsv,.ods,.xls";


export function OfficeNewMenu({
  onUpload,
  onOffice,
}: {
  onUpload: () => void;
  onOffice: (action: NewOffice) => void;
}) {
  useLocale();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={ot.newMenu()}
            title={ot.newMenu()}
            data-slot="studio-new"
          >
            <Plus />
          </Button>
        </DropdownMenuTrigger>


        <DropdownMenuContent align="end" onCloseAutoFocus={(event) => event.preventDefault()}>
          <DropdownMenuItem onSelect={onUpload}>
            <Upload /> {st.uploadFile()}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-action="office-new-xlsx"
            onSelect={() => onOffice({ kind: "blank", format: "xlsx" })}
          >
            <FileSpreadsheet /> {ot.newSheet()}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-action="office-new-docx"
            onSelect={() => onOffice({ kind: "blank", format: "docx" })}
          >
            <FileText /> {ot.newDoc()}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-action="office-new-pptx"
            onSelect={() => onOffice({ kind: "blank", format: "pptx" })}
          >
            <Presentation /> {ot.newDeck()}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-action="office-new-md"
            onSelect={() => onOffice({ kind: "blank", format: "md" })}
          >
            <FileCode2 /> {ot.newMarkdown()}
          </DropdownMenuItem>
          <DropdownMenuItem data-action="office-import" onSelect={() => input.current?.click()}>
            <FileUp /> {ot.importOfficeAll()}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        data-slot="office-import-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onOffice({ kind: "import", file });
        }}
      />
    </>
  );
}
