import type {
  AiModelCompat,
  AiModelMetadata,
  AiModelOut,
  AiModelSave,
  AiModelThinking,
  AiVisibility,
} from "./contracts.gen";


export type ModelCompat = Required<AiModelCompat>;

export const defaultCompat = (): ModelCompat => ({
  strict: false,
  parallel_tool_calls: true,
  tool_choice_required: true,
  max_tokens_field: null,
});


export type VisibilityScope = "all" | "admins" | "users";

export type ModelForm = {
  model: string;
  label: string;
  enabled: boolean;
  context_window: string;
  max_output_tokens: string;
  limits_mode: "auto" | "manual";

  temperature: string;
  scope: VisibilityScope;
  user_ids: string[];
  sort_order: number;

  compat: ModelCompat;

  price_input: string;
  price_output: string;
  currency: string;

  thinking: string;

  can_see_image: boolean;
};

export type ModelFormField =
  | "model"
  | "context_window"
  | "max_output_tokens"
  | "temperature"
  | "user_ids"
  | "price"
  | "thinking";

export const emptyModelForm = (): ModelForm => ({
  model: "",
  label: "",
  enabled: true,
  context_window: "128000",
  max_output_tokens: "8192",
  limits_mode: "auto",
  temperature: "",
  scope: "all",
  user_ids: [],
  sort_order: 0,
  compat: defaultCompat(),
  price_input: "",
  price_output: "",
  currency: "CNY",
  thinking: "",
  can_see_image: false,
});





export function visibilityToScope(v: AiVisibility): VisibilityScope {
  if ((v.user_ids ?? []).length > 0) return "users";
  const roles = v.roles ?? [];
  if (roles.includes("viewer")) return "all";
  return roles.includes("admin") ? "admins" : "all";
}

export function formToVisibility(scope: VisibilityScope, userIds: string[]): AiVisibility {
  if (scope === "admins") return { roles: ["admin"], user_ids: [] };
  if (scope === "users") return { roles: [], user_ids: [...userIds] };
  return { roles: [], user_ids: [] };
}

export function modelToForm(m: AiModelOut): ModelForm {
  return {
    model: m.model,
    label: m.label ?? "",
    enabled: m.enabled ?? true,
    context_window: String(m.context_window ?? 128000),
    max_output_tokens: String(m.max_output_tokens ?? 8192),
    limits_mode: m.limits_mode ?? "manual",
    temperature: m.temperature == null ? "" : String(m.temperature),
    scope: visibilityToScope(m.visibility ?? { roles: [], user_ids: [] }),
    user_ids: [...(m.visibility?.user_ids ?? [])],
    sort_order: m.sort_order ?? 0,
    compat: { ...defaultCompat(), ...(m.compat ?? {}) },
    price_input: m.price ? String(m.price.input) : "",
    price_output: m.price ? String(m.price.output) : "",
    currency: m.price?.currency ?? "CNY",
    thinking: m.thinking ? JSON.stringify(m.thinking, null, 2) : "",
    can_see_image: (m.input_modalities ?? []).includes("image"),
  };
}

export function selectDiscoveredModel(form: ModelForm, spec: AiModelMetadata): ModelForm {
  if (form.model === spec.model) return form;
  return {
    ...form,
    model: spec.model,
    label: form.label === form.model ? "" : form.label,
    limits_mode: "auto",
    context_window: String(spec.context_window ?? ""),
    max_output_tokens: String(spec.max_output_tokens ?? ""),
    temperature: "",
    can_see_image: (spec.input_modalities ?? []).includes("image"),
  };
}

const integerIn = (text: string, min: number, max: number): number | null => {
  const value = Number(text);
  return text.trim() !== "" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null;
};


const PRICE = /^\d{1,12}(\.\d{1,6})?$/;


function parseThinking(text: string): AiModelThinking | null | undefined {
  if (!text.trim()) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && Array.isArray((value as AiModelThinking).levels)
      ? (value as AiModelThinking)
      : undefined;
  } catch {
    return undefined;
  }
}

export type ModelSaveResult =
  { ok: true; value: AiModelSave } | { ok: false; field: ModelFormField };


export function formToModelSave(form: ModelForm): ModelSaveResult {
  const model = form.model.trim();
  if (!model) return { ok: false, field: "model" };
  const manual = form.limits_mode === "manual";
  const contextWindow = integerIn(form.context_window, 1, 2_147_483_647);
  if (manual && contextWindow === null) return { ok: false, field: "context_window" };
  const maxOutput = integerIn(form.max_output_tokens, 1, 2_147_483_647);
  if (manual && (maxOutput === null || maxOutput > contextWindow!))
    return { ok: false, field: "max_output_tokens" };
  let temperature: number | null = null;
  if (form.temperature.trim() !== "") {
    temperature = Number(form.temperature);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)
      return { ok: false, field: "temperature" };
  }

  if (form.scope === "users" && form.user_ids.length === 0) return { ok: false, field: "user_ids" };
  const [input, output] = [form.price_input.trim(), form.price_output.trim()];
  const priced = input !== "" || output !== "";
  if (priced && !(PRICE.test(input) && PRICE.test(output))) return { ok: false, field: "price" };
  const thinking = parseThinking(form.thinking);
  if (thinking === undefined) return { ok: false, field: "thinking" };
  return {
    ok: true,
    value: {
      model,
      label: form.label.trim(),
      enabled: form.enabled,
      limits_mode: form.limits_mode,
      ...(manual ? { context_window: contextWindow!, max_output_tokens: maxOutput! } : {}),
      temperature,
      visibility: formToVisibility(form.scope, form.user_ids),
      sort_order: form.sort_order,
      compat: form.compat,
      input_modalities: form.can_see_image ? ["text", "image"] : ["text"],

      ...(priced ? { price: { input, output, currency: form.currency.trim() || "CNY" } } : {}),
      ...(thinking ? { thinking } : {}),
    },
  };
}
