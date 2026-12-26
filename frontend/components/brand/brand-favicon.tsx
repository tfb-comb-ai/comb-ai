"use client";
import { useEffect } from "react";

import { faviconHref } from "@/lib/brand";
import { useBrand } from "./use-brand";






export function BrandFavicon() {
  const brand = useBrand();

  useEffect(() => {
    if (!brand.ready) return;
    const href = faviconHref(brand);
    const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'));
    if (links.length === 0) {
      const link = document.createElement("link");
      link.rel = "icon";
      document.head.append(link);
      links.push(link);
    }
    for (const link of links) {

      link.removeAttribute("type");
      link.removeAttribute("sizes");
      link.href = href;
    }
  }, [brand]);

  return null;
}
