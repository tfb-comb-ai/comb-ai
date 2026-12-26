"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Alert, AlertDescription } from "@/components/ui/alert";
import type { CollectionTableCandidate, SemanticModelDraft } from "@/lib/contracts.gen";
import { missingBindings, splitUnpublished } from "@/lib/semantic-model";






export function MissingDatasets({
  draft,
  candidates,
  drafted,
}: {
  draft: SemanticModelDraft;
  candidates: CollectionTableCandidate[] | undefined;

  drafted: ReadonlySet<string>;
}) {
  useLocale();

  if (!candidates) return null;
  const all = [
    ...new Map(
      missingBindings(draft, candidates).map((m) => [`${m.collection_id}/${m.table_id}`, m]),
    ).values(),
  ];
  const { unpublished, missing } = splitUnpublished(all, drafted);
  if (!all.length) return null;
  return (
    <>
      {unpublished.length > 0 && (
        <Alert className="shrink-0 px-3 py-2">
          <AlertDescription className="flex flex-col gap-1.5 text-xs">
            <p>{translate("host:m_350800c3f4fc", { v0: unpublished.length })}</p>
            <ul className="text-muted-foreground list-disc pl-4">
              {unpublished.map((m) => (
                <li key={`${m.collection_id}/${m.table_id}`}>
                  {translate("host:m_bc51fb4e2e35")} <code>{m.collection_id}</code>{" "}
                  {translate("host:m_f46ff64a019c")} <code>{m.table_id}</code>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground">{translate("host:m_91831e112ef5")}</p>
          </AlertDescription>
        </Alert>
      )}
      {missing.length > 0 && (
        <Alert className="shrink-0 px-3 py-2">
          <AlertDescription className="flex flex-col gap-1.5 text-xs">
            <p className="text-destructive">
              {translate("host:m_cc4835aa7c9b")}
              {missing.length} {translate("host:m_09635082f28f")}
            </p>
            <ul className="text-muted-foreground list-disc pl-4">
              {missing.map((m) => (
                <li key={`${m.collection_id}/${m.table_id}`}>
                  {" "}
                  {translate("host:m_bc51fb4e2e35")} <code>{m.collection_id}</code>{" "}
                  {translate("host:m_f46ff64a019c")} <code>{m.table_id}</code>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground">
              {translate("common:codeRepo.modelEditor.datasetMissingHint")}
            </p>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
