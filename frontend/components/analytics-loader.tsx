"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { installAnalytics, isExcluded, pagePath, type Tracker } from "@/lib/analytics";
import { api } from "@/lib/api";
import type { AnalyticsPublic } from "@/lib/contracts.gen";


export function AnalyticsLoader() {
  const pathname = usePathname();
  const config = useQuery({
    queryKey: ["analytics-config"],
    queryFn: ({ signal }) => api.get<AnalyticsPublic>("/analytics/config", signal),
    staleTime: Infinity,
    retry: false,
  });
  const tracker = useRef<Tracker | null>(null);
  const last = useRef<string | null>(null);

  useEffect(() => {
    const cfg = config.data;
    if (!cfg || window.top !== window.self) return;
    const path = pagePath(pathname || "/");
    if (isExcluded(path, cfg.exclude_paths ?? [])) return;
    try {
      tracker.current ??= installAnalytics(cfg);
      if (last.current !== path) {
        last.current = path;
        tracker.current.track(path);
      }
    } catch {

    }
  }, [config.data, pathname]);

  return null;
}
