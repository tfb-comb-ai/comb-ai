"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { blankOffice, officeFromFile, syncFile } from "./api";
import { officeFormatOf, type OfficeFormat } from "./formats";
import { ot } from "./text";

export type NewOffice = { kind: "blank"; format: OfficeFormat } | { kind: "import"; file: File };






export function useNewOffice({
  spaceId,
  onOpened,
}: {
  spaceId: string | null | undefined;
  onOpened: (fileId: string) => void;
}) {
  const client = useQueryClient();
  return async (action: NewOffice): Promise<string | null> => {
    if (action.kind === "import" && !officeFormatOf(action.file.name)) {
      toast.error(ot.notOfficeAll(action.file.name));
      return null;
    }
    const pending = toast.loading(ot.openingOffice());
    const home = { spaceId: spaceId ?? null };
    try {
      const detail =
        action.kind === "blank"
          ? await blankOffice(home, action.format, {
              title:
                action.format === "xlsx"
                  ? ot.blankSheetName()
                  : action.format === "pptx"
                    ? ot.blankDeckName()
                    : action.format === "md"
                      ? ot.blankMdName()
                      : ot.blankDocName(),
              sheet: ot.firstSheet(),
              note: ot.blankNote(),
            })
          : await officeFromFile(
              home,
              { name: action.file.name, bytes: new Uint8Array(await action.file.arrayBuffer()) },
              {
                note: "",
                convertedNote: (from) => ot.convertedFrom(from),
                notText: ot.notText(),
              },
            );
      syncFile(client, detail);
      onOpened(detail.id);
      return detail.id;
    } catch (error) {

      const reason = error instanceof Error ? error.message : String(error);
      const name = action.kind === "import" ? `${action.file.name}：` : "";
      toast.error(ot.openOfficeFailed(`${name}${reason}`));
      return null;
    } finally {
      toast.dismiss(pending);
    }
  };
}
