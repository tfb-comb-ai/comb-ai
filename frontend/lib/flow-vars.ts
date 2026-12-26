import { translate } from "@/i18n/runtime";











import type { CredentialSummary, StepResult, VariableOut } from "@/lib/contracts.gen";
import { NODE_META, type NodeKind } from "@/lib/flow-types";

export interface VarItem {

  ref: string;

  name: string;
  type: string;
  hint?: string;
}

export interface VarGroup {
  label: string;







  name: string;
  kind: NodeKind | "item" | "var" | "secret";
  items: VarItem[];

  columns: string[];
}

interface GraphNode {
  id: string;
  data: { kind: NodeKind; label: string; config: Record<string, unknown> };
}








export function freshCode(kind: NodeKind, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let i = 1; ; i += 1) {
    const code = `${kind}_${i}`;
    if (!used.has(code)) return code;
  }
}







export function freshName(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let i = 2; ; i += 1) {
    const name = `${base} ${i}`;
    if (!used.has(name)) return name;
  }
}

interface GraphEdge {
  source: string;
  target: string;
}

const REF = /\{\{\s*([^}]+?)\s*\}\}/g;







export function rewriteRefs<T>(value: T, from: string, to: string): T {
  if (typeof value === "string") {
    return value.replace(REF, (whole, inner: string) => {
      const [head, ...rest] = inner.split(".");
      return head.trim() === from ? `{{${[to, ...rest].join(".")}}}` : whole;
    }) as T;
  }
  if (Array.isArray(value)) return value.map((v) => rewriteRefs(v, from, to)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        rewriteRefs(v, from, to),
      ]),
    ) as T;
  }
  return value;
}










export function flowOrder<T extends GraphNode>(nodes: T[], edges: GraphEdge[]): T[] {
  const indegree = new Map(nodes.map((n) => [n.id, 0]));
  const downstream = new Map<string, string[]>();
  for (const e of edges) {
    if (!indegree.has(e.source) || !indegree.has(e.target)) continue;
    indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1);
    downstream.set(e.source, [...(downstream.get(e.source) ?? []), e.target]);
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const queue = nodes.filter((n) => indegree.get(n.id) === 0).map((n) => n.id);
  const order: T[] = [];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = byId.get(id);
    if (node) order.push(node);
    for (const next of downstream.get(id) ?? []) {
      indegree.set(next, (indegree.get(next) ?? 1) - 1);
      if ((indegree.get(next) ?? 0) <= 0) queue.push(next);
    }
  }
  for (const node of nodes) if (!seen.has(node.id)) order.push(node);
  return order;
}


export function ancestorsOf(nodeId: string, edges: GraphEdge[]): string[] {
  const parents = new Map<string, string[]>();
  for (const e of edges) parents.set(e.target, [...(parents.get(e.target) ?? []), e.source]);
  const seen = new Set<string>();
  const order: string[] = [];
  let frontier = parents.get(nodeId) ?? [];
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) {
      if (seen.has(id)) continue;
      seen.add(id);
      order.push(id);
      next.push(...(parents.get(id) ?? []));
    }
    frontier = next;
  }
  return order;
}


function valueType(kind: NodeKind, step: StepResult | undefined): string {
  if (kind === "start") return translate("host:m_3250961e991c");
  if (kind === "condition") return translate("host:m_8e607148f445");
  if (kind === "template") return translate("host:m_6aaf0b1804f9");
  if (kind === "land") return translate("host:m_6e1d4d1179a2");

  if (step && step.row_count == null) return translate("host:m_6aaf0b1804f9");
  return translate("host:m_babb01616e9b");
}

function columnsOf(step: StepResult | undefined): string[] {
  const first = (step?.sample ?? [])[0] as Record<string, unknown> | undefined;
  return first ? Object.keys(first) : [];
}








export function availableVars(
  nodes: GraphNode[],
  edges: GraphEdge[],
  nodeId: string | null,
  steps: StepResult[] = [],


  variables: VariableOut[] = [],
  secrets: CredentialSummary[] = [],
): VarGroup[] {
  if (!nodeId) return [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const stepOf = new Map(steps.map((s) => [s.node_id, s]));
  const groups: VarGroup[] = [];

  for (const id of ancestorsOf(nodeId, edges)) {
    const node = byId.get(id);
    if (!node || node.data.kind === "end") continue;
    const label = node.data.label;
    const step = stepOf.get(id);
    const items: VarItem[] = [];

    if (node.data.kind === "start") {
      const params = (node.data.config.params ?? {}) as Record<string, string>;
      for (const [key, value] of Object.entries(params)) {
        items.push({
          ref: `{{${label}.${key}}}`,
          name: key,
          type: translate("host:m_fcde9d2b09cf"),
          hint: value ? translate("host:m_e9ba66dfa284", { v0: value }) : undefined,
        });
      }
      items.push({ ref: `{{${label}}}`, name: label, type: translate("host:m_3250961e991c") });
    } else {
      items.push({
        ref: `{{${label}}}`,
        name: label,
        type: valueType(node.data.kind, step),
        hint: step?.note || undefined,
      });
      items.push({
        ref: `{{${label}.count}}`,
        name: "count",
        type: translate("host:m_c16ec9274e9d"),
        hint: translate("host:m_05ae6171a49e"),
      });
      items.push({
        ref: `{{${label}.rows}}`,
        name: "rows",
        type: translate("host:m_babb01616e9b"),
      });
      for (const column of columnsOf(step)) {
        items.push({
          ref: `{{${label}.0.${column}}}`,
          name: `0.${column}`,
          type: translate("host:m_ca18881a660f"),
        });
      }
    }
    groups.push({
      label: `${label}（${NODE_META[node.data.kind].label}）`,
      name: label,
      kind: node.data.kind,
      items,
      columns: columnsOf(step),
    });
  }



  if (variables.length) {
    groups.push({
      label: translate("host:m_b27fc3493aa1"),
      name: "var",
      kind: "var",
      columns: [],
      items: variables.map((v) => ({
        ref: `{{var.${v.name}}}`,
        name: v.name,
        type: v.label_zh || translate("host:m_a772fa4ebe36"),
        hint: v.value ? translate("host:m_0a069dbac785", { v0: v.value }) : undefined,
      })),
    });
  }
  if (secrets.length) {
    groups.push({
      label: translate("host:m_058f672b8779"),
      name: "secret",
      kind: "secret",
      columns: [],
      items: secrets.map((c) => ({
        ref: `{{secret.${c.code}}}`,

        name: c.name && c.name !== c.code ? `${c.code} · ${c.name}` : c.code,
        type: translate("host:m_058f672b8779"),

        hint: c.description || undefined,
      })),
    });
  }


  const self = byId.get(nodeId);
  if (self?.data.kind === "iterate") {
    const upstream = edges.filter((e) => e.target === nodeId).map((e) => e.source);
    const columns = upstream.flatMap((id) => columnsOf(stepOf.get(id)));
    groups.unshift({
      label: translate("host:m_ec43fa0e34b0"),
      name: "item",
      kind: "item",
      columns: [...new Set(columns)],
      items: [
        {
          ref: "{{item}}",
          name: "item",
          type: translate("host:m_53f92c063963"),
          hint: translate("host:m_cf878bf80564"),
        },
        ...[...new Set(columns)].map((c) => ({
          ref: `{{item.${c}}}`,
          name: c,
          type: translate("host:m_49ecd0e342d6"),
        })),
      ],
    });
  }

  return groups;
}
