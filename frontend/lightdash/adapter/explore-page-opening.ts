"use client";

import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router";
import type { SummaryExplore } from "@lightdash/common";
import { usePageOpening, usePageOpeningNavigation } from "@/components/page-opening-provider";
import { useProjectUuid } from "../frontend/hooks/useProjectUuid";
import { isPreviewExplore } from "./preview";


export function useExplorePageOpening() {
  const { mode } = usePageOpening();
  const { openPage } = usePageOpeningNavigation();
  const projectUuid = useProjectUuid();
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(
    (explore: SummaryExplore) => {
      if (!projectUuid) return;

      if (mode === "browser_tabs" && !isPreviewExplore(explore.name)) {
        const query = new URLSearchParams({ explore: explore.name, space: projectUuid });
        openPage(`/explore?${query}`);
      } else {
        void navigate({
          pathname: `/projects/${projectUuid}/tables/${explore.name}`,
          search: location.search,
        });
      }
    },
    [mode, openPage, projectUuid, navigate, location.search],
  );
}
