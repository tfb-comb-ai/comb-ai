"use client";

import { useId } from "react";
import { usePageOpening } from "@/components/page-opening-provider";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { useLocale } from "@/i18n/provider";


export function PageOpeningSettings({ showHeading = true }: { showHeading?: boolean }) {
  const { t } = useLocale();
  const { mode, setMode, saving, ready, error, authenticated } = usePageOpening();
  const id = useId();
  if (!authenticated) return null;
  const disabled = !ready || saving;

  return (
    <FieldSet data-testid="page-opening-settings" disabled={disabled}>
      <FieldLegend
        id={`${id}-title`}
        variant="label"
        className={showHeading ? undefined : "sr-only"}
      >
        {t("host:pageOpeningTitle")}
      </FieldLegend>
      <FieldDescription id={`${id}-description`}>
        {t("host:pageOpeningAccountSync")}
      </FieldDescription>
      <RadioGroup
        value={mode}
        disabled={disabled}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        aria-busy={saving || !ready}
        data-testid="page-opening-mode"
        onValueChange={(next) => {
          if (next !== "app_tabs" && next !== "browser_tabs") return;

          void setMode(next).catch(() => {});
        }}
      >
        {(["app_tabs", "browser_tabs"] as const).map((value) => (
          <Field key={value} orientation="horizontal" data-disabled={disabled}>
            <RadioGroupItem
              id={`${id}-${value}`}
              value={value}
              disabled={disabled}
              aria-describedby={`${id}-${value}-description`}
              data-testid={`page-opening-${value}`}
            />
            <FieldContent>
              <FieldLabel htmlFor={`${id}-${value}`}>
                {t(
                  value === "app_tabs" ? "host:pageOpeningAppTabs" : "host:pageOpeningBrowserTabs",
                )}
              </FieldLabel>
              <FieldDescription id={`${id}-${value}-description`}>
                {t(
                  value === "app_tabs"
                    ? "host:pageOpeningAppTabsDescription"
                    : "host:pageOpeningBrowserTabsDescription",
                )}
              </FieldDescription>
            </FieldContent>
          </Field>
        ))}
      </RadioGroup>
      {error ? <FieldError>{t("host:pageOpeningFailed", { message: error })}</FieldError> : null}
      {saving || (!ready && !error) ? (
        <FieldDescription role="status" className="flex items-center gap-2">
          <Spinner />
          {t(saving ? "common:saving" : "common:loading")}
        </FieldDescription>
      ) : null}
    </FieldSet>
  );
}
