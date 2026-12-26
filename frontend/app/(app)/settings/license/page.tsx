"use client";
import { translate } from "@/i18n/runtime";

import { useState } from "react";
import { Save } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api";
import { ee } from "@/lib/ee";
import { useLicense, useSaveLicense } from "@/lib/hooks";
import {
  expiryLabel,
  featureLabel,
  licenseView,
  stateLabel,
  type LicenseTone,
} from "@/lib/license";
import { useSingleFlight } from "@/lib/single-flight";

const TONE_VARIANT: Record<LicenseTone, "default" | "secondary" | "destructive" | "outline"> = {
  ok: "default",
  warn: "secondary",
  bad: "destructive",
  muted: "outline",
};


function LicenseSections() {

  const visible = ee.licenseSections.filter((section) => section.useVisible());
  return (
    <>
      {visible.map((section) => (
        <section.Component key={section.id} />
      ))}
    </>
  );
}

export default function LicensePage() {
  const license = useLicense();
  const save = useSaveLicense();
  const once = useSingleFlight();
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = () =>
    once(async () => {
      setError(null);
      try {
        await save.mutateAsync({ token });
        setToken("");
        toast.success(translate("host:m_d8c64fa117f8"));
      } catch (e) {
        setError(e instanceof ApiError ? e.message : translate("host:m_8c5cb6fed2f7"));
      }
    });

  const s = license.data;
  const view = s ? licenseView(s) : null;
  const unlimited = translate("host:m_f203d577d142");

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("common:settings.section.license")}
        description={translate("host:m_a47781dc5541")}
      />

      {license.isLoading || !s || !view ? (
        <Skeleton className="h-48 w-full" />
      ) : s.edition === "community" ? (
        <Card>
          <CardContent className="text-muted-foreground pt-6 text-sm">
            {translate("host:m_9fd6eff850be")}
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                {translate("host:m_dead0d900615")}
                <Badge variant={TONE_VARIANT[view.tone]}>{stateLabel(s.state)}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {s.reason ? <p className="text-destructive">{s.reason}</p> : null}
              {s.licensee ? (
                <dl className="grid grid-cols-[8rem_1fr] gap-y-1">
                  <dt className="text-muted-foreground">{translate("host:m_2f05fa434394")}</dt>
                  <dd>{s.licensee}</dd>
                  <dt className="text-muted-foreground">{translate("host:m_e0283814cc4b")}</dt>
                  <dd>{expiryLabel(s.expires_at)}</dd>
                  <dt className="text-muted-foreground">{translate("host:m_914f2455da02")}</dt>
                  <dd>{s.max_users ?? unlimited}</dd>
                  <dt className="text-muted-foreground">{translate("host:m_1ee60b477e6b")}</dt>
                  <dd>{s.max_tenants ?? unlimited}</dd>
                  <dt className="text-muted-foreground">{translate("host:m_00e91e5c4e46")}</dt>
                  <dd className="flex flex-wrap gap-1">
                    {(s.features ?? []).map((f) => (
                      <Badge key={f} variant="outline">
                        {featureLabel(f)}
                      </Badge>
                    ))}
                  </dd>
                </dl>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{translate("host:m_2854598f453b")}</CardTitle>
            </CardHeader>
            <CardContent>
              {view.canEdit ? (
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="license-token">
                      {translate("host:m_147d62942a03")}
                    </FieldLabel>
                    <Textarea
                      id="license-token"
                      rows={4}
                      className="font-mono text-xs"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                    />
                    {error ? (
                      <p className="text-destructive text-sm">{error}</p>
                    ) : (
                      <FieldDescription>{translate("host:m_4565fb37f4a6")}</FieldDescription>
                    )}
                  </Field>
                  <div>
                    <Button size="sm" onClick={submit} disabled={save.isPending || !token.trim()}>
                      <Save />
                      {save.isPending
                        ? translate("host:m_ff509c9ba052")
                        : translate("host:m_a3030bf8f16d")}
                    </Button>
                  </div>
                </FieldGroup>
              ) : (
                <p className="text-muted-foreground text-sm">{translate("host:m_bfa6e1ee657c")}</p>
              )}
            </CardContent>
          </Card>
          <LicenseSections />
        </>
      )}
    </div>
  );
}
