import { translate } from "@/i18n/runtime";









import type { TransformStep } from "./contracts.gen";








export function columnsAt(steps: TransformStep[], index: number, upstream: string[]): string[] {
  let columns = upstream;
  for (const step of steps.slice(0, index)) {
    if (!step.enabled) continue;
    switch (step.kind) {
      case "rename": {
        const map = new Map((step.rules ?? []).map((r) => [r.source, r.target]));
        columns = columns.map((c) => map.get(c) ?? c);
        break;
      }
      case "select":
        if (step.column_mode === "include") columns = step.columns ?? [];
        else if (step.column_mode === "exclude")
          columns = columns.filter((c) => !(step.columns ?? []).includes(c));
        break;
      case "compute":
        if (step.column) columns = [...columns, step.column];
        break;
      case "aggregate":
        columns = [
          ...(step.columns ?? []),
          ...(step.measures ?? []).map(
            (m) => m.alias || (m.column ? `${m.func}_${m.column}` : (m.func ?? "count")),
          ),
        ];
        break;


      case "join":
      case "union":
      case "source":
        return upstream;
      default:
        break;
    }
  }
  return [...new Set(columns.filter(Boolean))];
}


export function summarizeStep(step: TransformStep): string {
  const list = (items: (string | undefined)[]) => items.filter(Boolean).join("、");
  switch (step.kind) {
    case "source":
      return step.input
        ? translate("host:m_7189861a8ddc", { v0: step.input })
        : translate("host:m_20f86cf92d47");
    case "filter": {
      const filters = step.filters ?? [];
      if (filters.length === 0) return translate("host:m_c1044596a91d");
      return `${list(filters.slice(0, 2).map((f) => f.column))}${filters.length > 2 ? translate("host:m_e4e236e5cdd9", { v0: filters.length }) : ""}`;
    }
    case "distinct":
      return step.columns?.length
        ? translate("host:m_45ebf3d093bb", { v0: list(step.columns) })
        : translate("host:m_8926e41f35de");
    case "sort":
      return step.order_by?.length
        ? list(step.order_by.map((o) => `${o.column}${o.direction === "desc" ? " ↓" : " ↑"}`))
        : translate("host:m_dc8b7661d037");
    case "slice": {
      const skip = step.offset ? translate("host:m_0db930d5e765", { v0: step.offset }) : "";
      const take = step.limit ? translate("host:m_5278a40bb81b", { v0: step.limit }) : "";
      return list([skip, take]) || translate("host:m_87fb63fb1019");
    }
    case "select":
      if (step.column_mode === "all") return translate("host:m_17185ff041de");
      if (!step.columns?.length) return translate("host:m_dc8b7661d037");
      return `${step.column_mode === "include" ? translate("host:m_f53e3e2ba55b") : translate("host:m_fe52d47c9545")} ${list(step.columns)}`;
    case "rename":
      if (!step.rules?.length) return translate("host:m_83f3b797a493");
      return `${step.rules[0].source} → ${step.rules[0].target}${step.rules.length > 1 ? translate("host:m_33ea22138f36", { v0: step.rules.length }) : ""}`;
    case "cast":
      if (!step.casts?.length) return translate("host:m_dc8b7661d037");
      return list(step.casts.map((c) => `${c.column}→${c.type}`));
    case "compute":
      return step.column
        ? `${step.column} = ${step.expression || "?"}`
        : translate("host:m_d78aff261ff8");
    case "aggregate": {
      const measures = step.measures ?? [];
      if (measures.length === 0) return translate("host:m_d82ba7de10c8");
      const by = step.columns?.length
        ? translate("host:m_57237dede964", { v0: list(step.columns) })
        : translate("host:m_33c5ba7551d0");
      return translate("host:m_efbdbe47e139", { v0: by, v1: measures.length });
    }
    case "join":
      return step.input
        ? `${step.how ?? "inner"} join「${step.input}」`
        : translate("host:m_691568220ca6");
    case "union": {
      const OPS = {
        union: translate("host:m_6c7db2787f93"),
        intersect: translate("host:m_36bea0ef3b4e"),
        except: translate("host:m_70ad4736486c"),
      };
      return step.input
        ? translate("host:m_e8eae0b5b296", { v0: step.input, v1: OPS[step.set_op ?? "union"] })
        : translate("host:m_691568220ca6");
    }
  }
}







export function shifted(index: number, from: number, to: number): number {
  if (index === from) return to;
  if (from < index && index <= to) return index - 1;
  if (to <= index && index < from) return index + 1;
  return index;
}
