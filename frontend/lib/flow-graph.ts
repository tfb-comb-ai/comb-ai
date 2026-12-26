import type { Node, Edge } from "@xyflow/react";
import type { FlowNodeData } from "@/components/flow/flow-node";
import type { FlowSpec } from "./contracts.gen";
import { isBoundary, type NodeKind } from "./flow-types";

export function toSpec(
  nodes: Node<FlowNodeData>[],
  edges: Edge[],


  variables: string[] = [],
): FlowSpec {
  return {
    variables,
    nodes: nodes.map((n) => ({
      id: n.id,
      kind: n.data.kind,
      label: n.data.label,
      version: n.data.version || "1",
      request_timeout_seconds: n.data.request_timeout_seconds ?? 60,
      config: n.data.config,


      position: n.position,
      retry: n.data.retry ?? null,
    })),
    edges: edges.map((e) => ({
      source: e.source,
      target: e.target,
      handle: (e.sourceHandle as "true" | "false" | null) ?? null,
    })),
  };
}

export function fromSpec(spec: FlowSpec): { nodes: Node<FlowNodeData>[]; edges: Edge[] } {
  return {
    nodes: (spec.nodes ?? []).map((n, index) => ({
      id: n.id,
      type: "step",

      position: n.position
        ? { x: n.position.x ?? 0, y: n.position.y ?? 0 }
        : { x: 80, y: 40 + index * 160 },
      deletable: !isBoundary(n.kind as NodeKind),
      data: {
        kind: n.kind as NodeKind,
        label: n.label,
        version: n.version || "1",
        request_timeout_seconds: n.request_timeout_seconds ?? 60,
        config: { ...(n.config ?? {}) } as Record<string, unknown>,
        retry: n.retry ?? undefined,
      },
    })),
    edges: (spec.edges ?? []).map((e, index) => ({
      id: `e${index}`,
      type: "deletable",
      source: e.source,
      target: e.target,
      sourceHandle: e.handle ?? undefined,

      style: e.handle
        ? { stroke: e.handle === "true" ? "var(--success)" : "var(--destructive)" }
        : undefined,
    })),
  };
}
