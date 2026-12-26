"use client";









import { useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet } from "lucide-react";

import { ConvertTableDialog, convertLocalFile } from "@/components/assistant/convert-table";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { t } from "@/lib/assistant/text";
import {
  defaultUse,
  splitSheets,
  wantsOnline,
  wantsTable,
  type SheetUse,
} from "@/lib/sheet-upload";


type Where = "chat" | "assets";

export function useSheetUpload(where: Where) {
  const client = useQueryClient();
  const [asking, setAsking] = useState<string[] | null>(null);
  const answer = useRef<((use: SheetUse | null) => void) | null>(null);
  const [queue, setQueue] = useState<{ id: number; file: File }[]>([]);
  const seq = useRef(0);

  const choose = (names: string[]) =>
    new Promise<SheetUse | null>((resolve) => {
      answer.current?.(null);
      answer.current = resolve;
      setAsking(names);
    });
  const settle = (use: SheetUse | null) => {
    answer.current?.(use);
    answer.current = null;
    setAsking(null);
  };





  const take = async (
    files: File[],
    handlers: { online: (files: File[]) => void; rest: (files: File[]) => void },
  ) => {
    const { sheets, rest } = splitSheets(files);
    if (rest.length) handlers.rest(rest);
    if (!sheets.length) return;
    const use = await choose(sheets.map((file) => file.name));
    if (!use) return;
    if (wantsOnline(use)) handlers.online(sheets);
    if (wantsTable(use))
      setQueue((prev) => [...prev, ...sheets.map((file) => ({ id: ++seq.current, file }))]);
  };

  const current = queue[0];
  const next = () => setQueue((prev) => prev.slice(1));
  const element: ReactNode = (
    <>
      {asking ? <UploadChoiceDialog names={asking} where={where} onDone={settle} /> : null}
      {current ? (
        <ConvertTableDialog
          key={current.id}
          fileName={current.file.name}
          load={() => Promise.resolve(current.file)}
          loadKey={String(current.id)}
          local
          onClose={next}
          onStart={(request) => {
            next();
            void convertLocalFile(current.file, request, () => {
              void client.invalidateQueries({ queryKey: ["datasets"] });
            });
          }}
        />
      ) : null}
    </>
  );
  return { take, element };
}

const OPTIONS: { use: SheetUse; label: () => string; hint: (where: Where) => string }[] = [
  {
    use: "online",
    label: t.sheetUseOnline,
    hint: (where) => (where === "chat" ? t.sheetUseOnlineChat() : t.sheetUseOnlineAssets()),
  },
  { use: "table", label: t.sheetUseTable, hint: () => t.sheetUseTableHint() },
  { use: "both", label: t.sheetUseBoth, hint: () => t.sheetUseBothHint() },
];

export function UploadChoiceDialog({
  names,
  where,
  onDone,
}: {
  names: string[];
  where: Where;
  onDone: (use: SheetUse | null) => void;
}) {
  useLocale();
  const [use, setUse] = useState<SheetUse>(() => defaultUse(names));
  return (
    <Dialog open onOpenChange={(open) => !open && onDone(null)}>
      <DialogContent className="sm:max-w-md" data-dialog="upload-choice">
        <DialogHeader>
          <DialogTitle>{t.sheetUseTitle()}</DialogTitle>
          <DialogDescription className="grid gap-0.5">
            {names.map((name, index) => (
              <span key={index} className="flex min-w-0 items-center gap-1.5">
                <FileSpreadsheet className="size-3.5 shrink-0" />
                <span className="truncate">{name}</span>
              </span>
            ))}
          </DialogDescription>
        </DialogHeader>
        <RadioGroup
          value={use}
          onValueChange={(value) => setUse(value as SheetUse)}
          className="gap-2"
        >
          {OPTIONS.map((option) => (
            <Label
              key={option.use}
              className="has-[[data-state=checked]]:border-primary flex items-start gap-2.5 rounded-md border p-2.5 font-normal"
              data-use={option.use}
            >
              <RadioGroupItem value={option.use} className="mt-0.5" />
              <span className="grid gap-0.5">
                <span className="text-sm font-medium">{option.label()}</span>
                <span className="text-muted-foreground text-xs">{option.hint(where)}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onDone(null)}>
            {translate("common:cancel")}
          </Button>
          <Button onClick={() => onDone(use)} data-slot="upload-choice-confirm">
            {t.sheetUseConfirm()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
