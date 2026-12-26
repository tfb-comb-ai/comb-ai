"use client";
import { useEffect, useState } from "react";

import { DEFAULT_BRAND, readBrandCache, writeBrandCache, type BrandState } from "@/lib/brand";
import { useSystemBranding } from "@/lib/hooks";








export function useBrand(): BrandState & { ready: boolean } {
  const query = useSystemBranding();
  const [cached, setCached] = useState<BrandState | null>(null);
  const fetched: BrandState | null = query.data
    ? {
        logo: query.data.logo ?? DEFAULT_BRAND.logo,
        custom_version: query.data.custom_version ?? null,
      }
    : null;

  useEffect(() => {
    setCached(readBrandCache());
  }, []);
  const fetchedLogo = fetched?.logo;
  const fetchedVersion = fetched?.custom_version ?? null;
  useEffect(() => {
    if (fetchedLogo) writeBrandCache({ logo: fetchedLogo, custom_version: fetchedVersion });
  }, [fetchedLogo, fetchedVersion]);

  const known = fetched ?? cached;
  return {
    logo: known?.logo ?? DEFAULT_BRAND.logo,
    custom_version: known?.custom_version ?? null,
    ready: Boolean(known) || query.isError,
  };
}
