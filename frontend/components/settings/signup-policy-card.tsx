"use client";

import { Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { legalTitle } from "@/components/legal";
import type { LegalDoc, SignupPolicySave } from "@/lib/contracts.gen";
import { useSaveSignupPolicy, useSignupPolicy } from "@/lib/hooks";

const domainsOf = (text: string) =>
  text
    .split(/[\s,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean);





export function SignupPolicyCard() {
  useLocale();
  const q = useSignupPolicy();
  const save = useSaveSignupPolicy();
  const [draft, setDraft] = useState<SignupPolicySave | null>(null);
  const [domainsText, setDomainsText] = useState<string | null>(null);

  const [secret, setSecret] = useState("");
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.error) return null;

  const cur: SignupPolicySave = draft ?? q.data;
  const text = domainsText ?? (q.data.domains ?? []).join("\n");
  const patch = (next: Partial<SignupPolicySave>) => setDraft({ ...cur, ...next });

  const submit = () =>
    save.mutate(
      {
        enabled: !!cur.enabled,
        domain_restricted: !!cur.domain_restricted,
        domains: domainsOf(text),
        turnstile_enabled: !!cur.turnstile_enabled,
        turnstile_site_key: cur.turnstile_site_key ?? "",
        turnstile_secret: secret.trim() || null,
        terms: cur.terms ?? {},
        privacy: cur.privacy ?? {},
        legal_reconsent: !!cur.legal_reconsent,
        llm_daily_tokens: cur.llm_daily_tokens ?? null,
        llm_total_daily_tokens: cur.llm_total_daily_tokens ?? null,
      },
      {
        onSuccess: () => {
          setDraft(null);
          setDomainsText(null);
          setSecret("");
          toast.success(translate("host:m_1bd91a7d0c53"));
        },
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <Card data-slot="signup-policy">
      <CardHeader>
        <CardTitle>{translate("host:m_04f83ab519b2")}</CardTitle>
        <CardDescription>{translate("host:m_fd85a4ff587d")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field orientation="horizontal">
          <Switch
            id="signup-enabled"
            checked={!!cur.enabled}
            onCheckedChange={(checked) => patch({ enabled: checked })}
          />
          <FieldLabel htmlFor="signup-enabled">{translate("host:m_87b08f28d3d7")}</FieldLabel>
        </Field>
        <Field orientation="horizontal">
          <Switch
            id="signup-domain-restricted"
            checked={!!cur.domain_restricted}
            onCheckedChange={(checked) => patch({ domain_restricted: checked })}
          />
          <FieldLabel htmlFor="signup-domain-restricted">
            {translate("host:m_ea4a0ef8f72f")}
          </FieldLabel>
        </Field>
        {cur.domain_restricted ? (
          <Field>
            <FieldLabel htmlFor="signup-domains">{translate("host:m_bcfd366a4b42")}</FieldLabel>
            <Textarea
              id="signup-domains"
              rows={4}
              placeholder="example.com"
              value={text}
              onChange={(e) => setDomainsText(e.target.value)}
            />
            <FieldDescription>{translate("host:m_ec3376fbc7f6")}</FieldDescription>
          </Field>
        ) : null}
        <Field orientation="horizontal">
          <Switch
            id="signup-turnstile"
            checked={!!cur.turnstile_enabled}
            onCheckedChange={(checked) => patch({ turnstile_enabled: checked })}
          />
          <FieldLabel htmlFor="signup-turnstile">{translate("host:m_e4f6aa5a185d")}</FieldLabel>
        </Field>
        {cur.turnstile_enabled ? (
          <>
            <Field>
              <FieldLabel htmlFor="signup-turnstile-site">Site Key</FieldLabel>
              <Input
                id="signup-turnstile-site"
                maxLength={200}
                autoComplete="off"
                value={cur.turnstile_site_key ?? ""}
                onChange={(e) => patch({ turnstile_site_key: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="signup-turnstile-secret">Secret Key</FieldLabel>
              <Input
                id="signup-turnstile-secret"
                type="password"
                maxLength={200}
                autoComplete="new-password"
                placeholder={q.data.turnstile_secret_set ? translate("host:m_90490b35dcf1") : ""}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
              <FieldDescription>{translate("host:m_77a86f131cf0")}</FieldDescription>
            </Field>
          </>
        ) : null}
        {(["terms", "privacy"] as const).map((kind) => {
          const doc: LegalDoc = cur[kind] ?? {};
          const set = (next: Partial<LegalDoc>) => {
            const merged = { ...doc, ...next };
            patch(kind === "terms" ? { terms: merged } : { privacy: merged });
          };
          return (
            <Field key={kind}>
              <FieldLabel>{legalTitle(kind)}</FieldLabel>
              <Input
                aria-label={translate("host:m_a98030a9974c")}
                placeholder={translate("host:m_db1f08698b9c")}
                maxLength={64}
                value={doc.version ?? ""}
                onChange={(e) => set({ version: e.target.value })}
              />
              <Textarea
                aria-label={translate("host:m_72726d8818f6")}
                rows={4}
                placeholder={translate("host:m_b522254e1599")}
                value={doc.content_zh ?? ""}
                onChange={(e) => set({ content_zh: e.target.value })}
              />
              <Textarea
                aria-label="English"
                rows={4}
                placeholder={translate("host:m_9bdfcf0c8a74")}
                value={doc.content_en ?? ""}
                onChange={(e) => set({ content_en: e.target.value })}
              />
            </Field>
          );
        })}
        <FieldDescription>{translate("host:m_65abd25192a4")}</FieldDescription>
        <Field orientation="horizontal">
          <Switch
            id="signup-legal-reconsent"
            checked={!!cur.legal_reconsent}
            onCheckedChange={(checked) => patch({ legal_reconsent: checked })}
          />
          <FieldLabel htmlFor="signup-legal-reconsent">
            {translate("host:m_67e9cc0627c0")}
          </FieldLabel>
        </Field>
        <Field>
          <FieldLabel htmlFor="signup-llm-daily">{translate("host:m_70dbd1e9fb33")}</FieldLabel>
          <Input
            id="signup-llm-daily"
            type="number"
            min={0}
            step={10000}
            className="max-w-48"
            value={cur.llm_daily_tokens ?? ""}
            onChange={(e) =>
              patch({ llm_daily_tokens: e.target.value === "" ? null : Number(e.target.value) })
            }
          />
          <FieldDescription>{translate("host:m_c897ad8aa79b")}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="signup-llm-total">{translate("host:m_2a4eb4f64739")}</FieldLabel>
          <Input
            id="signup-llm-total"
            type="number"
            min={0}
            step={1000000}
            className="max-w-48"
            value={cur.llm_total_daily_tokens ?? ""}
            onChange={(e) =>
              patch({
                llm_total_daily_tokens: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
          <FieldDescription>{translate("host:m_b496f9461bbf")}</FieldDescription>
        </Field>
        <div>
          <Button onClick={submit} disabled={save.isPending}>
            <Save /> {translate("host:m_a3030bf8f16d")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
