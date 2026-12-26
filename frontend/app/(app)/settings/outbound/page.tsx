"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { UserRef } from "@/components/user-ref";
import { ApiError } from "@/lib/api";
import { formatInstant } from "@/lib/format";
import { useOutboundPolicy, useSaveOutboundPolicy } from "@/lib/hooks";
import { fieldErrorsFromMessage, splitRules, toDraft } from "@/lib/outbound-policy-form";

export default function OutboundPolicyPage() {
  const { locale: uiLocale } = useLocale();

  const policy = useOutboundPolicy();
  const save = useSaveOutboundPolicy();
  const [sites, setSites] = useState("");
  const [ips, setIps] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ sites?: string; ips?: string }>({});

  useEffect(() => {
    if (!policy.data) return;
    const draft = toDraft(policy.data);
    setSites(draft.sites);
    setIps(draft.ips);
  }, [policy.data]);

  const submit = () => {
    save.mutate(
      { site_rules: splitRules(sites), ip_rules: splitRules(ips) },
      {
        onSuccess: (saved) => {
          const draft = toDraft(saved);
          setSites(draft.sites);
          setIps(draft.ips);
          setFieldErrors({});
          toast.success(translate("host:m_84b987ea2573"));
        },
        onError: (error) => {
          const message =
            error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6");
          setFieldErrors(error instanceof ApiError ? fieldErrorsFromMessage(message) : {});
          toast.error(translate("host:m_6309a3bb5ba4"), { description: message });
        },
      },
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_1c831a869458")}
        description={translate("host:m_196df0971c0c")}
        actions={
          <Button size="sm" onClick={submit} disabled={policy.isLoading || save.isPending}>
            <Save />
            {save.isPending ? translate("host:m_a1a1720d3eb5") : translate("host:m_b5aa919e9a97")}
          </Button>
        }
      />

      {policy.isLoading ? (
        <Skeleton className="h-80 w-full" />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{translate("host:m_aefb85483e12")}</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field data-invalid={Boolean(fieldErrors.sites)}>
                <FieldLabel htmlFor="site-rules">{translate("host:m_9ab2ba5da25a")}</FieldLabel>
                <Textarea
                  id="site-rules"
                  value={sites}
                  onChange={(event) => {
                    setSites(event.target.value);
                    setFieldErrors((prev) => ({ ...prev, sites: undefined }));
                  }}
                  placeholder={"api.example.com\n*.example.com"}
                  className="min-h-40 font-mono"
                  aria-invalid={Boolean(fieldErrors.sites)}
                />
                <FieldDescription> {translate("host:m_45a2d59c62a5")} </FieldDescription>
                {fieldErrors.sites ? <FieldError>{fieldErrors.sites}</FieldError> : null}
              </Field>
              <Field data-invalid={Boolean(fieldErrors.ips)}>
                <FieldLabel htmlFor="ip-rules">{translate("host:m_6fd2e0e2aa16")}</FieldLabel>
                <Textarea
                  id="ip-rules"
                  value={ips}
                  onChange={(event) => {
                    setIps(event.target.value);
                    setFieldErrors((prev) => ({ ...prev, ips: undefined }));
                  }}
                  placeholder={"203.0.113.10\n10.96.0.0/24\n2001:db8::/32"}
                  className="min-h-40 font-mono"
                  aria-invalid={Boolean(fieldErrors.ips)}
                />
                <FieldDescription> {translate("host:m_a092b0a8b7b0")} </FieldDescription>
                {fieldErrors.ips ? <FieldError>{fieldErrors.ips}</FieldError> : null}
              </Field>
            </FieldGroup>
            <p className="text-muted-foreground mt-4 text-xs">
              {" "}
              {translate("host:m_f95948c86b3a")}
              {policy.data?.updated_by ? (
                <UserRef id={policy.data.updated_by} />
              ) : (
                translate("host:m_fa54927d1ddc")
              )}
              {policy.data?.updated_at ? ` · ${formatInstant(policy.data.updated_at)}` : ""}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
