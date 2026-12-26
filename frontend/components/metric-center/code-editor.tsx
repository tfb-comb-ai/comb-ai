"use client";





import { yaml } from "@codemirror/lang-yaml";
import { EditorView } from "@codemirror/view";
import { ChevronRight, FileCode2 } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { useAppearance } from "@/components/appearance/provider";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { MetricCodeProblem } from "@/lib/contracts.gen";
import { mt } from "@/lib/metric-text";
import { metricHref, useMetricCode, useMetricCodeWrites } from "@/lib/metrics";

const CodeMirror = dynamic(() => import("@uiw/react-codemirror"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" />,
});

export function MetricCodeEditor() {
  const modelId = useSearchParams().get("model");
  const file = useMetricCode(modelId);
  usePageTabTitle(file.data ? `${mt.codeTitle()} · ${file.data.model_name}` : undefined);
  if (!modelId) return <p className="text-muted-foreground text-sm">{mt.notFound()}</p>;
  if (file.isLoading) return <Skeleton className="h-96 w-full" />;
  if (file.error || !file.data)
    return (
      <p className="text-muted-foreground text-sm" data-metric-code-error>
        {file.error?.message ?? mt.notFound()}
      </p>
    );
  return <Editor key={`${file.data.path}:${JSON.stringify(file.data.base)}`} modelId={modelId} />;
}

function Editor({ modelId }: { modelId: string }) {
  const file = useMetricCode(modelId).data!;
  const { check, save, exportFile } = useMetricCodeWrites(modelId);
  const { resolvedMode } = useAppearance();
  const [text, setText] = useState(file.text);
  const [problems, setProblems] = useState<MetricCodeProblem[] | null>(
    file.exists ? (file.problems ?? []) : null,
  );
  const dirty = text !== file.text;
  useEffect(() => setProblems(file.exists ? (file.problems ?? []) : null), [file]);
  const extensions = useMemo(
    () => [
      yaml(),
      EditorView.lineWrapping,
      EditorView.theme({
        "&": { fontSize: "12px" },
        ".cm-content": { fontFamily: "var(--font-mono)" },
        "&.cm-focused": { outline: "none" },
      }),
      EditorView.contentAttributes.of({ "aria-label": mt.codeTitle() }),
    ],
    [],
  );
  const runCheck = () =>
    check.mutate(text, {
      onSuccess: (found) => {
        setProblems(found);
        if (!found.some((p) => p.severity === "error")) toast.success(mt.codeNoProblems());
      },
      onError: (error) => toast.error(error.message),
    });
  const done = (state: string, error?: string | null) => {
    if (state === "applied") toast.success(mt.codeApplied());
    else if (state === "pending_review") toast.success(mt.codeRequested());
    else toast.error(mt.codeFailed() + (error ?? state));
  };
  const submit = () =>
    save.mutate(
      { text, base: file.base ?? {}, key: crypto.randomUUID() },
      {
        onSuccess: (record) => done(record.state, record.error),
        onError: (error) => toast.error(error.message),
      },
    );
  const runExport = () =>
    exportFile.mutate(undefined, {
      onSuccess: (record) => (record ? done(record.state, record.error) : undefined),
      onError: (error) => toast.error(error.message),
    });
  const blocked = file.mode === "blocked";
  const busy = save.isPending || exportFile.isPending;
  return (
    <div className="flex h-full min-h-[70vh] flex-col gap-3" data-metric-code={file.path}>
      <nav className="text-muted-foreground flex items-center gap-1 text-sm">
        <Link href="/metrics" className="hover:text-foreground">
          {mt.title()}
        </Link>
        <ChevronRight className="size-3.5" /> {mt.codeTitle()}
      </nav>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <FileCode2 className="size-5" /> {file.model_name}
          </h1>
          <p className="text-muted-foreground font-mono text-xs" data-metric-code-path>
            {file.path}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={runCheck} disabled={check.isPending}>
            {mt.codeCheck()}
          </Button>
          {!file.exists ? (
            <Button
              onClick={runExport}
              disabled={busy || blocked || dirty}
              data-metric-code="export"
            >
              {mt.codeExport()}
            </Button>
          ) : (
            <Button onClick={submit} disabled={busy || blocked || !dirty} data-metric-code="save">
              {file.mode === "review" ? mt.codeRequest() : mt.codeApply()}
            </Button>
          )}
        </div>
      </header>
      <Alert>
        <AlertDescription>
          {file.exists ? mt.codeHint() : mt.codeNotYet()}
          {blocked ? ` ${mt.codeBlocked()}${file.blocked_reason}` : null}
        </AlertDescription>
      </Alert>
      {problems && problems.length > 0 ? (
        <ul className="space-y-1 text-sm" data-metric-code-problems>
          {problems.map((p, i) => (
            <li key={i} className="flex items-start gap-2">
              <Badge
                variant={p.severity === "error" ? "destructive" : "outline"}
                className="shrink-0 font-normal"
              >
                {p.severity === "error" ? mt.codeError() : mt.codeWarning()}
              </Badge>
              {p.metric_id ? (
                <Link className="underline" href={metricHref(p.metric_id)}>
                  {p.message}
                </Link>
              ) : (
                <span>{p.message}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="min-h-[60vh] flex-1 overflow-hidden rounded-md border">
        <CodeMirror
          value={text}
          height="100%"
          className="h-full"
          theme={resolvedMode}
          extensions={extensions}
          readOnly={blocked || !file.exists}
          onChange={setText}
        />
      </div>
    </div>
  );
}
