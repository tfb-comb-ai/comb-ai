import { useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";
import type { ChatOptions } from "@/lib/assistant.gen";
import type { PublishedSemanticModel } from "@/lib/contracts.gen";


export function useChatOptions(enabled = true) {
  return useQuery({
    queryKey: ["assistant", "options"],
    enabled,
    queryFn: async ({ signal }) => {
      const got = await api.get<ChatOptions>("/assistant/options", signal);

      if (!Array.isArray(got?.models)) throw new Error("bad chat options");
      return got;
    },
    retry: false,

    staleTime: 30_000,
  });
}





export function usePublishedForExamples(enabled: boolean) {
  return useQuery({
    queryKey: ["published-workbench-models"],
    enabled,
    queryFn: () => api.request<PublishedSemanticModel[]>("/semantic-models/published"),
  });
}





export type Choice = { model: string | null; thinking?: string | null };
export type Remembered = { model?: string | null; thinking?: string | null };

export const CHOICE_KEY = "assistant.choice.v1";


export function readRemembered(): Remembered {
  try {
    const raw = window.localStorage.getItem(CHOICE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const { model, thinking } = parsed as Record<string, unknown>;
    const picked = typeof model === "string" ? { model } : model === null ? { model: null } : {};
    return typeof thinking === "string" ? { ...picked, thinking } : picked;
  } catch {
    return {};
  }
}

export function writeRemembered(choice: Choice): void {
  try {
    window.localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {

  }
}


export function resolveChoice(options: ChatOptions, remembered: Remembered): Choice {
  const model =
    remembered.model && options.models.some((m) => m.id === remembered.model)
      ? remembered.model
      : null;

  const levels = thinkingLevels(options, { model });
  const thinking =
    remembered.thinking && levels.some((l) => l.id === remembered.thinking)
      ? remembered.thinking
      : null;
  return thinking ? { model, thinking } : { model };
}


export function thinkingLevels(options: ChatOptions, choice: Choice) {
  const id = effectiveModelId(options, choice);
  return options.models.find((m) => m.id === id)?.thinking ?? [];
}


export function effectiveModelId(options: ChatOptions, choice: Choice): string | null {
  return choice.model ?? options.default_model ?? null;
}





export function canSeeImages(options: ChatOptions | undefined, choice: Choice | null): boolean {
  if (!options) return true;
  const id = effectiveModelId(options, choice ?? { model: null });
  const model = options.models.find((m) => m.id === id);
  return !model || (model.input_modalities ?? []).includes("image");
}


export type ExampleSource = {
  name: string;
  members: {
    measures: { label: string }[];
    dimensions: { label: string; type: string }[];
  }[];
};


const LIMIT = 6;
const GENERATED = 2;


export function exampleQuestions(
  examples: string[],
  models: ExampleSource[],
  make: {
    trend: (model: string, measure: string) => string;
    top: (dimension: string, measure: string) => string;
  },
): string[] {
  const out = [...new Set(examples)].slice(0, LIMIT);
  const generated: string[] = [];
  for (const model of models) {
    const view = model.members.find((m) => m.measures.length > 0);
    const measure = view?.measures[0]?.label;
    if (!view || !measure) continue;
    if (view.dimensions.some((d) => d.type === "time"))
      generated.push(make.trend(model.name, measure));
    const category = view.dimensions.find((d) => d.type !== "time");
    if (category) generated.push(make.top(category.label, measure));
    if (generated.length >= GENERATED) break;
  }
  for (const text of generated.slice(0, GENERATED)) {
    if (out.length >= LIMIT) break;
    if (!out.includes(text)) out.push(text);
  }
  return out;
}
