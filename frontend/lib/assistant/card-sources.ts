import type { NativeQueryRequest, SemanticModelLineageSource } from "@/lib/contracts.gen";
import { buildLineage } from "@/lib/semantic-lineage";
import type { RequestDescription } from "./card-queries";

export type SourceRow = { source: string; table: string };






export function sourcesOf(
  lineage: SemanticModelLineageSource,
  request: NativeQueryRequest,
  described: RequestDescription,
): SourceRow[] {
  const prefix = `${request.view}.`;
  const exposed = [
    ...new Set(
      [
        ...described.measures,
        ...described.dimensions,
        ...described.time.map((item) => item.field),
        ...described.filters.map((item) => item.field),
        ...described.order.map((item) => item.field),
      ].map(({ name }) => (name.startsWith(prefix) ? name.slice(prefix.length) : name)),
    ),
  ];
  const graph = buildLineage(
    {
      id: request.model_id,
      name: lineage.name,
      native: lineage.native,
      bindings: lineage.bindings,
    },
    request.view,
    exposed,
    (cube) => lineage.sources?.[cube] ?? cube,
  );
  const tables = new Map(
    graph.nodes.filter((n) => n.kind === "cube").map((n) => [n.cube, n.label]),
  );
  return graph.nodes
    .filter((node) => node.kind === "source")
    .map((node) => ({ source: node.label, table: tables.get(node.cube) ?? node.cube ?? "" }));
}
