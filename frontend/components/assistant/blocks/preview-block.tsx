"use client";

import { Download } from "@/components/icons/animated";
import { useState, type ReactNode } from "react";

import { useAssistantActions } from "@/components/assistant/assistant-context";
import { CodeView } from "@/components/assistant/blocks/code-view";
import { MermaidView } from "@/components/assistant/blocks/mermaid-view";
import { SvgView } from "@/components/assistant/blocks/svg-view";
import { MessageResponse } from "@/components/ai-elements/message";
import { DataAppViewer } from "@/components/explorers/data-app-viewer";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { blockRepairMessage } from "@/lib/assistant/block-messages";
import type { FenceKind } from "@/lib/assistant/fence";
import { svgToPng } from "@/lib/assistant/svg-export";
import { t } from "@/lib/assistant/text";
import { saveToDownloadCenter } from "@/lib/download-center";
import { cn } from "@/lib/utils";


const LIMIT: Record<string, number> = {
  mermaid: 50_000,
  svg: 100_000,
  html: 100_000,
  markdown: 100_000,
};

type Previewable = Extract<FenceKind, "mermaid" | "svg" | "html" | "markdown">;






export function PreviewBlock({
  kind,
  lang,
  code,
  incomplete,
  markdownComponents,
}: {
  kind: Previewable;
  lang: string;
  code: string;
  incomplete: boolean;
  markdownComponents?: React.ComponentProps<typeof MessageResponse>["components"];
}) {
  const { locale: uiLocale } = useLocale();
  const { sendText } = useAssistantActions();
  const [view, setView] = useState<"preview" | "code">("preview");
  const [error, setError] = useState<string | null>(null);
  const [svg, setSvg] = useState<string | null>(null);

  if (incomplete) return <CodeView lang={lang} code={code} incomplete notice={t.generating()} />;
  if (code.length > LIMIT[kind]!)
    return <CodeView lang={lang} code={code} incomplete={false} notice={t.tooLargeToPreview()} />;

  const save = (content: Blob | string, name: string, type: string) =>
    void saveToDownloadCenter(content, name, type);
  const base = t.chart();
  const downloads: ReactNode =
    kind === "mermaid" || kind === "svg" ? (
      <>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          title={t.downloadSvg()}
          aria-label={t.downloadSvg()}
          disabled={!svg}
          onClick={() => save(svg!, `${base}.svg`, "image/svg+xml")}
        >
          <Download className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-xs"
          disabled={!svg}
          onClick={() =>
            void svgToPng(svg!, getComputedStyle(document.body).backgroundColor || "#ffffff").then(
              (blob) => save(blob, `${base}.png`, "image/png"),
            )
          }
        >
          {t.downloadPng()}
        </Button>
        {kind === "mermaid" ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 text-xs"
            onClick={() => save(code, `${base}.mmd`, "text/plain;charset=utf-8")}
          >
            {t.downloadSource()}
          </Button>
        ) : null}
      </>
    ) : kind === "html" ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-6 px-1.5 text-xs"
        onClick={() => save(code, `${base}.html`, "text/html;charset=utf-8")}
      >
        {t.downloadHtml()}
      </Button>
    ) : null;

  const tabs = (
    <div className="flex items-center gap-1" role="tablist">
      {(["preview", "code"] as const).map((name) => (
        <Button
          key={name}
          type="button"
          role="tab"
          aria-selected={view === name}
          variant={view === name ? "secondary" : "ghost"}
          size="sm"
          className="h-6 px-2 text-xs capitalize"
          onClick={() => setView(name)}
        >
          {name === "preview" ? t.preview() : t.codeFileName()}
        </Button>
      ))}
    </div>
  );

  return (
    <div
      className="bg-muted/30 my-3 overflow-hidden rounded-md border"
      data-slot="assistant-preview"
      data-kind={kind}
    >
      <div className="text-muted-foreground flex items-center justify-between border-b px-3 py-1 text-xs">
        <span className="font-mono">{lang || kind}</span>
        <div className="flex items-center gap-1">
          {downloads}
          {tabs}
        </div>
      </div>
      {view === "code" ? (
        <CodeView lang={lang} code={code} incomplete={false} bare />
      ) : error ? (
        <div role="alert" className="space-y-2 p-3 text-sm">
          <p className="text-muted-foreground">{t.blockFailed(error)}</p>
          {sendText ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => sendText(blockRepairMessage(lang, error))}
            >
              {t.askFix()}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className={cn("p-3", kind === "html" && "p-0")}>
          {kind === "mermaid" ? (
            <MermaidView code={code} onSvg={setSvg} onError={setError} />
          ) : kind === "svg" ? (
            <SvgView code={code} onSvg={setSvg} onError={setError} />
          ) : kind === "html" ? (
            <div className="flex h-96 flex-col">
              <DataAppViewer html={code} canExport />
            </div>
          ) : (
            <MessageResponse components={markdownComponents}>{code}</MessageResponse>
          )}
        </div>
      )}
    </div>
  );
}
