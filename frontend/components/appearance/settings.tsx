"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { translateHostText } from "@/i18n/host-text";

import { Palette } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useAppearance } from "./provider";
import { ThemeSwitcher } from "@/components/kibo-ui/theme-switcher";
import {
  Choicebox,
  ChoiceboxItem,
  ChoiceboxItemHeader,
  ChoiceboxItemTitle,
  ChoiceboxIndicator,
} from "@/components/kibo-ui/choicebox";
import { COLOR_SCHEME_GROUPS, COLOR_SCHEMES } from "@/lib/color-schemes.gen";
import {
  CONTENT_LAYOUTS,
  THEME_FONTS,
  THEME_PRESETS,
  THEME_RADII,
  THEME_SCALES,
} from "@/lib/appearance";
import { cn } from "@/lib/utils";
import { PageOpeningSettings } from "@/components/settings/page-opening-settings";



function AxisPicker<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; name: string }>;
  onChange: (value: T) => void;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <fieldset className="flex flex-wrap items-center justify-between gap-3">
      <legend className="sr-only">{label}</legend>
      <span className="text-sm font-medium">{label}</span>
      <div
        role="radiogroup"
        aria-label={label}
        className="bg-muted/40 inline-flex flex-wrap gap-1 rounded-md border p-1"
      >
        {options.map((option) => (
          <Button
            key={option.value}
            type="button"
            variant="ghost"
            size="sm"
            role="radio"
            aria-checked={value === option.value}
            onClick={() => onChange(option.value)}
            className={cn("h-7 px-2 text-xs", value === option.value && "bg-background shadow-sm")}
          >
            {translateHostText(option.name)}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}



function SchemePicker() {
  const { scheme, setScheme } = useAppearance();
  const label = translate("host:m_06fd6e06def0");
  const chip = (selected: boolean) =>
    cn(
      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-shadow",
      selected ? "border-ring ring-ring/40 ring-2" : "border-border hover:bg-muted",
    );
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <p className="text-muted-foreground text-xs">{translate("host:m_fbe621319aa0")}</p>
      <div role="radiogroup" aria-label={label} className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            role="radio"
            aria-checked={scheme === "default"}
            onClick={() => setScheme("default")}
            className={chip(scheme === "default")}
          >
            <span
              aria-hidden
              className="border-muted-foreground size-3.5 rounded-full border border-dashed"
            />
            {translateHostText("默认")}
          </button>
        </div>
        {COLOR_SCHEME_GROUPS.map((group) => (
          <div key={group.id} className="flex flex-col gap-1.5">
            <span className="text-muted-foreground text-xs">{translateHostText(group.name)}</span>
            <div className="flex flex-wrap gap-1.5">
              {group.id === "week" && (
                <button
                  type="button"
                  role="radio"
                  aria-checked={scheme === "week"}
                  onClick={() => setScheme("week")}
                  className={chip(scheme === "week")}
                >
                  <span
                    aria-hidden
                    className="size-3.5 rounded-full"
                    style={{
                      background: `conic-gradient(${COLOR_SCHEMES.filter(
                        (item) => item.group === "week",
                      )
                        .map((item) => item.swatches[0])
                        .join(", ")})`,
                    }}
                  />
                  {translateHostText("每周轮换")}
                </button>
              )}
              {COLOR_SCHEMES.filter((item) => item.group === group.id).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={scheme === item.id}
                  onClick={() => setScheme(item.id)}
                  className={chip(scheme === item.id)}
                >
                  <span
                    aria-hidden
                    className="size-3.5 rounded-full"
                    style={{
                      background: `linear-gradient(135deg, ${item.swatches[0]} 50%, ${item.swatches[1]} 50%)`,
                    }}
                  />
                  {translateHostText(item.name)}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

export function AppearanceFields() {
  const { locale: uiLocale } = useLocale();

  const {
    theme,
    mode,
    preset,
    radius,
    scale,
    font,
    contentLayout,
    scheme,
    setTheme,
    setMode,
    setPreset,
    setRadius,
    setScale,
    setFont,
    setContentLayout,
  } = useAppearance();
  return (
    <>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-sm font-medium">{translate("host:m_496365967d9b")}</legend>
        <Choicebox value={theme} onValueChange={(value) => setTheme(value as typeof theme)}>
          <div className="grid grid-cols-3 gap-3">
            {(["minimal", "apple", "classic"] as const).map((value) => (
              <ChoiceboxItem key={value} value={value} id={`theme-${value}`}>
                <span className="theme-preview" data-preview={value}>
                  <span />
                  <span>
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
                <ChoiceboxItemHeader className="flex-row items-center justify-between px-3 py-2">
                  <ChoiceboxItemTitle>
                    {value === "minimal"
                      ? translate("host:m_8ee09f5f1f38")
                      : value === "apple"
                        ? translate("host:m_50537dab7650")
                        : translate("host:m_a525bf4ed4de")}
                  </ChoiceboxItemTitle>
                  <ChoiceboxIndicator />
                </ChoiceboxItemHeader>
              </ChoiceboxItem>
            ))}
          </div>
        </Choicebox>
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">{translate("host:m_2ae75e168123")}</legend>
        <div
          role="radiogroup"
          aria-label={translate("host:m_2ae75e168123")}
          className="flex flex-wrap gap-2"
        >
          {THEME_PRESETS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={scheme === "default" && preset === option.value}
              aria-label={translateHostText(option.name)}
              title={translateHostText(option.name)}
              onClick={() => setPreset(option.value)}
              className={cn(
                "flex size-8 items-center justify-center overflow-hidden rounded-full border-2 transition-shadow",
                scheme === "default" && preset === option.value
                  ? "border-ring shadow-sm"
                  : "border-transparent",
              )}
            >
              <span
                className="block size-full"
                style={{
                  background: `linear-gradient(135deg, ${option.swatches[0]} 50%, ${option.swatches[1]} 50%)`,
                }}
              />
            </button>
          ))}
        </div>
      </fieldset>
      <SchemePicker />
      <div className="flex flex-col gap-3">
        <AxisPicker
          label={translate("host:m_22c4db09d8dc")}
          value={radius}
          options={THEME_RADII}
          onChange={setRadius}
        />
        <AxisPicker
          label={translate("host:m_4bd29b339038")}
          value={scale}
          options={THEME_SCALES}
          onChange={setScale}
        />
        <AxisPicker
          label={translate("host:m_078838da4218")}
          value={font}
          options={THEME_FONTS}
          onChange={setFont}
        />
        <AxisPicker
          label={translate("host:m_2dd2abd8ce5c")}
          value={contentLayout}
          options={CONTENT_LAYOUTS}
          onChange={setContentLayout}
        />
      </div>
      <fieldset className="flex items-center justify-between gap-3">
        <legend className="mb-3 text-sm font-medium">{translate("host:m_8b91a131263f")}</legend>
        <ThemeSwitcher value={mode} onChange={setMode} />
      </fieldset>
      <PageOpeningSettings />
    </>
  );
}

export function AppearanceSettings({ triggerClassName }: { triggerClassName?: string } = {}) {
  const { t } = useLocale();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          aria-label={t("host:m_86a63f23a076")}
          title={t("host:m_86a63f23a076")}
          className={cn(
            "w-full justify-start group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0",
            triggerClassName,
          )}
        >
          <Palette data-icon="inline-start" />
          <span className="group-data-[collapsible=icon]:hidden">{t("host:m_86a63f23a076")}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("host:m_3f0c4d826568")}</DialogTitle>
          <DialogDescription>{t("host:m_4caae582fd94")}</DialogDescription>
        </DialogHeader>
        <AppearanceFields />
      </DialogContent>
    </Dialog>
  );
}
