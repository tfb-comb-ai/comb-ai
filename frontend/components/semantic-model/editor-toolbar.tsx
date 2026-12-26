"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { History, WandSparkles } from "@/components/icons/animated";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/animate-ui/components/radix/tabs";
import { VersionSwitcherPopover, type VersionRow } from "@/components/version-switcher";
import type { SemanticModelIssue } from "@/lib/contracts.gen";

import { IssuesBadge } from "./issues-badge";


export type EditorMode = "canvas" | "code" | "query";


export function EditorToolbar({
  name,
  dirty,
  live = false,
  publishedLabel,
  versionRows,
  onPreviewVersion,
  onOpenHistory,
  issues,
  checking,
  checkError,
  onLocate,
  repair,
  mode,
  onModeChange,
  saving,
  canSave,
  canArrange,
  onBack,
  onEditModel,
  onSave,
  history,
  draftSlot,
  saveLabel,
  onArrange,
  settings,
}: {
  name: string;
  dirty: boolean;

  live?: boolean;

  publishedLabel: string | null;
  versionRows: VersionRow[];
  onPreviewVersion: (artifactId: string) => void;

  onOpenHistory: () => void;
  issues: SemanticModelIssue[];
  checking: boolean;
  checkError?: string;
  onLocate: (path: string[]) => void;

  repair?: { code: string; label: string; canEdit: boolean };
  mode: EditorMode;
  onModeChange: (m: EditorMode) => void;
  saving: boolean;
  canSave: boolean;
  canArrange: boolean;
  onBack: () => void;
  onEditModel: () => void;
  onSave: () => void;

  history?: ReactNode;

  draftSlot?: ReactNode;

  saveLabel?: string;
  onArrange: () => void;

  settings?: ReactNode;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <header
      data-slot="workspace-toolbar"
      className="model-global-header bg-card flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5"
    >
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={translate("host:m_003b36962a8a")}
        onClick={onBack}
      >
        <ArrowLeft />
      </Button>
      <button
        type="button"
        className="max-w-64 min-w-0 truncate text-left text-sm font-semibold hover:underline"
        title={translate("host:m_f869bc625c3b")}
        onClick={onEditModel}
      >
        {name || translate("host:m_5ab69b26eaf8")}
      </button>
      {live && <Badge variant="secondary">{translate("host:m_f395ef2a06a4")}</Badge>}
      {dirty && (
        <Badge variant="outline" className="border-warning/30 text-warning-foreground">
          {translate("host:m_6a1be012c99c")}
        </Badge>
      )}
      <VersionSwitcherPopover
        trigger={
          <Button variant="secondary" size="sm" className="h-6 rounded-full px-2 text-xs">
            {publishedLabel
              ? translate("host:m_8bcdc70b1317", { v0: publishedLabel })
              : translate("host:m_926f4d92408d")}
          </Button>
        }
        draft={{
          label: dirty
            ? translate("host:m_eeefb75df177")
            : translate("common:codeRepo.modelEditor.currentDefinition"),
        }}
        rows={versionRows}
        empty={translate("host:m_de9180b3eabd")}
        onSelect={onPreviewVersion}
      />
      <Button
        variant="ghost"
        size="sm"
        className="h-6 px-2 text-xs"
        data-testid="model-history"
        onClick={onOpenHistory}
      >
        <History /> {translate("host:m_193a768c432a")}
      </Button>
      {settings}
      <IssuesBadge
        issues={issues}
        checking={checking}
        error={checkError}
        onLocate={onLocate}
        repair={repair}
      />
      <Tabs value={mode} onValueChange={(value) => onModeChange(value as EditorMode)}>
        <TabsList aria-label={translate("host:m_400d0e89bf01")} className="h-7!">
          <TabsTrigger value="canvas" className="px-2.5 text-xs">
            {" "}
            {translate("host:m_3906276fd1bd")}{" "}
          </TabsTrigger>
          <TabsTrigger value="code" className="px-2.5 text-xs">
            {" "}
            {translate("host:m_e6f04ffbaa42")}{" "}
          </TabsTrigger>
          <TabsTrigger value="query" className="px-2.5 text-xs">
            {translate("host:m_c1ce3d062d8c")}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        {mode === "canvas" && (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={saving || !canArrange}
              onClick={onArrange}
            >
              <WandSparkles /> {translate("host:m_0a51180a962a")}{" "}
            </Button>
          </>
        )}
        {history}
        <Button variant="outline" size="sm" disabled={saving || !canSave} onClick={onSave}>
          {saving
            ? translate("host:m_ff509c9ba052")
            : (saveLabel ?? translate("common:codeRepo.modelEditor.save"))}
        </Button>
        {draftSlot}
      </div>
    </header>
  );
}
