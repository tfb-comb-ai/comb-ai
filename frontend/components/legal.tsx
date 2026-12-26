"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";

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
import { Field, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { LegalDocOut } from "@/lib/contracts.gen";
import { useLegalPending } from "@/lib/hooks";


export function legalContent(doc: LegalDocOut, locale: string): string {
  const en = doc.content_en ?? "";
  const zh = doc.content_zh ?? "";
  return locale.toLowerCase().startsWith("en") ? en || zh : zh || en;
}

export const isLegalUrl = (content: string) => /^https?:\/\/\S+$/.test(content);

export const legalTitle = (kind: string) =>
  kind === "terms" ? translate("host:m_4fe66feee9c7") : translate("host:m_e464b41fd5c4");


export function LegalLinks({ docs }: { docs: LegalDocOut[] }) {
  const { locale } = useLocale();
  return (
    <>
      {docs.map((doc, index) => {
        const content = legalContent(doc, locale);
        return (
          <Fragment key={doc.kind}>
            {index > 0 ? translate("host:m_c4a40ea8fe35") : null}
            <a
              href={isLegalUrl(content) ? content : `/legal?doc=${doc.kind}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              {legalTitle(doc.kind)}
            </a>
          </Fragment>
        );
      })}
    </>
  );
}


export function LegalCheckbox({
  docs,
  checked,
  onChange,
  disabled,
}: {
  docs: LegalDocOut[];
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Field orientation="horizontal">
      <Checkbox
        id="legal-accept"
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
        disabled={disabled}
      />
      <FieldLabel htmlFor="legal-accept" className="font-normal">
        <span>
          {translate("host:m_d7ce794d0b86")} <LegalLinks docs={docs} />
        </span>
      </FieldLabel>
    </Field>
  );
}






export function LegalReconsent() {
  useLocale();
  const client = useQueryClient();
  const pending = useLegalPending();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const docs = pending.data?.docs ?? [];
  if (!docs.length) return null;

  async function accept() {
    setBusy(true);
    setError("");
    try {
      await api.request("/auth/legal/consent", {
        method: "POST",
        body: { versions: Object.fromEntries(docs.map((doc) => [doc.kind, doc.version ?? ""])) },
      });

      await client.invalidateQueries();
    } catch {

      setError(translate("host:m_a454c36b8ca9"));
      setChecked(false);
      await client.invalidateQueries({ queryKey: ["legal-pending"] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{translate("host:m_c4bb866caf05")}</DialogTitle>
          <DialogDescription>{translate("host:m_b1ad7aaac933")}</DialogDescription>
        </DialogHeader>
        <LegalCheckbox docs={docs} checked={checked} onChange={setChecked} disabled={busy} />
        {error ? <p className="text-destructive text-sm">{error}</p> : null}
        <DialogFooter>
          <Button onClick={() => void accept()} disabled={!checked || busy}>
            {busy && <Spinner data-icon="inline-start" aria-hidden />}
            {translate("host:m_81c92013219d")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
