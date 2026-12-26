import type { FeedbackOut, FeedbackSave } from "@/lib/assistant.gen";


export const REASONS = [
  "wrong_number",
  "wrong_definition",
  "misunderstood",
  "slow",
  "other",
] as const;

export type FeedbackAction =
  { type: "save"; body: FeedbackSave } | { type: "withdraw" } | { type: "open" };





export function feedbackClick(
  current: FeedbackOut | null | undefined,
  clicked: "up" | "down",
): FeedbackAction {
  if (current?.rating === clicked) return { type: "withdraw" };
  return clicked === "up" ? { type: "save", body: { rating: "up" } } : { type: "open" };
}

export type FeedbackFilters = {
  rating: "" | "up" | "down";
  reason: "" | (typeof REASONS)[number];
  llmModel: string;
  promptVersion: string;
};


export function feedbackParams(filters: FeedbackFilters): string {
  const params = new URLSearchParams({ limit: "100" });
  if (filters.rating) params.set("rating", filters.rating);
  if (filters.reason) params.set("reason", filters.reason);
  if (filters.llmModel.trim()) params.set("llm_model", filters.llmModel.trim());
  if (filters.promptVersion.trim()) params.set("prompt_version", filters.promptVersion.trim());
  return params.toString();
}
