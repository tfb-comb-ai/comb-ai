"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useRef } from "react";
import { Handle, NodeResizer, Position, type Node, type NodeProps } from "@xyflow/react";
import { Badge } from "@/components/ui/badge";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { CopyPlus, Pencil } from "lucide-react";
import { Copy, Trash2 } from "@/components/icons/animated";
import { cn } from "@/lib/utils";

export type TableNodeData = {
  name: string;
  title?: string;
  dataset: string;
  role: string;
  severity: "error" | "warning" | "info" | null;
  isolated: boolean;

  root: boolean;
  dimmed: boolean;
  columns: { name: string; physicalType: string; primary: boolean }[];

  highlighted: string[];

  sized: boolean;
  onResize: (width: number, height: number) => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onCopyName: () => void;
  onDelete: () => void;
  actionsDisabled: boolean;
};

const MAX_ROWS = 10;
const ROW = 24;
const HEADER = 96;





export function visibleRowCount(rows: Pick<TableNodeData, "columns">, height?: number): number {
  if (height) return Math.max(1, Math.floor((height - HEADER) / ROW));
  return Math.max(1, Math.min(rows.columns.length, MAX_ROWS));
}

const DOT = {
  error: "bg-destructive",
  warning: "bg-warning",
  info: "bg-sky-500",
} as const;
const DOT_LABEL = {
  get error() {
    return translate("host:m_7deaf76d44fa");
  },
  get warning() {
    return translate("host:m_36fb22fd245a");
  },
  get info() {
    return translate("host:m_ff8f561ecee9");
  },
} as const;


function Ports({ id, connectable = true }: { id: string; connectable?: boolean }) {
  const { locale: uiLocale } = useLocale();

  const hidden = connectable ? undefined : "pointer-events-none opacity-0";
  return (
    <>
      <Handle
        type="source"
        position={Position.Left}
        id={`${id}:left`}
        isConnectable={connectable}
        className={hidden}
      />
      <Handle
        type="source"
        position={Position.Right}
        id={`${id}:right`}
        isConnectable={connectable}
        className={hidden}
      />
    </>
  );
}

export function TableNode({ data, selected, isConnectable }: NodeProps<Node<TableNodeData>>) {
  const { locale: uiLocale } = useLocale();
  const list = useRef<HTMLDivElement>(null);
  const highlighted = data.highlighted.join("\0");


  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>("[data-highlighted]");
    if (!box || !row) return;
    if (
      row.offsetTop < box.scrollTop ||
      row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight
    )
      box.scrollTop = row.offsetTop - box.clientHeight / 2;
  }, [highlighted, data.columns.length]);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          data-slot="workspace-cell"
          data-cell-kind="model"
          className={cn(


            "bg-card text-card-foreground flex flex-col rounded-lg border shadow-sm outline-2 outline-transparent transition-[opacity,outline-color,box-shadow] hover:shadow-md",
            "animate-in fade-in-0 zoom-in-95 duration-200 motion-reduce:animate-none",
            selected && "outline-primary shadow-md",
            data.sized ? "h-full w-full" : "w-64",
            data.dimmed && "opacity-30",
          )}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <NodeResizer
            isVisible={selected}
            minWidth={200}
            minHeight={120}
            onResizeEnd={(_, size) => data.onResize(size.width, size.height)}
          />
          <div
            data-slot="workspace-panel-header"
            className="relative flex shrink-0 flex-col gap-1 border-b p-3"
          >

            <Ports id="__table" connectable={false} />
            <div className="flex min-w-0 items-center gap-1.5">
              {data.severity && (
                <span
                  role="img"
                  aria-label={DOT_LABEL[data.severity]}
                  className={cn("size-2 shrink-0 rounded-full", DOT[data.severity])}
                />
              )}
              <strong className="truncate text-sm">{data.title || data.name}</strong>
              {data.title && data.title !== data.name && (
                <span className="text-muted-foreground truncate font-mono text-xs">
                  {localizedRecordField(data, "name", uiLocale)}
                </span>
              )}
            </div>
            <span className="text-muted-foreground truncate text-xs">{data.dataset}</span>
            {(data.root || data.role || data.isolated) && (
              <div className="flex flex-wrap gap-1">
                {data.root && <Badge>{translate("host:m_092e4d5a181e")}</Badge>}
                {data.role && <Badge variant="outline">{data.role}</Badge>}
                {data.isolated && (
                  <Badge variant="secondary" title={translate("host:m_30a8770445b9")}>
                    {" "}
                    {translate("host:m_6b75a3539312")}{" "}
                  </Badge>
                )}
              </div>
            )}
          </div>


          <div
            ref={list}
            className={cn(
              "nowheel relative overflow-y-auto px-1 py-2",
              data.sized ? "min-h-0 flex-1" : "max-h-64",
            )}
          >
            {data.columns.map((col) => (
              <div
                key={col.name}
                data-highlighted={data.highlighted.includes(col.name) || undefined}
                className={cn(
                  "relative flex items-center justify-between gap-2 px-3 py-1 text-xs",
                  data.highlighted.includes(col.name) && "bg-primary/15 font-medium",
                )}
              >
                <Ports id={col.name} connectable={isConnectable} />
                <span
                  className="truncate"
                  title={col.primary ? translate("host:m_ecfc9d2e0157") : undefined}
                >
                  {col.primary ? "◆ " : ""}
                  {localizedRecordField(col, "name", uiLocale)}
                </span>
                <span className="text-muted-foreground shrink-0">{col.physicalType}</span>
              </div>
            ))}
            {!data.columns.length && (
              <p className="text-muted-foreground px-3 py-1 text-xs">
                {translate("host:m_7b253ff8b596")}
              </p>
            )}
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <ContextMenuLabel className="text-muted-foreground truncate text-xs">
          {localizedRecordField(data, "name", uiLocale)}
        </ContextMenuLabel>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={data.onEdit}>
          <Pencil /> {translate("host:m_f42b3b863502")}{" "}
        </ContextMenuItem>
        <ContextMenuItem disabled={data.actionsDisabled} onSelect={data.onDuplicate}>
          <CopyPlus /> {translate("host:m_63a7dbc1f652")}{" "}
        </ContextMenuItem>
        <ContextMenuItem onSelect={data.onCopyName}>
          <Copy /> {translate("host:m_ce8200acaf36")}{" "}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          disabled={data.actionsDisabled}
          onSelect={data.onDelete}
        >
          <Trash2 /> {translate("host:m_4375ce5c1e2a")}{" "}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
