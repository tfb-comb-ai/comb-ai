import { substituteArgs } from "@/lib/assistant/template";


export type Greeting = "night" | "morning" | "noon" | "afternoon" | "evening";

export function greetingOf(hour: number): Greeting {
  if (hour < 5) return "night";
  if (hour < 11) return "morning";
  if (hour < 13) return "noon";
  if (hour < 18) return "afternoon";
  return "evening";
}


export type TemplateSlot = { index: number; hint: string; fallback: string };





export function templateSlots(body: string, args = ""): TemplateSlot[] {
  const hints = args
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.replace(/^\[|\]$/g, ""));
  const slots = new Map<number, string>();
  for (const match of body.matchAll(/\$\{(\d+|@):-([^}]*)\}|\$(@|\d+)/g)) {
    const raw = match[1] ?? match[3]!;
    const index = raw === "@" ? 1 : Number(raw);
    if (index < 1) continue;
    const fallback = match[2] ?? "";
    if (!slots.has(index) || (!slots.get(index) && fallback)) slots.set(index, fallback);
  }
  return [...slots.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, fallback]) => ({ index, hint: hints[index - 1] ?? "", fallback }));
}


export function fillTemplate(body: string, values: Record<number, string>): string {
  const max = Math.max(0, ...Object.keys(values).map(Number));
  const args = Array.from({ length: max }, (_, i) => values[i + 1]?.trim() ?? "");
  return substituteArgs(body, args).trim();
}

type Member = { label: string; type: string };


export function viewQuestions(
  view: { label: string; measures: { label: string }[]; dimensions: Member[] },
  make: {
    trend: (view: string, measure: string) => string;
    top: (dimension: string, measure: string) => string;
    definition: (measure: string) => string;
  },
): string[] {
  const measure = view.measures[0]?.label;
  if (!measure) return [];
  const out: string[] = [];
  if (view.dimensions.some((d) => d.type === "time")) out.push(make.trend(view.label, measure));
  const category = view.dimensions.find((d) => d.type !== "time");
  if (category) out.push(make.top(category.label, measure));
  out.push(make.definition(measure));
  return out.slice(0, 3);
}
