"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { ShareViewer } from "@/components/assistant/share-viewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useLocale } from "@/i18n/provider";
import { t } from "@/lib/assistant/text";

function ShareRoute() {
  useLocale();
  const token = useSearchParams().get("token");
  return token ? (
    <ShareViewer token={token} />
  ) : (
    <Alert variant="destructive" role="alert">
      <AlertDescription>{t.sharedGone()}</AlertDescription>
    </Alert>
  );
}


export default function SharePage() {
  return (
    <Suspense fallback={null}>
      <ShareRoute />
    </Suspense>
  );
}
