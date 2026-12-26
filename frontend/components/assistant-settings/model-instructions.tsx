"use client";

import { Save } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useAiProviders } from "@/lib/ai-hooks";
import { useModelSettings, usePutModelSetting } from "@/lib/assistant/config-hooks";
import { charCount } from "@/lib/assistant/line-diff";
import { t } from "@/lib/assistant/text";
import { cn } from "@/lib/utils";


const LIMIT = 2000;


export function ModelInstructions() {
  useLocale();
  const providers = useAiProviders();
  const settings = useModelSettings();
  const put = usePutModelSetting();
  const [modelId, setModelId] = useState("");
  const [text, setText] = useState("");

  const models = (providers.data ?? []).flatMap((p) =>
    p.models.map((m) => ({ id: String(m.id), label: `${p.name} / ${m.label || m.model}` })),
  );
  const saved = new Map((settings.data ?? []).map((s) => [s.model_id, s.instructions]));
  useEffect(() => {
    setText(saved.get(modelId) ?? "");

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId, settings.data]);

  const count = charCount(text);
  const over = count > LIMIT;
  const changed = text.trim() !== (saved.get(modelId) ?? "");
  const submit = (instructions: string) =>
    put.mutate(
      { modelId, instructions },
      {
        onSuccess: () => toast.success(translate("host:m_1bd91a7d0c53")),
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <Card data-slot="model-instructions">
      <CardHeader>
        <CardTitle>{t.modelInstructionsTitle()}</CardTitle>
        <p className="text-muted-foreground text-sm">{t.modelInstructionsHint()}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <Field>
          <FieldLabel htmlFor="instr-model">{t.pickModelLabel()}</FieldLabel>
          <Select value={modelId} onValueChange={setModelId}>
            <SelectTrigger id="instr-model" className="w-full">
              <SelectValue placeholder={t.pickModelLabel()} />
            </SelectTrigger>
            <SelectContent>
              {models.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.label}
                  {saved.has(m.id) ? ` · ${t.hasInstructions()}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {modelId ? (
          <div className="space-y-2">
            <Textarea
              aria-label={t.instructionsLabel()}
              rows={5}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <p className={cn("text-xs", over ? "text-destructive" : "text-muted-foreground")}>
              {t.charCounter(count, LIMIT)}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                disabled={!changed || over || put.isPending}
                onClick={() => submit(text)}
              >
                <Save /> {translate("host:m_a3030bf8f16d")}
              </Button>
              {saved.has(modelId) ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={put.isPending}
                  onClick={() => submit("")}
                >
                  {t.clearInstructions()}
                </Button>
              ) : null}
              {saved.has(modelId) ? <Badge variant="secondary">{t.hasInstructions()}</Badge> : null}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
