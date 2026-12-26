"use client";

import { Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { EvalCaseOut } from "@/lib/assistant.gen";
import { useSaveEvalCase } from "@/lib/assistant/admin-hooks";
import {
  caseToForm,
  emptyCaseForm,
  formToCaseSave,
  type CaseForm,
  type CaseFormField,
} from "@/lib/assistant/evals";
import { t } from "@/lib/assistant/text";

const fieldMessage = (field: CaseFormField): string =>
  ({
    question: t.evalQuestionInvalid(),
    query: t.evalQueryInvalid(),
    phrases: t.evalPhrasesInvalid(),
  })[field];

export const expectsLabel = (expects: CaseForm["expects"]): string =>
  ({
    answer: t.evalExpectsAnswer(),
    ask: t.evalExpectsAsk(),
    missing: t.evalExpectsMissing(),
  })[expects];


export function EvalCaseDialog({
  evalCase,
  onClose,
}: {
  evalCase: EvalCaseOut | null;
  onClose: () => void;
}) {
  useLocale();
  const save = useSaveEvalCase();
  const [form, setForm] = useState<CaseForm>(() =>
    evalCase ? caseToForm(evalCase) : emptyCaseForm(),
  );
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<CaseForm>) => setForm((current) => ({ ...current, ...patch }));

  const submit = () => {
    const result = formToCaseSave(form);
    if (!result.ok) {
      setError(fieldMessage(result.field));
      return;
    }
    setError(null);
    save.mutate(
      { id: evalCase?.id ?? null, payload: result.value },
      {
        onSuccess: () => {
          toast.success(t.evalSaved());
          onClose();
        },
        onError: (e) => setError(e.message),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{evalCase ? t.editEvalCase() : t.addEvalCase()}</DialogTitle>
          <DialogDescription>{t.evalHint()}</DialogDescription>
        </DialogHeader>
        {error ? (
          <Alert variant="destructive" role="alert" data-slot="eval-case-error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="eval-question">{t.evalQuestionLabel()}</FieldLabel>
            <Textarea
              id="eval-question"
              rows={3}
              value={form.question}
              onChange={(e) => set({ question: e.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="eval-expects">{t.evalExpectsLabel()}</FieldLabel>
            <Select
              value={form.expects}
              onValueChange={(expects) => set({ expects: expects as CaseForm["expects"] })}
            >
              <SelectTrigger id="eval-expects" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["answer", "ask", "missing"] as const).map((expects) => (
                  <SelectItem key={expects} value={expects}>
                    {expectsLabel(expects)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {form.expects === "answer" ? (
            <Field>
              <FieldLabel htmlFor="eval-query">{t.evalQueryLabel()}</FieldLabel>
              <Textarea
                id="eval-query"
                rows={10}
                className="font-mono text-xs"
                spellCheck={false}
                value={form.queryText}
                onChange={(e) => set({ queryText: e.target.value })}
              />
              <FieldDescription>{t.evalQueryHint()}</FieldDescription>
            </Field>
          ) : (
            <Field>
              <FieldLabel htmlFor="eval-phrases">{t.evalPhrasesLabel()}</FieldLabel>
              <Textarea
                id="eval-phrases"
                rows={4}
                value={form.phrasesText}
                onChange={(e) => set({ phrasesText: e.target.value })}
              />
              <FieldDescription>{t.evalPhrasesHint()}</FieldDescription>
            </Field>
          )}
          <Field orientation="horizontal">
            <Switch
              id="eval-enabled"
              checked={form.enabled}
              onCheckedChange={(enabled) => set({ enabled })}
            />
            <FieldLabel htmlFor="eval-enabled">{t.enabledLabel()}</FieldLabel>
          </Field>
        </FieldGroup>
        <div>
          <Button type="button" disabled={save.isPending} onClick={submit}>
            <Save /> {translate("host:m_a3030bf8f16d")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
