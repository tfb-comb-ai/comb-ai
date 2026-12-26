"use client";
import { useCallback } from "react";
import { usePageOpening, usePageOpeningNavigation } from "@/components/page-opening-provider";
import { exploreFromHereUrl } from "./explore-handoff";







export function useExploreFromHere() {
  const { openPage } = usePageOpeningNavigation();
  const { account, mode } = usePageOpening();
  return useCallback(
    (path: string, params: string) => {
      const url = exploreFromHereUrl(path, params, undefined, {
        account,
        shared: mode === "browser_tabs",
      });
      if (url) openPage(url);
      else console.warn("「从这里继续探索」的目标不是取数页，已忽略：", path);
    },
    [openPage, account, mode],
  );
}
