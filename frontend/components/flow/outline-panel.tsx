"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { CopyPlus, Pencil } from "lucide-react";
import { Trash2 } from "@/components/icons/animated";
import type { Node } from "@xyflow/react";

import type { FlowNodeData } from "@/components/flow/flow-node";
import { PanelShell } from "@/components/flow/panel-shell";
import { Button } from "@/components/ui/button";
import { isBoundary, NODE_ICONS, NODE_META } from "@/lib/flow-types";
import { cn } from "@/lib/utils";

const DOT: Record<string, string> = {
  success: "bg-success",
  failed: "bg-destructive",
  running: "bg-primary animate-pulse",
  skipped: "bg-muted-foreground/40",
};

interface Props {
  nodes: Node<FlowNodeData>[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onEdit: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
}







export function OutlinePanel({
  nodes,
  selectedId,
  onSelect,
  onEdit,
  onDuplicate,
  onDelete,
}: Props) {
  const { locale: uiLocale } = useLocale();


  const names = nodes.map((n) => n.data.label);
  return (
    <PanelShell
      title={translate("host:m_99c21e9991d3")}
      hint={translate("host:m_3a8818d23ef4", { v0: nodes.length })}
    >
      <div className="p-1.5">
        {nodes.length === 0 ? (
          <p className="text-muted-foreground px-2 py-6 text-center text-xs">
            {" "}
            {translate("host:m_44cec4751b26")}{" "}
          </p>
        ) : null}
        {nodes.map((node) => {
          const Icon = NODE_ICONS[node.data.kind];
          const active = node.id === selectedId;
          return (
            <div
              key={node.id}
              className={cn(
                "group flex h-8 cursor-pointer items-center gap-2 rounded-sm px-2",
                active ? "bg-sidebar-accent text-sidebar-accent-foreground" : "hover:bg-muted/60",
              )}
              onClick={() => onSelect(node.id)}
            >
              <Icon className="size-3.5 shrink-0 opacity-70" />
              <span className="truncate text-xs">
                {localizedRecordField(node.data, "label", uiLocale)}
              </span>

              {names.filter((n) => n === node.data.label).length > 1 ? (
                <span className="figure text-muted-foreground/70 shrink-0 text-[10px]">
                  {node.id}
                </span>
              ) : null}
              {node.data.runStatus ? (
                <span
                  className={cn("size-1.5 shrink-0 rounded-full", DOT[node.data.runStatus])}
                  title={node.data.runError ?? node.data.runNote ?? node.data.runStatus}
                />
              ) : null}
              <span className="text-muted-foreground ml-auto shrink-0 text-[10px] group-hover:hidden">
                {localizedRecordField(NODE_META[node.data.kind], "label", uiLocale)}
              </span>

              {isBoundary(node.data.kind) ? (
                <span className="ml-auto hidden shrink-0 items-center group-hover:flex">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={translate("host:m_8843fb3fb1b2")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit(node.id);
                    }}
                  >
                    <Pencil className="size-3" />
                  </Button>
                </span>
              ) : (
                <span className="ml-auto hidden shrink-0 items-center group-hover:flex">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={translate("host:m_8843fb3fb1b2")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit(node.id);
                    }}
                  >
                    <Pencil className="size-3" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={translate("host:m_f6825f1e73a1")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicate(node.id);
                    }}
                  >
                    <CopyPlus className="size-3" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive size-6"
                    aria-label={translate("host:m_685e2d0bf82f")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(node.id);
                    }}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </PanelShell>
  );
}
