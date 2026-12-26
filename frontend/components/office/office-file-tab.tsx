"use client";

import { Button } from "@/components/ui/button";
import { OfficePane } from "@/components/office/office-pane";
import { useFile } from "@/lib/assistant/hooks";
import { t } from "@/lib/assistant/text";
import { ot } from "@/lib/office/text";






export function OfficeFileTab({
  fileId,
  sessionId,
  onClose,
  onOpenFile,
}: {
  fileId: string;
  sessionId: string | null;
  onClose: () => void;

  onOpenFile: (id: string) => void;
}) {
  const file = useFile(fileId);
  if (file.data)
    return (
      <OfficePane
        sessionId={sessionId}
        artifact={file.data}
        admin={false}
        onClose={onClose}
        onOpenArtifact={onOpenFile}
      />
    );
  if (file.isPending) return null;
  return (
    <div
      className="text-muted-foreground flex h-full flex-col items-center justify-center gap-3 p-6 text-sm"
      data-slot="office-file-gone"
    >
      <p>{ot.fileDeleted()}</p>
      <Button type="button" variant="outline" size="sm" onClick={onClose}>
        {t.close()}
      </Button>
    </div>
  );
}
