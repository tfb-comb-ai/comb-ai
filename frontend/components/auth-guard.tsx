"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { LegalReconsent } from "@/components/legal";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { tokens } from "@/lib/api";
import { signedOut } from "@/lib/auth-session";
import { useWhoAmI } from "@/lib/hooks";
import { loginUrl } from "@/lib/safe-next";












export function AuthGuard({ children }: { children: React.ReactNode }) {
  useLocale();

  const router = useRouter();
  const { data, isLoading, error, refetch, isFetching } = useWhoAmI();
  const out = signedOut(error);

  useEffect(() => {
    if (out) {
      tokens.clear();

      router.replace(loginUrl(window.location.pathname + window.location.search));
    }
  }, [out, router]);

  if (isLoading) {
    return (
      <div className="text-muted-foreground flex min-h-svh items-center justify-center gap-2 text-sm">
        <Spinner /> {translate("host:m_7e4553b51bd9")}{" "}
      </div>
    );
  }

  if (out) return null;
  if (data)
    return (
      <>
        {children}
        <LegalReconsent />
      </>
    );
  if (!error) return null;
  return (
    <Empty className="min-h-svh">
      <EmptyHeader>
        <EmptyTitle>{translate("host:m_212f6ff02f69")}</EmptyTitle>
        <EmptyDescription>{translate("host:m_41d00e0f4864")}</EmptyDescription>
      </EmptyHeader>
      <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
        {isFetching ? <Spinner /> : null} {translate("host:m_b8784c8dd563")}
      </Button>
    </Empty>
  );
}
