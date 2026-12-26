"use client";
import { useState } from "react";
import { toast } from "sonner";
import { useLocale } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LOCALES, LOCALE_OPTIONS, type Locale } from "@/i18n/config";
import { LanguageFlag } from "./language-flag";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t } = useLocale();
  const [saving, setSaving] = useState(false);
  const hint = `${t("common:currentLanguage", { language: LOCALE_OPTIONS[locale].nativeName })}. ${t("common:selectLanguage")}`;
  async function select(next: string) {
    if (next === locale) return;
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
    <DropdownMenu>
      <Tooltip>
        <DropdownMenuTrigger asChild>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size={compact ? "icon" : "default"}
              data-testid="language-switcher"
              aria-label={hint}
              disabled={saving}
              className={
                compact
                  ? "shrink-0"
                  : "w-full justify-start group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
              }
            >
              <LanguageFlag locale={locale} />
              {!compact && (
                <span className="group-data-[collapsible=icon]:hidden">
                  {LOCALE_OPTIONS[locale].nativeName}
                </span>
              )}
            </Button>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent side="right">{hint}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="start" className="min-w-52">
        <DropdownMenuLabel>{t("common:selectLanguage")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={locale} onValueChange={(next) => void select(next)}>
          {LOCALES.map((language) => (
            <DropdownMenuRadioItem
              key={language}
              value={language}
              disabled={saving}
              lang={language}
              data-locale={language}
            >
              <LanguageFlag locale={language} />
              {LOCALE_OPTIONS[language].nativeName}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
