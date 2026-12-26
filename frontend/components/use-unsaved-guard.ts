"use client";
import { useCallback, useEffect, useRef } from "react";

import { translate } from "@/i18n/runtime";
import { discardKeptOnLeave, useKeptTabKey } from "@/components/keep-alive";
import { usePageTabs } from "@/components/page-tabs-provider";
import { confirmDialog } from "@/lib/confirm";
import { readTabState, writeTabState } from "@/lib/tab-state";
















export function useLeaveGuard(tabKey: string): (go: () => void) => void {
  return useCallback(
    (go) => {
      if (!readTabState(tabKey, "page.unsaved")) return go();
      void confirmDialog({
        title: translate("common:unsavedTitle"),
        description: translate("common:unsavedDescription"),
        confirmLabel: translate("common:unsavedLeave"),
        cancelLabel: translate("common:unsavedStay"),
        destructive: true,
      }).then((ok) => {
        if (!ok) return;
        writeTabState(tabKey, "page.unsaved", false);
        discardKeptOnLeave(tabKey);
        go();
      });
    },
    [tabKey],
  );
}


export function useUnsavedGuard(dirty: boolean): (go: () => void) => void {
  const { activePath } = usePageTabs();
  const keptKey = useKeptTabKey();

  const mountedPath = useRef(activePath).current;
  const tabKey = keptKey ?? mountedPath;
  useEffect(() => {
    writeTabState(tabKey, "page.unsaved", dirty);
  }, [tabKey, dirty]);
  return useLeaveGuard(tabKey);
}
