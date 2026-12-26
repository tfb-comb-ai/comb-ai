"use client";









import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useLocale } from "@/i18n/provider";
import { followReportRenames } from "@/lightdash/adapter";
import { api } from "@/lib/api";
import { ApplyCancelled, applyText, runApply, runRequest } from "@/lib/apply-flow";
import { readRef, saveMode } from "@/lib/code-apply";
import {
  draftPath,
  fetchResource,
  invalidateSpaceReports,
  resourcePath,
  useApplyStateIn,
  type CodeResourceKind,
} from "@/lib/code-change";
import { definitionYaml } from "@/lib/code-diff";
import type {
  CodeApplyItem,
  CodeDraft,
  CodeProblem,
  PublishedSemanticModel,
} from "@/lib/contracts.gen";
import {
  exploreParts,
  fieldOptions,
  findModel,
  fixRename,
  previewFix,
  sameReferences,
  type FixPreview,
} from "@/lib/problem-fix";
import { fixText as t } from "@/lib/problem-fix-text";

const CodeDiff = dynamic(() => import("@/components/code/code-editor").then((m) => m.CodeDiff), {
  ssr: false,
});

export function FixDialog({
  spaceId,
  problem,
  problems,
  onClose,
}: {
  spaceId: string;
  problem: CodeProblem;

  problems: CodeProblem[];
  onClose: () => void;
}) {
  useLocale();
  const client = useQueryClient();
  const apply = useApplyStateIn(spaceId);
  const { model, view } = exploreParts(problem.explore ?? "");
  const models = useQuery({
    queryKey: ["published-workbench-models"],
    queryFn: () => api.request<PublishedSemanticModel[]>("/semantic-models/published"),
  });
  const options = fieldOptions(findModel(models.data, model, spaceId), view, problem.field ?? "");
  const [to, setTo] = useState<string>(problem.suggestion ?? "");
  const [fixAll, setFixAll] = useState(false);
  const [previews, setPreviews] = useState<FixPreview[] | null>(null);
  const [busy, setBusy] = useState(false);
  const same = useMemo(() => sameReferences(problems, problem), [problems, problem]);
  const targets = fixAll ? same : same.slice(0, 1);

  const draftFor = (kind: string, code: string) => readRef(apply.state, apply.draftId, kind, code);
  const modeOf = (kind: string, code: string) => saveMode(apply.state, kind, code, []);
  const toDraft = (kind: string, code: string) =>
    !["apply", "request"].includes(modeOf(kind, code));

  async function preview() {
    if (!to) return;
    setBusy(true);
    try {
      setPreviews(
        await previewFix(
          targets,
          fixRename(problem, to),
          (kind, code) =>
            fetchResource(spaceId, draftFor(kind, code), kind as CodeResourceKind, code),
          followReportRenames,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    const ready = (previews ?? []).filter((p) => p.changed && p.after && p.base);
    if (!ready.length) return;
    setBusy(true);
    try {
      const direct = ready.filter((p) => !toDraft(p.target.kind, p.target.code));
      const drafted = ready.filter((p) => toDraft(p.target.kind, p.target.code));
      const items = direct.map(
        (p) =>
          ({
            kind: p.target.kind,
            code: p.target.code,
            op: "save",
            definition: p.after,
            base: p.base,
          }) as CodeApplyItem,
      );

      if (items.length && apply.state.review) await runRequest(spaceId, items, { note: t.title() });
      else if (items.length) {
        await runApply(spaceId, items, {
          note: t.title(),
          alwaysConfirm: apply.state.alwaysConfirm,
        });
      }
      if (drafted.length) {
        const draft = await api.post<CodeDraft>(draftPath(spaceId));
        for (const p of drafted) {
          await api.put(
            resourcePath(spaceId, draft.id, p.target.kind as CodeResourceKind, p.target.code),
            { definition: p.after, base: p.base },
          );
        }
        toast.success(t.savedToDraft());
      }
      await Promise.all([
        invalidateSpaceReports(client, spaceId),
        client.invalidateQueries({ queryKey: ["code", "problems", spaceId] }),
      ]);
      onClose();
    } catch (error) {
      if (!(error instanceof ApplyCancelled))
        toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const changed = (previews ?? []).filter((p) => p.changed);
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-2xl" data-testid="fix-dialog">
        <DialogHeader>
          <DialogTitle>{t.title()}</DialogTitle>
          <DialogDescription>
            {t.missing(problem.field ?? "")} · {problem.name} · {t.location(problem.location)}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          {problem.suggestion && (
            <div className="flex flex-wrap items-center gap-2" data-testid="fix-suggestion">
              <span>{t.maybe(problem.suggestion_label || problem.suggestion)}</span>
              <Button
                size="xs"
                variant={to === problem.suggestion ? "secondary" : "outline"}
                onClick={() => {
                  setTo(problem.suggestion ?? "");
                  setPreviews(null);
                }}
              >
                {t.useIt()}
              </Button>
            </div>
          )}
          <div className="grid gap-1">
            <Label>{t.replaceWith()}</Label>
            <Select
              value={to}
              onValueChange={(value) => {
                setTo(value);
                setPreviews(null);
              }}
            >
              <SelectTrigger data-testid="fix-target">
                <SelectValue placeholder={t.pick()} />
              </SelectTrigger>
              <SelectContent>
                {options.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    {o.label} · {o.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {same.length > 1 && (
            <Label className="flex items-center gap-2 font-normal">
              <Checkbox
                checked={fixAll}
                onCheckedChange={(v) => {
                  setFixAll(v === true);
                  setPreviews(null);
                }}
                data-testid="fix-all"
              />
              {t.fixAll(same.length)}
            </Label>
          )}
          <p className="text-muted-foreground text-xs">{t.removeHint()}</p>
          {previews && (
            <ul className="grid max-h-[45vh] gap-2 overflow-auto" data-testid="fix-previews">
              {previews.map((p) => (
                <li
                  key={`${p.target.kind}:${p.target.code}`}
                  className="grid gap-1 rounded border p-2"
                  data-testid="fix-preview"
                  data-code={p.target.code}
                  data-changed={p.changed}
                >
                  <span className="font-medium">{p.target.name || p.target.code}</span>
                  {p.error ? (
                    <span className="text-destructive text-xs">{t.cannot(p.error)}</span>
                  ) : !p.changed ? (
                    <span className="text-muted-foreground text-xs">{t.unchanged()}</span>
                  ) : (
                    <div className="overflow-hidden rounded-md border">
                      <CodeDiff
                        path="definition.yaml"
                        original={definitionYaml(p.before)}
                        modified={definitionYaml(p.after)}
                        label={`${p.target.kind}/${p.target.code}`}
                        maxHeight="240px"
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {applyText.cancel()}
          </Button>
          {previews && changed.length > 0 ? (
            <Button onClick={() => void run()} disabled={busy} data-testid="fix-apply">
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t.apply()}
            </Button>
          ) : (
            <Button
              onClick={() => void preview()}
              disabled={busy || !to}
              data-testid="fix-preview-button"
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              {busy ? t.reading() : t.preview()}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
