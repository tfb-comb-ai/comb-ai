"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

import type { FlowNodeData } from "@/components/flow/flow-node";
import { ResultPanes } from "@/components/flow/result-panes";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { FlowRunResult, StepResult } from "@/lib/contracts.gen";
import { cn } from "@/lib/utils";

interface Props {
  workflowId: string;
  result: FlowRunResult | null;
  selected: { id: string; data: FlowNodeData } | null;


  cachedIds: Set<string>;

  runToken: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectNode: (id: string) => void;

  defaults: Record<string, string>;

  params: Record<string, string>;
  onParamsChange: (next: Record<string, string>) => void;
  busy: boolean;
  onRunAll: () => void;
}







export function DebugDock({
  workflowId,
  result,
  selected,
  cachedIds,
  runToken,
  open,
  onOpenChange,
  onSelectNode,
  defaults,
  params,
  onParamsChange,
  busy,
  onRunAll,
}: Props) {
  const { locale: uiLocale } = useLocale();

  const [expanded, setExpanded] = useState(false);
  const steps = result?.steps ?? [];
  const mine = steps.find((s) => s.node_id === selected?.id) ?? null;
  const paramKeys = Object.keys(defaults);
  const changed = Object.keys(params).length;

  return (
    <div
      data-slot="workspace-panel"
      data-panel-kind="results"
      className="flex shrink-0 flex-col border-t"
    >
      <Tabs defaultValue="debug" className="gap-0">
        <div
          data-slot="workspace-panel-header"
          className="flex h-9 shrink-0 items-center gap-1 px-2"
        >
          <TabsList className="h-7 bg-transparent p-0">
            <TabsTrigger value="debug" className="h-7 px-2 text-xs">
              {" "}
              {translate("host:m_a3ba53fadbae")}{" "}
            </TabsTrigger>
            <TabsTrigger value="result" className="h-7 px-2 text-xs">
              {" "}
              {translate("host:m_bb7ef73495dd")}{" "}
            </TabsTrigger>
            <TabsTrigger value="log" className="h-7 px-2 text-xs">
              {" "}
              {translate("host:m_7dbac1c20f23")}{" "}
            </TabsTrigger>
          </TabsList>
          <div className="ml-auto flex items-center gap-2">
            {result ? <StatusBadge status={result.status} /> : null}
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={
                open ? translate("host:m_4d2bca7e99f0") : translate("host:m_ee63a76d6239")
              }
              onClick={() => onOpenChange(!open)}
            >
              {open ? <ChevronDown /> : <ChevronUp />}
            </Button>
          </div>
        </div>

        {open ? (
          <div className="h-56 min-h-0 border-t">
            <TabsContent value="debug" className="m-0 h-full">
              <ScrollArea className="h-full">
                {paramKeys.length > 0 ? (
                  <div className="space-y-1.5 border-b p-2">




                    <div className="flex items-center gap-2">
                      <p className="text-muted-foreground text-[11px]">
                        {" "}
                        {translate("host:m_10932dd38135")}{" "}
                      </p>
                      {changed > 0 ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="ml-auto h-5 px-1.5 text-[10px]"
                          onClick={() => onParamsChange({})}
                        >
                          {" "}
                          {translate("host:m_18f98ee5e44d")} {changed}{" "}
                          {translate("host:m_49ccde43a154")}{" "}
                        </Button>
                      ) : null}
                    </div>
                    {paramKeys.map((key) => (
                      <div key={key} className="flex items-center gap-2">
                        <span className="figure text-muted-foreground w-28 shrink-0 truncate text-[11px]">
                          {key}
                        </span>
                        <Input
                          className={cn(
                            "figure h-7 text-xs",
                            params[key] !== undefined && "border-primary",
                          )}
                          placeholder={defaults[key] || translate("host:m_2de7e6286119")}
                          value={params[key] ?? ""}
                          onChange={(e) => {
                            const next = { ...params };
                            if (e.target.value === "") delete next[key];
                            else next[key] = e.target.value;
                            onParamsChange(next);
                          }}
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
                {steps.length === 0 ? (
                  <Hint>
                    {" "}
                    {translate("host:m_12efe944b19b")}{" "}
                    <Button
                      variant="link"
                      className="h-auto p-0 text-xs"
                      disabled={busy}
                      onClick={onRunAll}
                    >
                      {" "}
                      {translate("host:m_61c1035f2648")}{" "}
                    </Button>{" "}
                    {translate("host:m_08d838e3d4c2")}{" "}
                  </Hint>
                ) : (
                  <div className="p-1.5">
                    {steps.map((step) => (
                      <StepRow
                        key={step.node_id}
                        step={step}
                        active={step.node_id === selected?.id}
                        onClick={() => onSelectNode(step.node_id)}
                      />
                    ))}
                  </div>
                )}
              </ScrollArea>
            </TabsContent>

            <TabsContent value="result" className="m-0 h-full">
              {!selected ? (
                <Hint>{translate("host:m_079a7c3a8b99")}</Hint>
              ) : !mine && !cachedIds.has(selected.id) ? (
                <Hint>
                  「{localizedRecordField(selected.data, "label", uiLocale)}
                  {translate("host:m_0e5e07a39248")}
                </Hint>
              ) : (
                <ResultPanes
                  className="h-full"
                  workflowId={workflowId}
                  nodeId={selected.id}
                  label={selected.data.label}
                  runToken={runToken}
                  note={
                    mine
                      ? mine.error
                        ? `${mine.note} — ${mine.error}`
                        : mine.note
                      : selected.data.runNote
                  }
                  onExpand={() => setExpanded(true)}
                />
              )}
            </TabsContent>

            <TabsContent value="log" className="m-0 h-full">
              <ScrollArea className="h-full">
                {steps.length === 0 ? (
                  <Hint>{translate("host:m_12efe944b19b")}</Hint>
                ) : (
                  <pre className="figure p-3 text-[11px] leading-relaxed">
                    {logLines(result!).join("\n")}
                  </pre>
                )}
                <ScrollBar orientation="horizontal" />
              </ScrollArea>
            </TabsContent>
          </div>
        ) : null}
      </Tabs>




      {expanded && selected ? (
        <Dialog open onOpenChange={(next) => setExpanded(next)}>
          <DialogContent className="flex h-[82vh] max-h-[860px] w-[min(1400px,96vw)] flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
            <DialogHeader className="px-4 py-3">
              <DialogTitle className="text-sm">
                「{localizedRecordField(selected.data, "label", uiLocale)}
                {translate("host:m_e49670b12272")}
              </DialogTitle>
              <DialogDescription className="text-xs">
                {" "}
                {translate("host:m_e8c9823fce11")}{" "}
              </DialogDescription>
            </DialogHeader>
            <ResultPanes
              className="min-h-0 flex-1 border-t"
              workflowId={workflowId}
              nodeId={selected.id}
              label={selected.data.label}
              runToken={runToken}
              note={mine?.note}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  const { locale: uiLocale } = useLocale();

  return <p className="text-muted-foreground p-3 text-xs leading-snug">{children}</p>;
}

function StepRow({
  step,
  active,
  onClick,
}: {
  step: StepResult;
  active: boolean;
  onClick: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "block w-full rounded-sm px-2 py-1.5 text-left",
        active ? "bg-sidebar-accent" : "hover:bg-muted/60",
      )}
    >
      <div className="flex items-center gap-2">
        <StatusBadge status={step.status} />
        <span className="truncate text-xs">{localizedRecordField(step, "label", uiLocale)}</span>
        <span className="figure text-muted-foreground ml-auto shrink-0 text-[10px]">
          {step.row_count == null ? "" : translate("host:m_013f8092e7ca", { v0: step.row_count })}
          {step.duration_ms} ms
        </span>
      </div>
      {step.error || step.note ? (
        <p
          className={cn(
            "mt-0.5 pl-1 text-[11px] leading-snug",
            step.error ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {step.error ?? step.note}
        </p>
      ) : null}
    </button>
  );
}


function logLines(result: FlowRunResult): string[] {
  const lines = [translate("host:m_9d35fbb90876")];
  for (const step of result.steps ?? []) {
    lines.push(translate("host:m_0974404f50a4", { v0: step.label, v1: step.kind }));
    if (step.status === "skipped") {
      lines.push(translate("host:m_623b0ca423f9", { v0: step.note ? `：${step.note}` : "" }));
      continue;
    }
    if (step.error) {
      lines.push(`  [ERR] ${step.error}`);
      continue;
    }
    const rows =
      step.row_count == null ? "" : translate("host:m_5c39bd3f93ba", { v0: step.row_count });
    lines.push(`   [OK] ${step.duration_ms} ms${rows}${step.note ? `，${step.note}` : ""}`);
  }
  lines.push(
    result.status === "success"
      ? translate("host:m_df85c9264d27", {
          v0: result.rows_written,
          v1: result.version_id ? `，版本 ${result.version_id}` : "",
        })
      : translate("host:m_05a9a28ae0a6", { v0: result.error ?? translate("host:m_a1a9da9ee6ed") }),
  );
  return lines;
}
