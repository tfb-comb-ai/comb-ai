"use client";






import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";

import { DataAppViewer } from "@/components/explorers/data-app-viewer";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { ApiError } from "@/lib/api";
import type { EmbedReport, NativeQueryRequest } from "@/lib/contracts.gen";
import { sharerEmbed, viewerEmbed } from "@/lib/report-access";
import { accessText } from "@/lib/report-access-text";

const NO_SOURCES: string[] = [];

type State =
  | { status: "loading" }
  | { status: "ready"; report: EmbedReport }
  | { status: "login" }
  | { status: "error"; message: string };

function Embed() {
  useLocale();
  const t = accessText();
  const params = useSearchParams();
  const token = params.get("t");
  const shareId = params.get("s");
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let alive = true;
    const load = token
      ? sharerEmbed.report(token)
      : shareId
        ? viewerEmbed.report(shareId)
        : Promise.reject(Object.assign(new Error(t.embedInvalid), { status: 404 }));
    load
      .then((report) => alive && setState({ status: "ready", report }))
      .catch((error: unknown) => {
        if (!alive) return;
        const status =
          error instanceof ApiError ? error.status : (error as { status?: number })?.status;
        if (!token && status === 401) setState({ status: "login" });
        else
          setState({
            status: "error",
            message:
              status === 401 || status === 404
                ? t.embedInvalid
                : String((error as Error)?.message ?? error),
          });
      });
    return () => {
      alive = false;
    };
  }, [token, shareId, t.embedInvalid]);

  const runQuery = useCallback(
    (request: NativeQueryRequest) => sharerEmbed.query(token ?? "", request),
    [token],
  );
  const loginHref = useMemo(
    () =>
      typeof window === "undefined"
        ? "/login"
        : `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
    [],
  );

  if (state.status === "loading")
    return <p className="text-muted-foreground p-6 text-sm">{t.loading}</p>;
  if (state.status === "login")
    return (
      <div className="grid h-dvh place-content-center gap-3 p-6 text-center">
        <p className="text-sm">{t.embedLogin}</p>
        <Button asChild>
          <a href={loginHref}>{t.embedLoginButton}</a>
        </Button>
      </div>
    );
  if (state.status === "error")
    return (
      <div className="grid h-dvh place-content-center p-6 text-center">
        <p className="text-muted-foreground text-sm">{state.message}</p>
      </div>
    );
  const { report } = state;
  return (
    <div className="flex h-dvh flex-col" data-slot="report-embed">
      <DataAppViewer
        html={report.html}
        reportId={report.file_id}
        runQuery={token ? runQuery : undefined}
        canExport={report.can_export}

        sources={NO_SOURCES}
      />
      <footer className="text-muted-foreground border-t px-3 py-1 text-[11px]">
        {report.name}

        {report.shared_by ? ` · ${t.embedSharedBy(report.shared_by)}` : ""}
      </footer>
    </div>
  );
}

export default function EmbedPage() {
  return (
    <Suspense fallback={null}>
      <Embed />
    </Suspense>
  );
}
