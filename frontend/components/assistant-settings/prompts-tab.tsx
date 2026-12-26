"use client";

import { UserRef } from "@/components/user-ref";
import { Eye, RotateCcw } from "@/components/icons/animated";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { LastEvalHint } from "@/components/assistant-settings/last-eval-hint";
import { ModelInstructions } from "@/components/assistant-settings/model-instructions";
import { PromptEditor } from "@/components/assistant-settings/prompt-editor";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import {
  usePromptBuiltin,
  usePromptPreview,
  usePromptVersions,
  useRollbackTenantPrompt,
  useSaveTenantPrompt,
  useTenantPrompt,
} from "@/lib/assistant/config-hooks";
import { t } from "@/lib/assistant/text";
import { confirmDialog } from "@/lib/confirm";


export function PromptsTab() {
  const { locale: uiLocale } = useLocale();
  const tenant = useTenantPrompt();
  const versions = usePromptVersions();
  const builtin = usePromptBuiltin();
  const save = useSaveTenantPrompt();
  const rollback = useRollbackTenantPrompt();
  const [previewing, setPreviewing] = useState(false);
  const preview = usePromptPreview(previewing, uiLocale);
  if (tenant.isPending) return <Skeleton className="h-60 w-full" />;
  if (!tenant.data) return null;

  const doRollback = async (version: number) => {
    const ok = await confirmDialog({
      title: t.rollbackConfirmTitle(version),
      description: t.rollbackConfirmBody(),
      confirmLabel: t.rollbackAction(),
    });
    if (!ok) return;
    rollback.mutate(
      { version, note: t.rolledBackTo(version) },
      {
        onSuccess: () => toast.success(t.rolledBackTo(version)),
        onError: (e) => toast.error(e.message),
      },
    );
  };

  return (
    <div className="max-w-3xl space-y-4">
      <LastEvalHint />
      <Card>
        <Collapsible>
          <CardHeader>
            <CollapsibleTrigger className="text-left">
              <CardTitle>{t.builtinPrompt()}</CardTitle>
              <p className="text-muted-foreground text-sm font-normal">{t.builtinPromptHint()}</p>
            </CollapsibleTrigger>
          </CardHeader>
          <CollapsibleContent>
            <CardContent>
              <pre
                className="bg-muted/40 max-h-80 overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap"
                data-slot="builtin-prompt"
              >
                {builtin.data?.text}
              </pre>
            </CardContent>
          </CollapsibleContent>
        </Collapsible>
      </Card>

      <Card data-slot="project-notes">
        <CardHeader>
          <CardTitle>{t.projectNotes()}</CardTitle>
          <p className="text-muted-foreground text-sm">{t.projectNotesHint()}</p>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline" size="sm">
            <Link href="/code?file=AGENTS.md">{t.openProjectNotes()}</Link>
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.tenantPrompt()}</CardTitle>
          <p className="text-muted-foreground text-sm">{t.tenantPromptHint()}</p>
        </CardHeader>
        <CardContent className="space-y-3">
          <PromptEditor
            label={t.tenantPrompt()}
            example={t.promptExample()}
            state={tenant.data}
            requireNote
            saving={save.isPending}
            onSave={(body, note) =>
              save.mutate(
                { body, note },
                {
                  onSuccess: (saved) => toast.success(t.savedAsVersion(saved.version)),
                  onError: (e) => toast.error(e.message),
                },
              )
            }
          />
          <Button type="button" variant="outline" size="sm" onClick={() => setPreviewing(true)}>
            <Eye /> {t.viewEffectivePrompt()}
          </Button>
        </CardContent>
      </Card>

      <ModelInstructions />

      <Card>
        <CardHeader>
          <CardTitle>{t.versionHistory()}</CardTitle>
        </CardHeader>
        <CardContent>
          {versions.data && versions.data.length > 0 ? (
            <ul className="divide-y" data-slot="prompt-versions">
              {versions.data.map((v, index) => (
                <li key={v.version} className="space-y-1 py-2 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{t.versionN(v.version)}</span>
                    {index === 0 ? (
                      <span className="text-muted-foreground text-xs">{t.currentLabel()}</span>
                    ) : null}
                    <span className="text-muted-foreground text-xs">
                      <UserRef id={v.created_by} /> ·{" "}
                      {v.created_at ? new Date(v.created_at).toLocaleString(uiLocale) : ""}
                    </span>
                    <div className="flex-1" />
                    {index > 0 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={rollback.isPending}
                        onClick={() => void doRollback(v.version)}
                      >
                        <RotateCcw /> {t.rollbackToThis()}
                      </Button>
                    ) : null}
                  </div>
                  {v.note ? <p className="text-muted-foreground text-xs">{v.note}</p> : null}
                  <Collapsible>
                    <CollapsibleTrigger className="text-primary text-xs underline">
                      {t.viewText()}
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <pre className="bg-muted/40 mt-1 max-h-40 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap">
                        {v.body}
                      </pre>
                    </CollapsibleContent>
                  </Collapsible>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">{t.nothingSavedYet()}</p>
          )}
        </CardContent>
      </Card>

      <Dialog open={previewing} onOpenChange={setPreviewing}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t.effectivePromptPreview()}</DialogTitle>
            <DialogDescription>{t.effectivePromptHint()}</DialogDescription>
          </DialogHeader>
          <pre
            className="bg-muted/40 max-h-[60vh] overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap"
            data-slot="effective-prompt"
          >
            {preview.data?.text ?? ""}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}
