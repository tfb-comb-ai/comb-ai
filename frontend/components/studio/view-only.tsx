"use client";

import { Eye } from "@/components/icons/animated";
import { createContext, useContext, type ReactNode } from "react";

import { HelpTip } from "@/components/help-tip";
import { useLocale } from "@/i18n/provider";
import { st } from "@/lib/studio/text";

const ViewOnlyContext = createContext(false);


export const useViewOnly = () => useContext(ViewOnlyContext);





export function ViewOnlyFrame({ viewOnly, children }: { viewOnly: boolean; children: ReactNode }) {
  useLocale();
  if (!viewOnly) return children;
  return (
    <ViewOnlyContext.Provider value>
      <div className="flex min-h-0 flex-1 flex-col" data-slot="studio-view-only">
        <p className="text-muted-foreground flex shrink-0 items-center gap-1.5 border-b px-5 py-1.5 text-xs">
          <Eye className="size-3.5" />
          {st.viewOnly()}
          <HelpTip>{st.viewOnlyHelp()}</HelpTip>
        </p>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
    </ViewOnlyContext.Provider>
  );
}
