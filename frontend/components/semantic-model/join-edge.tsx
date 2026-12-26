"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useInternalNode,
  type Edge,
  type EdgeProps,
  type InternalNode,
  type Position,
} from "@xyflow/react";
import { floatingEdge, type Box } from "@/lib/floating-edge";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export type JoinEdgeData = {
  label: string;
  severity: "error" | "warning" | "info" | null;
  dimmed?: boolean;

  offset?: number;
  onDelete?: (edgeId: string) => void;
};

const boxOf = (node: InternalNode | undefined): Box | null =>
  node?.measured.width && node.measured.height
    ? {
        ...node.internals.positionAbsolute,
        width: node.measured.width,
        height: node.measured.height,
      }
    : null;

const STROKE = { error: "var(--destructive)", warning: "var(--warning)" } as const;







export function JoinEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerStart,
  markerEnd,
  style,
  selected,
  interactionWidth,
  data,
}: EdgeProps<Edge<JoinEdgeData>>) {
  const { locale: uiLocale } = useLocale();

  const [hovered, setHovered] = useState(false);

  const from = boxOf(useInternalNode(source));
  const to = boxOf(useInternalNode(target));
  const floating = from && to ? floatingEdge(from, to, data?.offset ?? 0) : null;
  const [path, labelX, labelY] = getBezierPath(
    floating
      ? {
          sourceX: floating.sx,
          sourceY: floating.sy,
          sourcePosition: floating.sourcePosition as Position,
          targetX: floating.tx,
          targetY: floating.ty,
          targetPosition: floating.targetPosition as Position,
        }
      : { sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition },
  );
  const severity = data?.severity ?? null;
  const stroke = selected
    ? "var(--primary)"
    : severity === "error" || severity === "warning"
      ? STROKE[severity]
      : "var(--muted-foreground)";
  const opacity = data?.dimmed ? 0.2 : 1;
  const onDelete = data?.onDelete;

  return (
    <>

      <g onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
        <BaseEdge
          id={id}
          path={path}
          markerStart={markerStart}
          markerEnd={markerEnd}
          interactionWidth={interactionWidth ?? 18}
          style={{ ...style, stroke, strokeWidth: selected ? 2 : 1.5, opacity }}
        />
      </g>
      <EdgeLabelRenderer>
        <div
          className="pointer-events-none absolute flex items-center gap-1"
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            opacity,
          }}
        >
          {data?.label ? (
            <span
              className={cn(
                "bg-card rounded-full border px-1.5 py-px text-[10px] leading-4 whitespace-nowrap shadow-xs",
                selected
                  ? "border-primary text-primary"
                  : severity === "error"
                    ? "border-destructive text-destructive"
                    : severity === "warning"
                      ? "border-warning text-warning-foreground"
                      : "text-muted-foreground",
              )}
            >
              {localizedRecordField(data, "label", uiLocale)}
            </span>
          ) : null}
          {onDelete ? (
            <button
              type="button"
              aria-label={translate("host:m_974b6b5f5705")}
              title={translate("host:m_974b6b5f5705")}
              className={cn(
                "flow-edge-delete border-border bg-card text-muted-foreground hover:border-destructive hover:text-destructive nodrag nopan pointer-events-auto grid size-5 place-items-center rounded-full border shadow-sm transition-opacity hover:opacity-100 focus-visible:opacity-100",
                hovered || selected ? "opacity-100" : "opacity-0",
              )}

              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
              onClick={(event) => {
                event.stopPropagation();
                onDelete(id);
              }}
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
