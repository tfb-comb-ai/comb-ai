"use client";

import { SquareArrowOutUpRight, WrapText } from "lucide-react";
import dynamic from "next/dynamic";
import { Download } from "@/components/icons/animated";
import { useState, type ReactNode } from "react";
import { CodeBlock, CodeBlockCopyButton } from "streamdown";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLocale } from "@/i18n/provider";
import { openCodeTab } from "@/lib/assistant/code-tab-bus";
import { codeFenceMeta } from "@/lib/assistant/code-fence";
import { fv } from "@/lib/file-view-text";
import { t } from "@/lib/assistant/text";
import { saveToDownloadCenter } from "@/lib/download-center";
import { cn } from "@/lib/utils";

const CodeReader = dynamic(() => import("@/components/code/code-reader"), { ssr: false });





export function CodeView({
  lang,
  code,
  incomplete,
  actions,
  notice,
  bare = false,
}: {
  lang: string;
  code: string;
  incomplete: boolean;
  actions?: ReactNode;
  notice?: ReactNode;

  bare?: boolean;
}) {
  const { locale: uiLocale } = useLocale();
  const [expanded, setExpanded] = useState(false);
  const [wrap, setWrap] = useState(false);

  const [dialog, setDialog] = useState(false);
  const meta = codeFenceMeta(lang, code);
  const folded = meta.collapsed && !expanded;

  return (
    <div
      className={cn(!bare && "bg-muted/30 my-3 overflow-hidden rounded-md border")}
      data-slot="assistant-code"
    >
      <div className="text-muted-foreground flex items-center justify-between border-b px-3 py-1 text-xs">
        <span className="font-mono">{meta.label}</span>
        <div className="flex items-center gap-1">
          {actions}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t.wrapLines()}
            title={t.wrapLines()}
            aria-pressed={wrap}
            onClick={() => setWrap((value) => !value)}
          >
            <WrapText className="size-3.5" />
          </Button>
          {!incomplete ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={fv.openInTab()}
              title={fv.openInTab()}
              data-action="code-open-tab"
              onClick={() => {
                if (!openCodeTab({ lang, code })) setDialog(true);
              }}
            >
              <SquareArrowOutUpRight className="size-3.5" />
            </Button>
          ) : null}
          <CodeBlockCopyButton code={code} />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t.downloadCode()}
            title={t.downloadCode()}
            onClick={() =>
              void saveToDownloadCenter(
                code,
                `${t.codeFileName()}.${meta.extension}`,
                "text/plain;charset=utf-8",
              )
            }
          >
            <Download className="size-3.5" />
          </Button>
        </div>
      </div>
      {notice ? (
        <div className="text-muted-foreground border-b px-3 py-1 text-xs">{notice}</div>
      ) : null}
      <div
        className={cn(
          "overflow-x-auto",

          "[&_[data-streamdown=code-block-header]]:hidden [&_[data-streamdown=code-block]]:my-0 [&_[data-streamdown=code-block]]:rounded-none [&_[data-streamdown=code-block]]:border-0 [&_[data-streamdown=code-block]]:p-0",
          wrap && "[&_pre]:break-words [&_pre]:whitespace-pre-wrap",
          folded && "max-h-80 overflow-y-hidden",
        )}
      >
        <CodeBlock code={code} language={lang} isIncomplete={incomplete} lineNumbers={false} />
      </div>
      {dialog ? (
        <Dialog open onOpenChange={(open) => !open && setDialog(false)}>
          <DialogContent
            className="flex h-[80vh] flex-col gap-2 p-4 sm:max-w-5xl"
            data-code-dialog=""
          >
            <DialogHeader>
              <DialogTitle className="font-mono text-sm">{meta.label}</DialogTitle>
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
              <CodeReader path={`code.${meta.extension}`} lang={lang} text={code} />
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
      {meta.collapsed ? (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground w-full border-t py-1 text-xs"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? t.collapse() : t.expandAll()}
        </button>
      ) : null}
    </div>
  );
}
