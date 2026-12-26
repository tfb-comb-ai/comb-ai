"use client";
import { useState } from "react";
import { toast } from "sonner";
import { useLocale } from "@/i18n/provider";
import { LOCALES, LOCALE_OPTIONS, type Locale } from "@/i18n/config";
import { AppearanceFields } from "@/components/appearance/settings";
import { LanguageFlag } from "@/components/language-flag";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function AccountAppearanceSettings() {
  const { t } = useLocale();
  return (
    <div className="flex w-full max-w-2xl flex-col gap-4">
      <PageHeader
        title={t("common:settings.section.appearance")}
        description={t("host:m_4caae582fd94")}
      />
      <Card>
        <CardContent className="flex flex-col gap-6">
          <AppearanceFields />
        </CardContent>
      </Card>
    </div>
  );
}

export function AccountLanguageSettings() {
  const { t, locale, setLocale } = useLocale();
  const [saving, setSaving] = useState(false);
  async function change(next: string) {
    setSaving(true);
    try {
      await setLocale(next as Locale);
    } catch (error) {
      toast.warning(
        t("common:saveFailed", {
          message: error instanceof Error ? error.message : t("common:networkError"),
        }),
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="flex w-full max-w-2xl flex-col gap-4">
      <PageHeader title={t("common:settings.section.language")} />
      <Card>
        <CardContent>
          <Field>
            <FieldLabel htmlFor="settings-language">{t("common:selectLanguage")}</FieldLabel>
            <Select value={locale} disabled={saving} onValueChange={(next) => void change(next)}>
              <SelectTrigger id="settings-language" data-testid="language-switcher">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {LOCALES.map((value) => (
                    <SelectItem key={value} value={value} lang={value} data-locale={value}>
                      <LanguageFlag locale={value} />
                      {LOCALE_OPTIONS[value].nativeName}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>
              {t("common:currentLanguage", { language: LOCALE_OPTIONS[locale].nativeName })}
            </FieldDescription>
          </Field>
        </CardContent>
      </Card>
    </div>
  );
}
