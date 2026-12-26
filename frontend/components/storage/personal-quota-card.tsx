"use client";

import { Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { StorageQuotaSave } from "@/lib/contracts.gen";
import { useSaveStorageQuota, useStorageQuota } from "@/lib/hooks";

type Key = keyof StorageQuotaSave;





export function PersonalQuotaCard() {
  useLocale();
  const q = useStorageQuota();
  const save = useSaveStorageQuota();
  const [draft, setDraft] = useState<Partial<Record<Key, string>>>({});
  if (q.isPending) return <Skeleton className="h-32 w-full" />;
  if (q.error) return null;
  const value = (key: Key) => draft[key] ?? String(q.data[key]);
  const submit = () =>
    save.mutate(
      {
        personal_table_rows_max: Number(value("personal_table_rows_max")),
        personal_tables_max: Number(value("personal_tables_max")),
      },
      {
        onSuccess: () => {
          setDraft({});
          toast.success(translate("host:m_1bd91a7d0c53"));
        },
        onError: (e) => toast.error(e.message),
      },
    );
  const field = (key: Key, label: string) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`quota-${key}`}>{label}</Label>
      <Input
        id={`quota-${key}`}
        type="number"
        min={1}
        value={value(key)}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      />
    </div>
  );
  return (
    <Card data-slot="personal-quota">
      <CardHeader>
        <CardTitle>{translate("host:m_edbe0ba3de20")}</CardTitle>
        <CardDescription>{translate("host:m_8ed0e4782098")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {field("personal_table_rows_max", translate("host:m_9d917482d846"))}
          {field("personal_tables_max", translate("host:m_54134a6bd832"))}
        </div>
        <div>
          <Button onClick={submit} disabled={save.isPending}>
            <Save /> {translate("host:m_a3030bf8f16d")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
