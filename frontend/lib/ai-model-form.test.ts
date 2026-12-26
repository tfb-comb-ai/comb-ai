import { describe, expect, it } from "vitest";

import {
  emptyModelForm,
  formToModelSave,
  formToVisibility,
  modelToForm,
  selectDiscoveredModel,
  visibilityToScope,
  defaultCompat,
} from "./ai-model-form";
import type { AiModelOut } from "./contracts.gen";

const model = (over: Partial<AiModelOut> = {}): AiModelOut => ({
  id: 7,
  provider_id: 1,
  model: "gpt-x",
  label: "GPT X",
  enabled: true,
  context_window: 64000,
  max_output_tokens: 4096,
  temperature: 0.2,
  visibility: { roles: [], user_ids: [] },
  sort_order: 0,
  ...over,
});

describe("可见范围 ↔ 表单", () => {
  it("两者都空 = 所有人；只有 admin 角色 = 仅管理员；有用户 = 指定用户", () => {
    expect(visibilityToScope({ roles: [], user_ids: [] })).toBe("all");
    expect(visibilityToScope({ roles: ["admin"], user_ids: [] })).toBe("admins");
    expect(visibilityToScope({ roles: [], user_ids: ["u1"] })).toBe("users");
    expect(visibilityToScope({ roles: ["admin"], user_ids: ["u1"] })).toBe("users");
  });
  it("包含 viewer 角色意味着所有非管理员都能用 = 所有人（管理员永远可用）", () => {
    expect(visibilityToScope({ roles: ["viewer"], user_ids: [] })).toBe("all");
    expect(visibilityToScope({ roles: ["admin", "viewer"], user_ids: [] })).toBe("all");
  });
  it("表单转回请求体：选了「所有人」就清空用户，选了「仅管理员」也清空", () => {
    expect(formToVisibility("all", ["u1"])).toEqual({ roles: [], user_ids: [] });
    expect(formToVisibility("admins", ["u1"])).toEqual({ roles: ["admin"], user_ids: [] });
    expect(formToVisibility("users", ["u1", "u2"])).toEqual({ roles: [], user_ids: ["u1", "u2"] });
  });
});

describe("模型表单 ↔ 请求体", () => {
  it("新建默认自动匹配，不发送虚构的额度", () => {
    const form = { ...emptyModelForm(), model: "m" };
    expect(formToModelSave(emptyModelForm())).toEqual({ ok: false, field: "model" });
    expect(formToModelSave(form)).toEqual({
      ok: true,
      value: {
        limits_mode: "auto",
        model: "m",
        label: "",
        enabled: true,
        temperature: null,
        visibility: { roles: [], user_ids: [] },
        sort_order: 0,
        compat: defaultCompat(),
        input_modalities: ["text"],
      },
    });
  });
  it("温度留空 = null（不传给上游），填 0 是合法的 0 而不是空", () => {
    const base = { ...emptyModelForm(), model: "m", limits_mode: "manual" as const };
    expect(formToModelSave({ ...base, temperature: "" })).toMatchObject({
      ok: true,
      value: { temperature: null },
    });
    expect(formToModelSave({ ...base, temperature: "0" })).toMatchObject({
      ok: true,
      value: { temperature: 0 },
    });
    expect(formToModelSave({ ...base, temperature: "0.7" })).toMatchObject({
      ok: true,
      value: { temperature: 0.7 },
    });
  });
  it("越界与非法输入给出字段名，不发请求", () => {
    const base = { ...emptyModelForm(), model: "m", limits_mode: "manual" as const };
    expect(formToModelSave({ ...base, model: "  " })).toEqual({ ok: false, field: "model" });
    expect(formToModelSave({ ...base, context_window: "0" })).toEqual({
      ok: false,
      field: "context_window",
    });
    expect(formToModelSave({ ...base, context_window: "2147483648" })).toEqual({
      ok: false,
      field: "context_window",
    });
    expect(formToModelSave({ ...base, context_window: "abc" })).toEqual({
      ok: false,
      field: "context_window",
    });
    expect(formToModelSave({ ...base, max_output_tokens: "0" })).toEqual({
      ok: false,
      field: "max_output_tokens",
    });
    expect(formToModelSave({ ...base, max_output_tokens: "1.5" })).toEqual({
      ok: false,
      field: "max_output_tokens",
    });
    expect(formToModelSave({ ...base, temperature: "2.1" })).toEqual({
      ok: false,
      field: "temperature",
    });
    expect(formToModelSave({ ...base, temperature: "-0.1" })).toEqual({
      ok: false,
      field: "temperature",
    });
    expect(formToModelSave({ ...base, temperature: "x" })).toEqual({
      ok: false,
      field: "temperature",
    });
  });
  it("指定用户却一个也没选 → 提示选用户（否则等于「所有人」，悄悄放开了）", () => {
    const base = { ...emptyModelForm(), model: "m", scope: "users" as const, user_ids: [] };
    expect(formToModelSave(base)).toEqual({ ok: false, field: "user_ids" });
  });
  it("编辑已有模型：回填并原样保存（显示名、可见范围、温度都不丢）", () => {
    const m = model({ visibility: { roles: [], user_ids: ["u9"] } });
    const result = formToModelSave(modelToForm(m));
    expect(result).toEqual({
      ok: true,
      value: {
        limits_mode: "manual",
        model: "gpt-x",
        label: "GPT X",
        enabled: true,
        context_window: 64000,
        max_output_tokens: 4096,
        temperature: 0.2,
        visibility: { roles: [], user_ids: ["u9"] },
        sort_order: 0,

        compat: defaultCompat(),
        input_modalities: ["text"],
      },
    });
  });
});

describe("输入能力（能识图）", () => {
  const base = { ...emptyModelForm(), model: "m" };
  it("新建默认只读文字；打开「能识图」才发 image", () => {
    expect(emptyModelForm().can_see_image).toBe(false);
    expect(formToModelSave(base)).toMatchObject({
      ok: true,
      value: { input_modalities: ["text"] },
    });
    expect(formToModelSave({ ...base, can_see_image: true })).toMatchObject({
      ok: true,
      value: { input_modalities: ["text", "image"] },
    });
  });
  it("读出来、存回去一致；老数据没有这个字段当只读文字", () => {
    expect(modelToForm(model({ input_modalities: ["text", "image"] })).can_see_image).toBe(true);
    expect(modelToForm(model({ input_modalities: ["text"] })).can_see_image).toBe(false);
    expect(modelToForm(model()).can_see_image).toBe(false);
  });
  it("从目录选型时按目录的输入能力预填，之后手动可改", () => {
    const picked = selectDiscoveredModel(emptyModelForm(), {
      model: "vision-x",
      input_modalities: ["text", "image"],
    });
    expect(picked.can_see_image).toBe(true);
    expect(
      selectDiscoveredModel(picked, { model: "text-y", input_modalities: ["text"] }).can_see_image,
    ).toBe(false);
    expect({ ...picked, can_see_image: false }.can_see_image).toBe(false);
  });
});

describe("兼容项（AI 助手第二部分）", () => {
  it("新建的缺省值是大多数服务的样子；读出来、存回去一项不丢", () => {
    expect(emptyModelForm().compat).toEqual({
      strict: false,
      parallel_tool_calls: true,
      tool_choice_required: true,
      max_tokens_field: null,
    });
    const compat = {
      strict: true,
      parallel_tool_calls: false,
      tool_choice_required: false,
      max_tokens_field: "max_completion_tokens" as const,
    };
    const form = { ...emptyModelForm(), model: "gpt-x", compat };
    const saved = formToModelSave(form);
    expect(saved.ok && saved.value.compat).toEqual(compat);
  });
});

describe("单价（AI 助手第三部分）", () => {
  it("两格都空 = 没配单价；填了就原样按十进制字符串存（不过浮点）", () => {
    const empty = formToModelSave({ ...emptyModelForm(), model: "m" });
    expect(empty.ok && "price" in empty.value).toBe(false);
    const form = {
      ...emptyModelForm(),
      model: "m",
      price_input: "2.50",
      price_output: "10.000001",
    };
    const saved = formToModelSave(form);
    expect(saved.ok && saved.value.price).toEqual({
      input: "2.50",
      output: "10.000001",
      currency: "CNY",
    });
    const back = modelToForm(model({ price: { input: "2.50", output: "10", currency: "USD" } }));
    expect([back.price_input, back.price_output, back.currency]).toEqual(["2.50", "10", "USD"]);
  });
  it("只填一格、不是数、小数超过 6 位都报在 price 上", () => {
    for (const [i, o] of [
      ["1", ""],
      ["abc", "1"],
      ["1.0000001", "1"],
      ["-1", "1"],
    ])
      expect(
        formToModelSave({ ...emptyModelForm(), model: "m", price_input: i!, price_output: o! }),
      ).toEqual({ ok: false, field: "price" });
  });
});

describe("思考强度档位（AI 助手第三部分）", () => {
  it("空 = 不能切；填 JSON 原样存，读回来是格式化的 JSON", () => {
    const none = formToModelSave({ ...emptyModelForm(), model: "m" });
    expect(none.ok && "thinking" in none.value).toBe(false);
    const thinking = {
      levels: [{ id: "high", label: "高", params: { reasoning_effort: "high" } }],
      default: "high",
    };
    const saved = formToModelSave({
      ...emptyModelForm(),
      model: "m",
      thinking: JSON.stringify(thinking),
    });
    expect(saved.ok && saved.value.thinking).toEqual(thinking);
    expect(JSON.parse(modelToForm(model({ thinking })).thinking)).toEqual(thinking);
  });
  it("不是 JSON、或没有 levels 都报在 thinking 上", () => {
    for (const text of ["{不是", "[]", '{"default": "a"}'])
      expect(formToModelSave({ ...emptyModelForm(), model: "m", thinking: text })).toEqual({
        ok: false,
        field: "thinking",
      });
  });
});
