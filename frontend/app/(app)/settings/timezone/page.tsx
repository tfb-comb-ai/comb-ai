"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { UserRef } from "@/components/user-ref";
import { ApiError } from "@/lib/api";
import { COMMON_TIMEZONES, formatInstant } from "@/lib/format";
import { useSaveSystemTimezone, useSystemTimezone } from "@/lib/hooks";

export default function SystemTimezonePage() {
  const { locale: uiLocale } = useLocale();

  const setting = useSystemTimezone();
  const save = useSaveSystemTimezone();
  const [timezone, setTimezone] = useState("");

  useEffect(() => {
    if (setting.data?.timezone) setTimezone(setting.data.timezone);
  }, [setting.data]);

  const options =
    timezone && !COMMON_TIMEZONES.includes(timezone)
      ? [timezone, ...COMMON_TIMEZONES]
      : COMMON_TIMEZONES;

  const submit = () => {
    save.mutate(
      { timezone },
      {
        onSuccess: () => toast.success(translate("host:m_01048478692e")),
        onError: (error) =>
          toast.error(translate("host:m_6309a3bb5ba4"), {
            description:
              error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
          }),
      },
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_9c2391b3d37a")}
        description={translate("host:m_3fdd34ec8dc5")}
        actions={
          <Button
            size="sm"
            onClick={submit}
            disabled={setting.isLoading || save.isPending || !timezone}
          >
            <Save />
            {save.isPending ? translate("host:m_a1a1720d3eb5") : translate("host:m_a3030bf8f16d")}
          </Button>
        }
      />

      {setting.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{translate("host:m_2d5177b40c23")}</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="system-timezone">
                  {translate("host:m_b5d72c5c00f2")}
                </FieldLabel>
                <Select value={timezone} onValueChange={setTimezone}>
                  <SelectTrigger id="system-timezone" className="w-64">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {options.map((tz) => (
                      <SelectItem key={tz} value={tz}>
                        {tz}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription> {translate("host:m_98233d49d419")} </FieldDescription>
              </Field>
            </FieldGroup>
            <p className="text-muted-foreground mt-4 text-xs">
              {" "}
              {translate("host:m_f95948c86b3a")}
              {setting.data?.updated_by ? (
                <UserRef id={setting.data.updated_by} />
              ) : (
                translate("host:m_fa54927d1ddc")
              )}
              {setting.data?.updated_at ? ` · ${formatInstant(setting.data.updated_at)}` : ""}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
