"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from "@xyflow/react";
import { X } from "lucide-react";







export function FlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
  data,
}: EdgeProps) {
  const { locale: uiLocale } = useLocale();

  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const onDelete = (data as { onDelete?: (id: string) => void } | undefined)?.onDelete;

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />

      <path d={path} fill="none" stroke="transparent" strokeWidth={18} className="peer" />
      {onDelete ? (
        <EdgeLabelRenderer>
          <button
            type="button"
            aria-label={translate("host:m_24f758910119")}
            title={translate("host:m_24f758910119")}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            className="flow-edge-delete border-border bg-card text-muted-foreground hover:border-destructive hover:text-destructive pointer-events-auto absolute grid size-5 place-items-center rounded-full border opacity-0 shadow-sm transition-opacity peer-hover:opacity-100 hover:opacity-100"
            onClick={(event) => {
              event.stopPropagation();
              onDelete(id);
            }}
          >
            <X className="size-3" />
          </button>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
