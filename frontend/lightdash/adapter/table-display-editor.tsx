"use client";

import { NumberInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { biTranslate, useBiLocale } from "./i18n";
import { normalizeTableFontSize, tableFontSizeInput, TABLE_FONT_SIZE } from "./table-display";

export function TableDisplayEditor({
  fontSize,
  onChange,
}: {
  fontSize: number;
  onChange: (value: number) => void;
}) {
  useBiLocale();
  const [draft, setDraft] = useState<number | string>(fontSize);
  useEffect(() => setDraft(fontSize), [fontSize]);
  const commit = () => {
    const normalized = normalizeTableFontSize(draft);
    setDraft(normalized);
    onChange(normalized);
  };
  return (
    <NumberInput
      size="xs"
      label={biTranslate("lightdash:ui_font_size_1e357029")}
      value={draft}
      min={TABLE_FONT_SIZE.min}
      max={TABLE_FONT_SIZE.max}
      step={1}
      allowDecimal={false}
      allowNegative={false}
      clampBehavior="blur"
      suffix=" px"
      onChange={(value) => {
        setDraft(value);
        const next = tableFontSizeInput(value);
        if (next !== undefined) onChange(next);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}
