"use client";

import { Users } from "lucide-react";

import { CopyForAdmin } from "@/components/help/copy-for-admin";
import { useSpace } from "@/components/space-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { translate } from "@/i18n/runtime";
import { useWhoAmI } from "@/lib/hooks";
import { accountSummary, needsTeamSpaceNotice } from "@/lib/team-space-notice";
import { useMyAccount } from "@/lib/user-hooks";


export function NoTeamSpaceNotice() {
  const { data: me } = useWhoAmI();
  const { spaces, isLoading } = useSpace();
  const account = useMyAccount();
  if (!needsTeamSpaceNotice({ role: me?.role, spaces, loading: isLoading })) return null;

  const summary = account.data
    ? accountSummary(account.data, {
        name: translate("host:m_50b5b1d2abef"),
        code: translate("host:m_23e44edc413e"),
        email: translate("host:m_73075237fd0f"),
      })
    : "";
  return (
    <Alert>
      <Users />
      <AlertTitle>{translate("host:noTeamSpaceTitle")}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        <p>{translate("host:noTeamSpaceBody")}</p>
        {summary ? (
          <>
            <pre className="bg-muted text-foreground rounded-md px-3 py-2 text-xs whitespace-pre-wrap">
              {summary}
            </pre>
            <CopyForAdmin text={summary} label={translate("host:noTeamSpaceCopy")} />
          </>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
