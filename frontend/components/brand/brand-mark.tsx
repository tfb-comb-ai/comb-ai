"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { COMB_PATH, customLogoUrl, type BrandLogoId } from "@/lib/brand";
import { cn } from "@/lib/utils";
import { useBrand } from "./use-brand";






export function BrandGlyph({
  logo,
  customVersion,
  size = 32,
  className,
}: {
  logo: BrandLogoId;
  customVersion?: string | null;
  size?: number;
  className?: string;
}) {
  const { locale: uiLocale } = useLocale();

  const box = { width: size, height: size };
  const base = "inline-flex shrink-0 items-center justify-center";
  if (logo === "custom") {
    return (
      <span className={cn(base, className)} style={box} data-brand-logo="custom">

        <img
          src={customLogoUrl(customVersion)}
          alt=""
          width={size}
          height={size}
          className="size-full rounded-md object-contain"
          draggable={false}
        />
      </span>
    );
  }
  if (logo === "shuzi") {
    return (
      <span
        className={cn(
          base,
          "bg-signal text-signal-foreground rounded-lg font-semibold shadow-[inset_0_1px_0_oklch(1_0_0/35%),0_1px_2px_oklch(0_0_0/30%)]",
          className,
        )}
        style={{ ...box, fontSize: size * 0.42 }}
        data-brand-logo="shuzi"
        aria-hidden="true"
      >
        {translate("host:m_f438dc8e7a6a")}
      </span>
    );
  }
  const glyph = (
    <svg
      viewBox="0 0 34 30"
      width={logo === "seal" ? size * 0.62 : size}
      height={logo === "seal" ? size * 0.62 : size}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d={COMB_PATH} />
    </svg>
  );
  if (logo === "seal") {
    return (
      <span
        className={cn(base, "rounded-lg bg-[#c73b1f] text-white", className)}
        style={box}
        data-brand-logo="seal"
      >
        {glyph}
      </span>
    );
  }
  return (
    <span className={cn(base, className)} style={box} data-brand-logo="comb">
      {glyph}
    </span>
  );
}





export function BrandMark({ size = 32, className }: { size?: number; className?: string }) {
  const brand = useBrand();
  return (
    <BrandGlyph
      logo={brand.logo}
      customVersion={brand.custom_version}
      size={size}
      className={cn(
        "transition-opacity duration-200",
        brand.ready ? "opacity-100" : "opacity-0",
        className,
      )}
    />
  );
}
