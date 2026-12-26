"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { assistantSessions } from "@/lib/assistant/hooks";

import { officeFromFile, syncFile } from "./api";
import { officeFormatOf } from "./formats";
import { ot } from "./text";


export const editableOnline = (name: string) => officeFormatOf(name) !== null;






export function useOpenOfficeAttachment() {
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const open = async (
    sessionId: string,
    attachment: { id: string; name: string },
    onOpened: (artifactId: string) => void,
  ) => {
    if (busy) return;
    setBusy(attachment.id);
    const pending = toast.loading(ot.openingOffice());
    try {
      const blob = await assistantSessions.attachmentRaw(sessionId, attachment.id);
      const detail = await officeFromFile(
        { spaceId: null, sessionId },
        { name: attachment.name, bytes: new Uint8Array(await blob.arrayBuffer()) },
        {
          attachmentId: attachment.id,
          note: ot.fromAttachment(attachment.name),
          convertedNote: (from) =>
            `${ot.fromAttachment(attachment.name)} · ${ot.convertedFrom(from)}`,
          notText: ot.notText(),
        },
      );
      syncFile(client, detail);
      onOpened(detail.id);
    } catch (error) {
      toast.error(ot.openOfficeFailed(error instanceof Error ? error.message : String(error)));
    } finally {
      toast.dismiss(pending);
      setBusy(null);
    }
  };
  return { open, busy };
}
