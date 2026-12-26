// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";

import type { ChatOptions } from "@/lib/assistant.gen";

import {
  canSeeImages,
  CHOICE_KEY,
  effectiveModelId,
  exampleQuestions,
  readRemembered,
  resolveChoice,
  writeRemembered,
} from "./options";

const model = (id: string, isDefault = false) => ({
  id,
  label: `模型${id}`,
  provider: "p",
  context_window: 128000,
  max_output_tokens: 8192,
  is_default: isDefault,
});
const options = (over: Partial<ChatOptions> = {}): ChatOptions => ({
  models: [model("1", true), model("2")],
  default_model: "1",
  examples: ["示例一", "示例二"],
  ...over,
});

describe("resolveChoice：记住的选择过期了就退回默认", () => {
  it("记住的模型还在：原样沿用", () => {
    expect(resolveChoice(options(), { model: "2" })).toEqual({ model: "2" });
  });
  it("记住的模型下线了：回到「跟随默认」(null)，不留一个下拉里没有的 id", () => {
    expect(resolveChoice(options(), { model: "99" })).toEqual({ model: null });
  });
  it("什么都没记过：跟随默认模型", () => {
    expect(resolveChoice(options(), {})).toEqual({ model: null });
  });
});

describe("思考强度：只留当前大模型有的档位", () => {
  const thinking = [
    { id: "low", label: "低" },
    { id: "high", label: "高" },
  ];
  const withLevels = () =>
    options({ models: [{ ...model("1", true), thinking }, model("2")], default_model: "1" });
  it("跟随默认、默认大模型有这一档：沿用", () => {
    expect(resolveChoice(withLevels(), { model: null, thinking: "high" })).toEqual({
      model: null,
      thinking: "high",
    });
  });
  it("换到没有档位的大模型、或档位已经下掉：丢掉，不发一个对方不认的值", () => {
    expect(resolveChoice(withLevels(), { model: "2", thinking: "high" })).toEqual({ model: "2" });
    expect(resolveChoice(withLevels(), { model: "1", thinking: "max" })).toEqual({ model: "1" });
  });
});

describe("effectiveModelId：明确选的 > 平台默认", () => {
  it("依次回退", () => {
    expect(effectiveModelId(options(), { model: "2" })).toBe("2");
    expect(effectiveModelId(options(), { model: null })).toBe("1");
    expect(
      effectiveModelId(options({ models: [], default_model: null }), { model: null }),
    ).toBeNull();
  });
});

describe("记住选择：localStorage 不可用也不能影响渲染", () => {
  beforeEach(() => localStorage.clear());
  it("写了能读回来；坏数据读成空", () => {
    writeRemembered({ model: "2" });
    expect(readRemembered()).toEqual({ model: "2" });
    localStorage.setItem(CHOICE_KEY, "{不是 json");
    expect(readRemembered()).toEqual({});
    localStorage.setItem(CHOICE_KEY, JSON.stringify({ mode: 5, model: {} }));
    expect(readRemembered()).toEqual({});
  });
  it("思考强度一起记住", () => {
    writeRemembered({ model: null, thinking: "high" });
    expect(readRemembered()).toEqual({ model: null, thinking: "high" });
  });
  it("去掉模式之前记下的 mode 读到就丢掉，大模型照旧沿用", () => {
    localStorage.setItem(CHOICE_KEY, JSON.stringify({ mode: "report", model: "2" }));
    expect(readRemembered()).toEqual({ model: "2" });
  });
  it("访问 localStorage 抛错时读写都静默失败", () => {
    const real = Object.getOwnPropertyDescriptor(window, "localStorage")!;
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    try {
      expect(() => writeRemembered({ model: null })).not.toThrow();
      expect(readRemembered()).toEqual({});
    } finally {
      Object.defineProperty(window, "localStorage", real);
    }
  });
});

describe("exampleQuestions：服务端给的在前，再补用户能看到的语义模型生成的", () => {
  const published = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      name: `模型${i}`,
      members: [
        {
          name: `v${i}`,
          title: `视图${i}`,
          measures: [{ name: `v${i}.amount`, label: "营收" }],
          dimensions: [
            { name: `v${i}.day`, label: "日期", type: "time" },
            { name: `v${i}.region`, label: "区域", type: "string" },
          ],
        },
      ],
    }));
  const make = {
    trend: (model: string, measure: string) => `「${model}」${measure}趋势`,
    top: (dimension: string, measure: string) => `按${dimension}看${measure}前十`,
  };

  it("先放服务端给的，再补至多两条生成的", () => {
    const got = exampleQuestions(["示例一", "示例二"], published(3), make);
    expect(got.slice(0, 2)).toEqual(["示例一", "示例二"]);
    expect(got).toHaveLength(4);
    expect(got[2]).toBe("「模型0」营收趋势");
    expect(got[3]).toBe("按区域看营收前十");
  });
  it("去重、总数有上限，缺度量 / 维度的模型不崩", () => {
    const messy = [
      { name: "空", members: [] },
      { name: "无度量", members: [{ name: "v", measures: [], dimensions: [] }] },
      ...published(1),
    ];
    const got = exampleQuestions(["同一条", "同一条", "a", "b", "c", "d", "e", "f"], messy, make);
    expect(new Set(got).size).toBe(got.length);
    expect(got.length).toBeLessThanOrEqual(6);
    expect(got.slice(0, 5)).toEqual(["同一条", "a", "b", "c", "d"]);
  });
  it("没有示例或没有语义模型也返回数组", () => {
    expect(exampleQuestions([], [], make)).toEqual([]);
    expect(exampleQuestions(["示例一"], [], make)).toEqual(["示例一"]);
  });
});

describe("canSeeImages：实际要用的大模型能不能识图（发送前提示用）", () => {
  const vision = { ...model("2"), input_modalities: ["text", "image"] };
  const opts = options({ models: [model("1", true), vision] });
  it("跟随默认、默认只收文字：不能；明确选了能识图的：能", () => {
    expect(canSeeImages(opts, { model: null })).toBe(false);
    expect(canSeeImages(opts, { model: "2" })).toBe(true);
    expect(
      canSeeImages(options({ default_model: "2", models: [model("1"), vision] }), { model: null }),
    ).toBe(true);
  });
  it("选项还没到、或者一个大模型都没有：不提示（不知道就不吓人）", () => {
    expect(canSeeImages(undefined, null)).toBe(true);
    expect(canSeeImages(options({ models: [], default_model: null }), { model: null })).toBe(true);
  });
});
