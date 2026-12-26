"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import type { Node } from "@xyflow/react";

import type { FlowNodeData } from "@/components/flow/flow-node";
import { GlobalErrorHandlers } from "@/components/flow/global-error-handlers";
import { PanelShell } from "@/components/flow/panel-shell";
import type { ErrorHandler } from "@/lib/contracts.gen";
import type { ChangeRef } from "@/lib/hooks";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { NODE_ICONS } from "@/lib/flow-types";
import { cn } from "@/lib/utils";

export interface NodeRetry {
  attempts?: number;
  interval_seconds?: number;
}

interface Props {
  nodes: Node<FlowNodeData>[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onChangeRetry: (id: string, retry: NodeRetry | undefined) => void;
  workflowId: string;
  handlers: ErrorHandler[];
  onChangeHandlers: (next: ErrorHandler[]) => void;
  change?: ChangeRef | null;
}

const OPTIONS = ["0", "1", "2", "3", "5"];







export function ErrorPanel({
  nodes,
  selectedId,
  onSelect,
  onChangeRetry,
  workflowId,
  handlers,
  onChangeHandlers,
  change,
}: Props) {
  const { locale: uiLocale } = useLocale();

  return (
    <PanelShell title={translate("host:m_c0a31374c42c")} hint={translate("host:m_ac69723f5b1d")}>
      <GlobalErrorHandlers
        workflowId={workflowId}
        handlers={handlers}
        onChange={onChangeHandlers}
        change={change}
      />
      <div className="p-1.5">
        <p className="text-muted-foreground px-2 pb-1.5 text-[11px]">
          {" "}
          {translate("host:m_84b33045fc32")}{" "}
        </p>
        {nodes.length === 0 ? (
          <p className="text-muted-foreground px-2 py-6 text-center text-xs">
            {translate("host:m_ff4f5ce9593b")}
          </p>
        ) : null}
        {nodes.map((node) => {
          const Icon = NODE_ICONS[node.data.kind];
          const retry = (node.data.retry ?? {}) as NodeRetry;
          const attempts = retry.attempts ?? 0;
          return (
            <div
              key={node.id}
              className={cn(
                "cursor-pointer rounded-sm px-2 py-1.5",
                node.id === selectedId ? "bg-sidebar-accent" : "hover:bg-muted/60",
              )}
              onClick={() => onSelect(node.id)}
            >
              <div className="flex items-center gap-2">
                <Icon className="size-3.5 shrink-0 opacity-70" />
                <span className="truncate text-xs">
                  {localizedRecordField(node.data, "label", uiLocale)}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-1.5 pl-5.5">
                <Select
                  value={String(attempts)}
                  onValueChange={(v) =>
                    onChangeRetry(
                      node.id,
                      v === "0"
                        ? undefined
                        : {
                            attempts: Number(v),
                            interval_seconds: retry.interval_seconds ?? 2,
                          },
                    )
                  }
                >
                  <SelectTrigger size="sm" className="h-7 w-24 text-xs" onClick={stop}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {OPTIONS.map((o) => (
                      <SelectItem key={o} value={o}>
                        {o === "0"
                          ? translate("host:m_4e89cef21281")
                          : translate("host:m_888706bc8666", { v0: o })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {attempts > 0 ? (
                  <>
                    <Input
                      size="sm"
                      className="figure w-14 text-xs"
                      type="number"
                      min={0.1}
                      max={60}
                      step={0.5}
                      value={retry.interval_seconds ?? 2}
                      onClick={stop}
                      onChange={(e) =>
                        onChangeRetry(node.id, {
                          attempts,
                          interval_seconds: Number(e.target.value) || 2,
                        })
                      }
                    />
                    <span className="text-muted-foreground text-[10px]">
                      {translate("host:m_a0d9bccaab61")}
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <div className="text-muted-foreground space-y-1.5 border-t p-3 text-[11px] leading-snug">
        <p className="text-foreground font-medium">{translate("host:m_af60f32690a3")}</p>
        <p>{translate("host:m_d10bc1c6ad9d")}</p>
        <p>{translate("host:m_6541c6b73c53")}</p>
        <p>{translate("host:m_f5ab0d6a9042")}</p>
        <p className="pt-1"> {translate("host:m_5206bd1230e1")} </p>
      </div>
    </PanelShell>
  );
}


function stop(e: React.MouseEvent) {
  e.stopPropagation();
}
