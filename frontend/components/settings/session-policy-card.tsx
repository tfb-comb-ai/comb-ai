"use client";

import { Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useSaveSessionPolicy, useSessionPolicy } from "@/lib/hooks";

const int = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : NaN);





export function SessionPolicyCard() {
  useLocale();
  const q = useSessionPolicy();
  const save = useSaveSessionPolicy();
  const [idleDraft, setIdleDraft] = useState<string | null>(null);
  const [maxDraft, setMaxDraft] = useState<string | null>(null);
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.error) return null;

  const idleText = idleDraft ?? String(q.data.session_idle_days);
  const maxText =
    maxDraft ?? (q.data.session_max_days == null ? "" : String(q.data.session_max_days));
  const idle = int(idleText);
  const max = maxText.trim() === "" ? null : int(maxText);
  const idleBad = !(idle >= 1 && idle <= 180);
  const maxBad = max !== null && !(max >= (idleBad ? 1 : idle) && max <= 365);

  const submit = () =>
    save.mutate(
      { session_idle_days: idle, session_max_days: max },
      {
        onSuccess: () => {
          setIdleDraft(null);
          setMaxDraft(null);
          toast.success(translate("host:m_1bd91a7d0c53"));
        },
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <Card data-slot="session-policy">
      <CardHeader>
        <CardTitle>{translate("host:m_8e859a293e31")}</CardTitle>
        <CardDescription>{translate("host:m_2efd1cf4a507")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={idleBad || undefined}>
            <FieldLabel htmlFor="session-idle-days">{translate("host:m_d0930b785b23")}</FieldLabel>
            <Input
              id="session-idle-days"
              type="number"
              inputMode="numeric"
              min={1}
              max={180}
              value={idleText}
              aria-invalid={idleBad || undefined}
              onChange={(e) => setIdleDraft(e.target.value)}
            />
            {idleBad ? (
              <FieldError>{translate("host:m_08470e9f6934")}</FieldError>
            ) : (
              <FieldDescription>{translate("host:m_fbc8c31077e6")}</FieldDescription>
            )}
          </Field>
          <Field data-invalid={maxBad || undefined}>
            <FieldLabel htmlFor="session-max-days">{translate("host:m_b4490691197a")}</FieldLabel>
            <Input
              id="session-max-days"
              type="number"
              inputMode="numeric"
              min={1}
              max={365}
              placeholder={translate("host:m_f203d577d142")}
              value={maxText}
              aria-invalid={maxBad || undefined}
              onChange={(e) => setMaxDraft(e.target.value)}
            />
            {maxBad ? (
              <FieldError>{translate("host:m_c6a4ba1faef6")}</FieldError>
            ) : (
              <FieldDescription>{translate("host:m_0b61b86ea9b8")}</FieldDescription>
            )}
          </Field>
        </div>
        <Alert>
          <AlertTitle>{translate("host:m_528fdf76d8fa")}</AlertTitle>
          <AlertDescription>{translate("host:m_9a11c2650809")}</AlertDescription>
        </Alert>
        <div>
          <Button onClick={submit} disabled={save.isPending || idleBad || maxBad}>
            <Save /> {translate("host:m_a3030bf8f16d")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
