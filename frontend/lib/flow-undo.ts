
import { translate } from "@/i18n/runtime";

import type { FlowSpec } from "./contracts.gen";
import { listChanges } from "./undo-history";
import { changePhrases, joinPhrases, NOUN } from "./undo-labels";

type SpecNode = NonNullable<FlowSpec["nodes"]>[number];
type SpecEdge = NonNullable<FlowSpec["edges"]>[number];

export function describeFlowChange(before: FlowSpec, after: FlowSpec): string {
  const [was, now] = [before.nodes ?? [], after.nodes ?? []];
  const label = new Map([...was, ...now].map((n) => [n.id, n.label || n.id] as const));
  const named = (ids: string[]) => ids.map((id) => label.get(id) ?? id);

  const settled = (n: SpecNode) => ({ ...n, position: null });
  const nodes = listChanges(was.map(settled), now.map(settled), (n) => n.id);
  const edgeName = (e: SpecEdge) =>
    `${label.get(e.source) ?? e.source} → ${label.get(e.target) ?? e.target}${e.handle ? ` (${e.handle})` : ""}`;
  const phrases = [
    ...changePhrases(NOUN.node(), {
      added: named(nodes.added),
      removed: named(nodes.removed),
      changed: named(nodes.changed),
    }),
    ...changePhrases(NOUN.edge(), {
      ...listChanges(before.edges ?? [], after.edges ?? [], edgeName),
      changed: [],
    }),
    ...changePhrases(NOUN.variable(), {
      ...listChanges(before.variables ?? [], after.variables ?? [], (v) => v),
      changed: [],
    }),
  ];
  return joinPhrases(phrases, translate("host:m_7a3159ee2601"));
}

export type NodeClip = Pick<SpecNode, "kind" | "label" | "config"> &
  Partial<Pick<SpecNode, "version" | "retry" | "request_timeout_seconds">>;


export function nodeFromClip(text: string, known: (kind: string) => boolean): NodeClip | null {
  try {
    const value = JSON.parse(text) as Partial<NodeClip>;
    const kind = value?.kind;
    if (typeof kind !== "string" || !known(kind) || kind === "start" || kind === "end") return null;
    if (typeof value.config !== "object" || value.config === null) return null;
    return value as NodeClip;
  } catch {
    return null;
  }
}
