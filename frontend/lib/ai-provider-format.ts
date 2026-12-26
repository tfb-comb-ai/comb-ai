import type { AiProviderOut, AiProviderPreset } from "@/lib/contracts.gen";

export type ApiFormat = NonNullable<AiProviderOut["api_format"]>;


export function presetUrl(
  preset: Pick<AiProviderPreset, "base_url" | "api_format" | "anthropic_base_url"> | undefined,
  format: ApiFormat,
): string {
  if (!preset) return "";
  if (format === (preset.api_format ?? "openai_chat")) return preset.base_url;
  return format === "anthropic" ? (preset.anthropic_base_url ?? "") : "";
}
