"use client";











import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { ApplyDialog } from "@/components/code/apply-dialog";
import { ApplyProgress } from "@/components/code/apply-progress";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { api } from "@/lib/api";
import { fetchResource } from "@/lib/code-change";
import { codeApi } from "@/lib/code-repo";
import type { CodeApplyItem, CodeApplyRecord, CodeCopySource } from "@/lib/contracts.gen";
import { copyText as t } from "@/lib/copy-text";
import { mapBindingsBack, replaceItem, splitInstance, type Binding } from "@/lib/copy-replace";
import { modelApplyText } from "@/lib/model-apply-text";


async function copiedTogether(
  spaceId: string,
  definition: Record<string, unknown>,
  applyId: string,
): Promise<Record<string, string>> {
  const bindings = (definition.bindings ?? {}) as Record<string, Binding>;
  const codes = [
    ...new Set(
      Object.values(bindings)
        .map((b) => b?.collection_id)
        .filter((id): id is string => !!id)
        .map((id) => splitInstance(id).code),
    ),
  ];
  const back: Record<string, string> = {};
  for (const code of codes) {
    const source = await api.get<CodeCopySource | null>(
      codeApi(spaceId, `/resources/dataset/${encodeURIComponent(code)}/copy-source`),
    );
    if (source && source.apply_id === applyId) back[code] = source.source_code;
  }
  return back;
}

export function CopyBanner({
  spaceId,
  kind,
  code,
}: {
  spaceId: string;
  kind: "model" | "dataset";
  code: string;
}) {
  useLocale();
  const source = useQuery({
    queryKey: ["code", "copy-source", spaceId, kind, code],
    queryFn: ({ signal }) =>
      api.get<CodeCopySource | null>(
        codeApi(spaceId, `/resources/${kind}/${encodeURIComponent(code)}/copy-source`),
        signal,
      ),
    enabled: !!spaceId && !!code,
    retry: false,
  });
  const [item, setItem] = useState<{ item: CodeApplyItem; name: string } | null>(null);
  const [record, setRecord] = useState<CodeApplyRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const origin = source.data;


  if (!origin?.source_code) return null;

  async function prepare(action: "replace" | "delete") {
    if (!origin) return;
    setBusy(true);
    try {
      const copy = await fetchResource(spaceId, null, kind, code);
      if (!copy) throw new Error(code);
      if (action === "delete") {
        setItem({
          item: { kind, code, op: "delete", base: copy.files } as CodeApplyItem,
          name: code,
        });
        return;
      }
      const original = await fetchResource(spaceId, null, kind, origin.source_code);
      if (!original) throw new Error(origin.source_code);
      const originalName = (original.definition as { name?: string } | null)?.name;
      let definition = copy.definition as Record<string, unknown>;
      if (kind === "model")
        definition = mapBindingsBack(
          definition,
          await copiedTogether(spaceId, definition, origin.apply_id),
        );
      setItem({
        item: replaceItem(kind, origin.source_code, definition, originalName, original.files),
        name: originalName || origin.source_code,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Alert data-testid="copy-banner">
      <AlertDescription className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{t.copiedFrom(origin.source_code)}</span>
        <span className="text-muted-foreground text-xs">{t.bannerHint()}</span>
        <span className="ml-auto flex gap-2">
          <Button
            size="xs"
            onClick={() => void prepare("replace")}
            disabled={busy}
            data-testid="copy-replace"
          >
            {t.replace()}
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => void prepare("delete")}
            disabled={busy}
            data-testid="copy-delete"
          >
            {t.deleteCopy()}
          </Button>
        </span>
        {record && <ApplyProgress spaceId={spaceId} record={record} onDone={() => undefined} />}
      </AlertDescription>
      {item && (
        <ApplyDialog
          spaceId={spaceId}
          name={item.name}
          item={item.item}
          onClose={() => setItem(null)}
          onQueued={(queued) => {
            setItem(null);
            setRecord(queued);
            toast.success(modelApplyText.queued());
          }}
        />
      )}
    </Alert>
  );
}
