import { describe, expect, it } from "vitest";

import { emptyModelForm, formToModelSave, selectDiscoveredModel } from "./ai-model-form";

describe("automatic model specifications", () => {
  it("selecting a discovered model fills its name and clears the previous model's overrides", () => {
    const form = selectDiscoveredModel(
      {
        ...emptyModelForm(),
        model: "old",
        label: "old",
        limits_mode: "manual",
        temperature: "0.7",
        scope: "admins",
        enabled: false,
      },
      {
        model: "deepseek-flash",
        label: "DeepSeek Flash",
        provider: "deepseek",
        source: "models.dev",
        context_window: 1048576,
        max_output_tokens: 393216,
      },
    );
    expect(form).toMatchObject({
      model: "deepseek-flash",
      label: "",
      limits_mode: "auto",
      temperature: "",
      scope: "admins",
      enabled: false,
    });
    expect(formToModelSave(form)).toMatchObject({
      ok: true,
      value: { temperature: null, limits_mode: "auto" },
    });
  });

  it("keeps a user's custom display name when choosing a different upstream model", () => {
    expect(
      selectDiscoveredModel(
        { ...emptyModelForm(), model: "old", label: "Finance assistant" },
        { model: "new", label: "New model", provider: "", source: "" },
      ).label,
    ).toBe("Finance assistant");
  });

  it("does not label the next selected model with the previous model's automatic name", () => {
    const first = selectDiscoveredModel(emptyModelForm(), {
      model: "deepseek-flash",
      label: "DeepSeek Flash",
    });
    const second = selectDiscoveredModel(first, { model: "gpt-4o", label: "GPT-4o" });
    const result = formToModelSave(second);
    expect(result).toMatchObject({ ok: true, value: { model: "gpt-4o", label: "" } });
  });
  it("defaults to discovery and does not send fabricated token limits", () => {
    const result = formToModelSave({ ...emptyModelForm(), model: "deepseek-flash" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.limits_mode).toBe("auto");
    expect(result.value).not.toHaveProperty("context_window");
    expect(result.value).not.toHaveProperty("max_output_tokens");
  });

  it("accepts the full 384 Ki token output limit for an explicit override", () => {
    const result = formToModelSave({
      ...emptyModelForm(),
      model: "deepseek-flash",
      limits_mode: "manual",
      context_window: "1048576",
      max_output_tokens: "393216",
    });
    expect(result).toMatchObject({ ok: true, value: { max_output_tokens: 393216 } });
  });

  it("rejects manual output limits larger than the context window", () => {
    const result = formToModelSave({
      ...emptyModelForm(),
      model: "x",
      limits_mode: "manual",
      context_window: "4096",
      max_output_tokens: "8192",
    });
    expect(result).toEqual({ ok: false, field: "max_output_tokens" });
  });
});
