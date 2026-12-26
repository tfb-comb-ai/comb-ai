"use client";

import { LayoutGrid } from "lucide-react";
import { pt as portalText } from "@/lib/portal-text";
import {
  Activity,
  BookmarkPlus,
  Check,
  Code,
  Ellipsis,
  FileDown,
  LayoutTemplate,
  Maximize2,
  Monitor,
  MessageSquareText,
  MousePointerClick,
  Palette,
  PencilRuler,
  Share2,
  Smartphone,
  SquareDashedMousePointer,
  X,
} from "lucide-react";
import { Download, Eye, History, RefreshCw } from "@/components/icons/animated";
import type { ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ev } from "@/lib/assistant/edit-v2-text";
import { pe } from "@/lib/assistant/page-edit-text";
import { t } from "@/lib/assistant/text";
import type { PickMode } from "@/lib/assistant/use-page-pick";
import type { PageStyle } from "@/lib/page-kit";
import { gt } from "@/lib/page-gallery/text";

export type { PickMode };


function Tool({
  label,
  active,
  className,
  ...props
}: { label: string; active?: boolean } & Omit<ComponentProps<typeof Button>, "aria-label">) {
  return (
    <Button
      type="button"
      variant={active ? "secondary" : "ghost"}
      size="icon-sm"
      className={`rounded-full ${className ?? ""}`}
      aria-label={label}
      aria-pressed={active}
      title={label}
      {...props}
    />
  );
}







export function PageToolbar({
  readOnly,
  picking,
  onPicking,
  editing,
  onEdit,
  mobile,
  onMobile,
  tab,
  onTab,
  onReload,
  onHistory,
  historyOpen,
  onStatus,
  statusOpen,
  statusErrors,
  styles,
  currentStyle,
  stylePending,
  onStyle,
  onShare,
  onDownload,
  onExportOffline,
  onSaveTemplate,
  onSaveVersion,
  onPublishToCenter,
  onFullscreen,
  onClose,
  onNotes,
  notesOpen,
  notesCount,
}: {

  onNotes?: () => void;
  notesOpen?: boolean;
  notesCount?: number;
  readOnly: boolean;
  picking: PickMode | null;

  onPicking: (mode: PickMode | null) => void;

  editing?: boolean;
  onEdit?: (on: boolean) => void;

  mobile?: boolean;
  onMobile?: (on: boolean) => void;
  tab: "preview" | "code";
  onTab: (tab: "preview" | "code") => void;
  onReload: () => void;
  onHistory?: () => void;
  historyOpen?: boolean;

  onStatus?: () => void;
  statusOpen?: boolean;
  statusErrors?: number;

  styles?: PageStyle[];
  currentStyle?: string;
  stylePending?: boolean;
  onStyle?: (id: string) => void;
  onShare?: () => void;
  onDownload: () => void;

  onExportOffline?: () => void;

  onSaveTemplate?: () => void;

  onSaveVersion?: () => void;

  onPublishToCenter?: () => void;
  onFullscreen: () => void;
  onClose: () => void;
}) {
  const preview = tab === "preview";
  const toggle = (
    <Tool
      label={preview ? t.codeFileName() : t.preview()}
      active={!preview}
      data-tool="code"
      onClick={() => onTab(preview ? "code" : "preview")}
    >
      {preview ? <Code /> : <Eye />}
    </Tool>
  );
  const history = onHistory ? (
    <Tool label={t.versionHistory()} active={historyOpen} data-tool="history" onClick={onHistory}>
      <History />
    </Tool>
  ) : null;
  const status = onStatus ? (
    <Tool
      label={t.runStatus()}
      active={statusOpen}
      data-tool="status"
      data-errors={statusErrors || undefined}
      className="relative"
      onClick={onStatus}
    >
      <Activity />
      {statusErrors ? (
        <span className="bg-destructive absolute top-1 right-1 size-1.5 rounded-full" />
      ) : null}
    </Tool>
  ) : null;
  return (
    <div


      className={`bg-background/90 absolute ${editing ? "top-1" : "top-3"} right-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-0.5 overflow-x-auto rounded-full border p-1 shadow-md backdrop-blur`}
      role="toolbar"
      data-slot="page-toolbar"
    >
      {readOnly ? (
        <>
          {toggle}
          {history}
          {status}
          <Tool label={t.fullscreen()} data-tool="fullscreen" onClick={onFullscreen}>
            <Maximize2 />
          </Tool>
          <Tool label={t.close()} data-tool="close" onClick={onClose}>
            <X />
          </Tool>
        </>
      ) : (
        <>


          <Button
            type="button"
            size="sm"
            variant={picking ? "default" : "outline"}
            className={`h-7 rounded-full px-3 text-xs font-medium ${picking ? "" : "border-primary/50 text-primary"}`}
            aria-pressed={picking !== null}
            title={t.pickHintClick()}
            disabled={!preview}
            data-tool="pick"
            onClick={() => onPicking(picking ? null : "click")}
          >
            <MousePointerClick className="size-3.5" />
            {t.requestChange()}
          </Button>
          {onEdit ? (

            <Tool
              label={editing ? pe.exitEdit() : `${pe.edit()}：${pe.editHint()}`}
              active={editing}
              disabled={!preview}
              data-tool="edit"
              onClick={() => onEdit(!editing)}
            >
              <PencilRuler />
            </Tool>
          ) : null}
          <Tool
            label={t.boxModules()}
            active={picking === "box"}
            disabled={!preview}
            data-tool="box"
            onClick={() => onPicking(picking === "box" ? null : "box")}
          >
            <SquareDashedMousePointer />
          </Tool>
          {onNotes ? (
            <Tool
              label={ev.notes()}
              active={notesOpen}
              data-tool="notes"
              className="relative"
              onClick={onNotes}
            >
              <MessageSquareText />
              {notesCount ? (
                <span className="absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full bg-orange-500 px-0.5 text-[9px] leading-3.5 text-white tabular-nums">
                  {notesCount}
                </span>
              ) : null}
            </Tool>
          ) : null}
          {toggle}
          {onMobile ? (
            <Tool
              label={mobile ? pe.desktopPreview() : pe.mobilePreview()}
              active={mobile}
              disabled={!preview}
              data-tool="device"
              onClick={() => onMobile(!mobile)}
            >
              {mobile ? <Monitor /> : <Smartphone />}
            </Tool>
          ) : null}
          <Tool label={t.reloadPage()} disabled={!preview} data-tool="reload" onClick={onReload}>
            <RefreshCw />
          </Tool>
          {history}
          {status}
          {styles?.length && onStyle ? (

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Tool
                  label={t.changeStyle()}
                  disabled={stylePending}
                  data-slot="artifact-style"
                  data-tool="style"
                >
                  <Palette />
                </Tool>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="max-h-[min(70vh,560px)] w-64 overflow-y-auto"
              >
                <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
                  {t.changeStyleNote()}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {styles.map((style) => {
                  const current = currentStyle === style.id;
                  return (
                    <DropdownMenuItem
                      key={style.id}
                      data-style-option={style.id}
                      aria-checked={current}
                      disabled={current}
                      onSelect={() => onStyle(style.id)}
                    >
                      <span className="flex shrink-0 overflow-hidden rounded-sm border">
                        {style.swatches.map((color, index) => (
                          <i key={index} className="block h-4 w-2" style={{ background: color }} />
                        ))}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{style.name}</span>
                      {current ? <Check className="size-4" aria-hidden /> : null}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {onShare ? (
            <Tool
              label={t.shareThisVersion()}
              data-slot="share-version"
              data-tool="share"
              onClick={onShare}
            >
              <Share2 />
            </Tool>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Tool label={t.moreActions()} data-tool="more">
                <Ellipsis />
              </Tool>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onDownload}>
                <Download />
                {t.downloadSourceFile()}
              </DropdownMenuItem>
              {onExportOffline ? (
                <DropdownMenuItem data-action="export-offline" onSelect={onExportOffline}>
                  <FileDown />
                  {t.exportOfflineHtml()}
                </DropdownMenuItem>
              ) : null}
              {onSaveVersion ? (
                <DropdownMenuItem data-action="save-version" onSelect={onSaveVersion}>
                  <BookmarkPlus />
                  {t.saveAsVersion()}
                </DropdownMenuItem>
              ) : null}
              {onPublishToCenter ? (
                <DropdownMenuItem data-action="publish-to-center" onSelect={onPublishToCenter}>
                  <LayoutGrid />
                  {portalText.publishTitle()}
                </DropdownMenuItem>
              ) : null}
              {onSaveTemplate ? (
                <DropdownMenuItem data-action="save-template" onSelect={onSaveTemplate}>
                  <LayoutTemplate />
                  {gt.saveAsTemplate()}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={onFullscreen}>
                <Maximize2 />
                {t.fullscreen()}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onClose}>
                <X />
                {t.close()}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </div>
  );
}
