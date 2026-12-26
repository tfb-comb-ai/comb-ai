"use client";
import { useLocale } from "@/i18n/provider";

import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { useAppearance } from "@/components/appearance/provider";
import { t } from "@/lib/model-editor-text";
import type { Lineage, LineageFlag, LineageNode } from "@/lib/semantic-lineage";
import { cn } from "@/lib/utils";


export const FLAG_STYLE: Record<LineageFlag, string> = {
  filter: "border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  compute: "border-violet-500/60 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  aggregate: "border-sky-500/60 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  advanced: "border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300",
};
export const flagLabel = (flag: LineageFlag) =>
  ({
    filter: t.flagFilter(),
    compute: t.flagCompute(),
    aggregate: t.flagAggregate(),
    advanced: t.flagAdvanced(),
  })[flag];

type StepData = LineageNode & { active: boolean };

function Step({ data }: NodeProps<Node<StepData>>) {
  const { locale: uiLocale } = useLocale();

  const plain = data.kind === "member" && !data.flags.length;
  return (
    <div
      className={cn(
        "bg-card text-card-foreground w-48 rounded-md border px-2.5 py-1.5 text-xs shadow-sm",
        data.kind === "result" && "border-primary/60",
        data.kind === "source" && "bg-muted",
        plain && "opacity-50",
        data.active && "ring-primary ring-2",
      )}
    >
      <Handle type="target" position={Position.Left} className="opacity-0" />
      <div className="flex min-w-0 items-center gap-1">
        <strong className="truncate">{data.label}</strong>
        {data.kind === "cube" || data.kind === "column" ? null : (
          <span className="text-muted-foreground ml-auto shrink-0 text-[10px]">
            {t.stepKind(data.kind)}
          </span>
        )}
      </div>
      {data.sublabel ? (
        <p className="text-muted-foreground truncate font-mono text-[10px]" title={data.sublabel}>
          {data.sublabel}
        </p>
      ) : null}
      {data.filters?.map((filter) => (
        <p key={filter} className="truncate text-[10px] text-amber-700 dark:text-amber-300">
          {t.onlyWhere(filter)}
        </p>
      ))}
      {data.flags.length ? (
        <div className="mt-1 flex flex-wrap gap-1">
          {data.flags.map((flag) => (
            <span key={flag} className={cn("rounded border px-1 text-[10px]", FLAG_STYLE[flag])}>
              {flagLabel(flag)}
            </span>
          ))}
        </div>
      ) : null}
      <Handle type="source" position={Position.Right} className="opacity-0" />
    </div>
  );
}

const nodeTypes = { step: Step };
const COLUMN = 230;
const ROW = 84;

export type LineageGraphHandle = { focus: (ids: string[]) => void };





export function LineageGraph({
  ref,
  lineage,
  selected,
  onSelect,
}: {
  ref: Ref<LineageGraphHandle>;
  lineage: Lineage;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const { resolvedMode } = useAppearance();
  const flow = useRef<ReactFlowInstance<Node<StepData>, Edge> | null>(null);
  const nodes = useMemo<Node<StepData>[]>(() => {
    const rows = new Map<number, number>();
    return lineage.nodes.map((node) => {
      const row = rows.get(node.depth) ?? 0;
      rows.set(node.depth, row + 1);
      return {
        id: node.id,
        type: "step",
        position: { x: node.depth * COLUMN, y: row * ROW },
        draggable: false,
        connectable: false,
        data: { ...node, active: node.id === selected },
      };
    });
  }, [lineage, selected]);
  const edges = useMemo<Edge[]>(
    () =>
      lineage.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        label: edge.label || undefined,
        labelStyle: { fontSize: 10 },
        markerEnd: { type: MarkerType.ArrowClosed },
        style: edge.flags.length ? { strokeDasharray: "4 3", stroke: "#d97706" } : undefined,
      })),
    [lineage],
  );

  useEffect(() => {
    const frame = requestAnimationFrame(
      () => void flow.current?.fitView({ padding: 0.15, maxZoom: 1, duration: 200 }),
    );
    return () => cancelAnimationFrame(frame);
  }, [lineage]);
  useImperativeHandle(ref, () => ({
    focus: (ids) =>
      void flow.current?.fitView({
        nodes: ids.map((id) => ({ id })),
        duration: 300,
        padding: 0.6,
        maxZoom: 1.2,
      }),
  }));
  return (
    <ReactFlow
      colorMode={resolvedMode}

      proOptions={{ hideAttribution: true }}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      fitView
      fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
      minZoom={0.2}
      onInit={(instance) => {
        flow.current = instance;
      }}
      onNodeClick={(_, node) => onSelect(node.id)}
      onPaneClick={() => onSelect(null)}
    >
      <Background />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
