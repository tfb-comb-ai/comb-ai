import { COMB_ICON_GLYPH, COMB_ICON_TILE } from "@/lib/brand-icon";
import type { SystemBrandingOut } from "@/lib/contracts.gen";









export type BrandLogoId = NonNullable<SystemBrandingOut["logo"]>;
export type BrandPresetId = Exclude<BrandLogoId, "custom">;
export interface BrandState {
  logo: BrandLogoId;
  custom_version: string | null;
}

export const BRAND_PRESETS: readonly BrandPresetId[] = ["comb", "seal", "shuzi"];
export const DEFAULT_BRAND: BrandState = { logo: "comb", custom_version: null };

export const CUSTOM_LOGO_MAX_BYTES = 256 * 1024;
export const CUSTOM_LOGO_ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml";


export const COMB_PATH = "M2 3h30v6H8v17H2zm10 9h5v14h-5zm8 0h5v14h-5zm8 0h4v14h-4z";
const BRASS = "#d9a441";
const CINNABAR = "#c73b1f";

export function isBrandLogoId(value: unknown): value is BrandLogoId {
  return value === "comb" || value === "seal" || value === "shuzi" || value === "custom";
}


export function customLogoUrl(version?: string | null, base = "/api/v1"): string {
  return `${base}/system-branding/logo${version ? `?v=${encodeURIComponent(version)}` : ""}`;
}


export function presetIconSvg(logo: BrandPresetId): string {
  const tile = (fill: string, inner: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="9" fill="${fill}"/>${inner}</svg>`;
  const glyph = (fill: string) =>
    `<g transform="translate(6.4 8) scale(.8)"><path d="${COMB_PATH}" fill="${fill}"/></g>`;
  if (logo === "seal") return tile(CINNABAR, glyph("#fff"));
  if (logo === "shuzi")
    return tile(
      BRASS,
      '<text x="20" y="28" font-size="22" font-weight="600" text-anchor="middle" font-family="sans-serif" fill="#2a1f08">梳</text>',
    );
  return tile(COMB_ICON_TILE, glyph(COMB_ICON_GLYPH));
}

export function faviconHref(brand: BrandState): string {
  if (brand.logo === "custom") return customLogoUrl(brand.custom_version);
  return `data:image/svg+xml,${encodeURIComponent(presetIconSvg(brand.logo))}`;
}




const CACHE_KEY = "shuzi:system-branding:v1";

export function readBrandCache(): BrandState | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BrandState>;
    if (!isBrandLogoId(parsed.logo)) return null;

    if (parsed.logo === "custom" && typeof parsed.custom_version !== "string") return null;
    return {
      logo: parsed.logo,
      custom_version: typeof parsed.custom_version === "string" ? parsed.custom_version : null,
    };
  } catch {
    return null;
  }
}

export function writeBrandCache(brand: BrandState): void {
  try {
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ logo: brand.logo, custom_version: brand.custom_version }),
    );
  } catch {

  }
}
