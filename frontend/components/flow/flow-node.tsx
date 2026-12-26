"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { createContext, useContext, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { MoreHorizontal, SquareChevronRight, Zap } from "lucide-react";

import { NodeMenu, type NodeMenuHandlers } from "@/components/flow/node-menu";
import { Badge } from "@/components/ui/badge";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { isBoundary, NODE_ICONS, NODE_META, summarize, type NodeKind } from "@/lib/flow-types";
import { cn } from "@/lib/utils";


export type RunStatus =
  "queued" | "running" | "waiting" | "success" | "failed" | "skipped" | "cancelled";

export interface FlowNodeData extends Record<string, unknown> {
  kind: NodeKind;
  version?: string;
  label: string;
  config: Record<string, unknown>;
  retry?: { attempts?: number; interval_seconds?: number };

  request_timeout_seconds?: number;

  runStatus?: RunStatus;
  runNote?: string;
  runError?: string;

  cached?: boolean;
}







export interface FlowNodeActions extends NodeMenuHandlers {
  onRename: (id: string, label: string) => void;
}

const ActionsContext = createContext<FlowNodeActions | null>(null);
export const FlowNodeActionsProvider = ActionsContext.Provider;

const RUN_STYLE: Record<RunStatus, string> = {
  queued: "border-dashed border-muted-foreground/40",
  running: "border-primary ring-primary/20 ring-2",

  waiting: "border-primary/60 border-dashed ring-primary/10 ring-2",
  success: "border-success/60",
  failed: "border-destructive ring-destructive/25 ring-2",
  skipped: "border-border opacity-45",


  cancelled: "border-muted-foreground/50 border-dashed opacity-70",
};

export function FlowNode(props: NodeProps) {
  const { locale: uiLocale } = useLocale();

  const handlers = useContext(ActionsContext);
  const node = props.data as FlowNodeData;

  if (!handlers) return <NodeBody {...props} />;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div>
          <NodeBody {...props} />
        </div>
      </ContextMenuTrigger>
      <NodeMenu id={props.id} kind={node.kind} handlers={handlers} variant="context" />
    </ContextMenu>
  );
}

function NodeBody({ id, data, selected }: NodeProps) {
  const { locale: uiLocale } = useLocale();

  const node = data as FlowNodeData;
  const Icon = NODE_ICONS[node.kind];
  const handlers = useContext(ActionsContext);
  const boundary = isBoundary(node.kind);
  const [renaming, setRenaming] = useState(false);




  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div
      data-slot="workspace-cell"
      data-cell-kind="flow"
      className={cn(
        "bg-card group/node relative w-72 rounded-md border shadow-sm transition-colors",
        node.runStatus ? RUN_STYLE[node.runStatus] : "border-border",
        selected && !node.runStatus && "ring-primary/25 ring-2",
        boundary && "w-56",
      )}
    >
      {node.kind !== "start" ? (
        <Handle type="target" position={Position.Top} className="!size-2" />
      ) : null}

      <div
        data-slot="workspace-panel-header"
        className="flex items-center gap-1.5 border-b px-2.5 py-2"
      >
        {node.runStatus === "running" || node.runStatus === "waiting" ? (
          <Spinner className="text-primary size-4 shrink-0" />
        ) : (
          <Icon
            className={cn(
              "size-4 shrink-0",
              node.runStatus === "failed" ? "text-destructive" : "text-muted-foreground",
            )}
          />
        )}



        {renaming ? (
          <input
            autoFocus
            className="border-primary min-w-0 flex-1 rounded-sm border px-1 text-sm font-medium outline-none"
            defaultValue={node.label}
            onBlur={(e) => {
              handlers?.onRename(id, e.target.value.trim() || node.label);
              setRenaming(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setRenaming(false);
            }}
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <span
            className="min-w-0 flex-1 truncate text-sm font-medium"
            title={translate("host:m_0c829d2ccc73")}
            onDoubleClick={() => handlers && setRenaming(true)}
          >
            {localizedRecordField(node, "label", uiLocale)}
          </span>
        )}

        {node.cached && !node.runStatus ? (
          <span
            className="bg-success/70 size-1.5 shrink-0 rounded-full"
            title={translate("host:m_730a87063ede")}
          />
        ) : null}
        <Badge variant="secondary" className="h-4 shrink-0 rounded-sm px-1 text-[10px]">
          {localizedRecordField(NODE_META[node.kind], "label", uiLocale)}
        </Badge>



        {handlers ? (
          <span
            className={cn(
              "shrink-0 items-center",
              menuOpen ? "flex" : "hidden group-hover/node:flex",
            )}
          >
            {boundary ? null : (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground hover:text-foreground hover:bg-muted size-6 rounded-sm"
                      aria-label={translate("host:m_34b2db9152dc")}
                      disabled={handlers.canRun === false || handlers.busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        handlers.onRunUntil(id);
                      }}
                    >
                      <SquareChevronRight className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top">{translate("host:m_faf5b7c2e8ff")}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground hover:text-foreground hover:bg-muted size-6 rounded-sm"
                      aria-label={translate("host:m_8f2550f55d58")}
                      disabled={handlers.canRun === false || handlers.busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        handlers.onDebugNode(id);
                      }}
                    >
                      <Zap className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top"> {translate("host:m_717d4e0b4f59")} </TooltipContent>
                </Tooltip>
              </>
            )}
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-foreground hover:bg-muted size-6 rounded-sm"
                  aria-label={translate("host:m_e6766d6af9e9")}
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreHorizontal className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <NodeMenu id={id} kind={node.kind} handlers={handlers} variant="dropdown" />
            </DropdownMenu>
          </span>
        ) : null}
      </div>

      <p className="figure text-muted-foreground truncate px-3 py-1.5 text-[11px]">
        {summarize(node.kind, node.config)}
      </p>

      {node.runStatus === "running" ? (
        <p className="text-primary border-t px-3 py-1.5 text-[11px]">
          {translate("host:m_f362c18b54e0")}
        </p>
      ) : node.runStatus === "waiting" ? (
        <p className="text-primary border-t px-3 py-1.5 text-[11px]">
          {node.runNote || translate("host:m_539ba6a37638")}
        </p>
      ) : node.runNote || node.runError ? (
        <p
          className={cn(
            "border-t px-3 py-1.5 text-[11px]",
            node.runError ? "text-destructive" : "text-success-foreground",
          )}
        >
          {node.runError ?? node.runNote}
        </p>
      ) : null}


      {node.kind === "condition" ? (
        <>
          <Handle
            type="source"
            id="true"
            position={Position.Bottom}
            style={{ left: "30%" }}
            className="!bg-success !size-2.5"
          />
          <Handle
            type="source"
            id="false"
            position={Position.Bottom}
            style={{ left: "70%" }}
            className="!bg-destructive !size-2.5"
          />
          <div className="text-muted-foreground flex justify-between px-3 pb-1 text-[10px]">
            <span className="translate-x-1">true</span>
            <span className="-translate-x-1">false</span>
          </div>
        </>
      ) : node.kind !== "end" ? (
        <Handle type="source" position={Position.Bottom} className="!size-2" />
      ) : null}
    </div>
  );
}
