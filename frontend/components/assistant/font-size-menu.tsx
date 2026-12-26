"use client";

import { ALargeSmall } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLocale } from "@/i18n/provider";
import { FONT_SIZES, type FontSize } from "@/lib/assistant/font-size";
import { t } from "@/lib/assistant/text";

const LABELS: Record<FontSize, () => string> = {
  small: () => t.fontSmall(),
  medium: () => t.fontMedium(),
  large: () => t.fontLarge(),
};


export function FontSizeMenu({
  size,
  onChange,
}: {
  size: FontSize;
  onChange: (size: FontSize) => void;
}) {
  useLocale();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t.fontSize()}
          title={t.fontSize()}
          data-slot="font-size-menu"
        >
          <ALargeSmall className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t.fontSize()}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={size} onValueChange={(value) => onChange(value as FontSize)}>
          {FONT_SIZES.map((item) => (
            <DropdownMenuRadioItem key={item} value={item} data-size={item}>
              {LABELS[item]()}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
