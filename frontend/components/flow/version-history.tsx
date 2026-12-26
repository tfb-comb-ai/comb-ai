"use client";
import { useSpaceCard } from "@/components/space-provider";
import { UserRef } from "@/components/user-ref";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { VersionSwitcherPopover, type VersionRow } from "@/components/version-switcher";
import { NODE_META } from "@/lib/flow-types";
import { formatInstant } from "@/lib/format";
import { useWorkflowVersions } from "@/lib/hooks";

interface Props {
  workflowId: string;

  spaceId?: string | null;
  publishedVersion: number | null | undefined;
  trigger: React.ReactNode;
}






export function VersionHistory({ workflowId, spaceId, publishedVersion, trigger }: Props) {
  const { locale: uiLocale } = useLocale();
  const card = useSpaceCard(spaceId);

  const [previewVersion, setPreviewVersion] = useState<number | null>(null);

  const [everOpened, setEverOpened] = useState(false);
  const versions = useWorkflowVersions(everOpened ? workflowId : null);

  const rows: VersionRow[] = (versions.data ?? [])
    .filter((v) => v.version !== 0)
    .map((v) => ({
      id: String(v.version),
      label: translate("host:m_9617fab4bacd", { v0: v.version }),
      time: formatInstant(v.created_at),
      isCurrent: v.version === publishedVersion,
    }));
  const preview = (versions.data ?? []).find((v) => v.version === previewVersion);

  return (
    <>
      <VersionSwitcherPopover
        trigger={trigger}
        rows={rows}
        onSelect={(id) => setPreviewVersion(Number(id))}
        onOpenChange={(open) => open && setEverOpened(true)}
      />
      <Dialog open={previewVersion !== null} onOpenChange={(v) => !v && setPreviewVersion(null)}>
        <DialogContent>
          {preview && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {translate("host:m_b0ded173739e")}
                  {preview.version}
                </DialogTitle>
                <DialogDescription>
                  {formatInstant(preview.created_at)}
                  {preview.actor_id ? (
                    <>
                      {" · "}
                      <UserRef id={preview.actor_id} {...card} />
                    </>
                  ) : null}
                  {preview.note ? ` · ${preview.note}` : ""}
                </DialogDescription>
              </DialogHeader>
              <div className="max-h-72 space-y-1 overflow-y-auto text-sm">
                {(preview.nodes ?? []).length === 0 ? (
                  <p className="text-muted-foreground">{translate("host:m_2d3f4c05c687")}</p>
                ) : (
                  (preview.nodes ?? []).map((node, index) => (
                    <div key={index} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {localizedRecordField(node, "label", uiLocale)}
                      </span>
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {NODE_META[node.kind]?.label ?? node.kind}
                      </span>
                    </div>
                  ))
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setPreviewVersion(null)}>
                  {" "}
                  {translate("host:m_3fd47edce45b")}{" "}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
