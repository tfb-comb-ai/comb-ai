import { describe, expect, it, vi } from "vitest";
import {
  acceptDefinitionCodeResult,
  createDefinitionCodeState,
  definitionCodeBase,
  dumpDefinitionCode,
  isDefinitionCodeDirty,
  parseDefinitionCode,
  refreshDefinitionCodeState,
} from "./definition-code";

const definition = {
  id: "orders",
  sql: "SELECT \"金额\" FROM orders WHERE day = '2026-10-14'",
  amount: "9007199254740993.1200",
  date: "2026-10-14",
  config: { filters: ["a", "b"], enabled: true, empty: null, ratio: 0.25 },
};

describe("定义文本解析", () => {
  it.each(["json", "yaml"] as const)("%s 往返保留 SQL、金额字符串、日期与嵌套配置", (format) => {
    const parsed = parseDefinitionCode(dumpDefinitionCode(definition, format), format);
    expect(parsed).toEqual({ value: definition, error: null });
  });

  it("JSON 模式拒绝 YAML；YAML 的日期保持字符串", () => {
    expect(parseDefinitionCode("date: 2026-10-14", "json").error?.key).toBe("syntaxError");
    expect(parseDefinitionCode("date: 2026-10-14", "yaml").value).toEqual({ date: "2026-10-14" });
  });

  it("语法错误有一开始的行列和对应文本位置", () => {
    const yaml = parseDefinitionCode("name: orders\nconfig: [\n  abc\n", "yaml");
    expect(yaml.value).toBeNull();
    expect(yaml.error?.key).toBe("syntaxError");
    expect(yaml.error?.line).toBeGreaterThan(1);
    expect(yaml.error?.column).toBeGreaterThanOrEqual(1);
    const json = parseDefinitionCode('{\n  "name": @\n}', "json");
    expect(json.error?.line).toBe(2);
    expect(json.error?.column).toBe(11);
    expect(json.error?.position).toBe(12);
  });

  it.each(["", "[]", "null", "42", '"hello"'])("拒绝非对象根：%s", (text) => {
    expect(parseDefinitionCode(text, "yaml").error?.key).toBe("rootObject");
  });

  it.each([
    ["yaml", "value: .nan", "invalidValue"],
    ["yaml", "value: .inf", "invalidValue"],
    ["json", '{"value": 1e999}', "invalidValue"],
    ["json", '{"value": 9007199254740993}', "unsafeInteger"],
    ["yaml", "value: 9007199254740993", "unsafeInteger"],
    ["yaml", "value: &self\n  child: *self", "invalidValue"],
  ] as const)("拒绝 %s 的不安全值：%s", (format, text, key) => {
    expect(parseDefinitionCode(text, format).error?.key).toBe(key);
  });

  it("拒绝非 JSON 值的序列化，不把 Date/undefined 静默转掉", () => {
    expect(() => dumpDefinitionCode({ value: new Date() }, "json")).toThrow();
    expect(() => dumpDefinitionCode({ value: undefined }, "yaml")).toThrow();
  });

  it("超长文本在解析前拒绝", () => {
    expect(parseDefinitionCode('"'.repeat(2_000_001), "json").error?.key).toBe("tooLong");
  });

  it("短 YAML 的大字符串别名在展开预算内校验，不放大成数 MB 请求", () => {
    const text = `value: &value ${"x".repeat(50_000)}\nitems:\n${"  - *value\n".repeat(101)}`;
    expect(text.length).toBeLessThan(100_000);
    expect(parseDefinitionCode(text, "yaml").error?.key).toBe("tooLong");
  });

  it("序列化前拒绝原始对象的展开体积，不先 stringify 整份对象", () => {
    const value = "x".repeat(50_000);
    const stringify = vi.spyOn(JSON, "stringify");
    try {
      expect(() => dumpDefinitionCode({ items: Array(101).fill(value) }, "json")).toThrow(
        "tooLong",
      );
      expect(() => definitionCodeBase({ items: Array(101).fill(value) })).toThrow("tooLong");
      expect(stringify.mock.calls.some(([item]) => item !== null && typeof item === "object")).toBe(
        false,
      );
    } finally {
      stringify.mockRestore();
    }
  });

  it.each([
    ["? [first,last]\n: data", "stringKey"],
    ["? {name: field}\n: data", "stringKey"],
    ["!!float 9007199254740993: data", "syntaxError"],
    ["42: data", "stringKey"],
    ["true: data", "stringKey"],
  ])("拒绝 YAML 非字符串映射键：%s", (text, key) => {
    expect(parseDefinitionCode(text, "yaml").error?.key).toBe(key);
  });

  it.each(["!!timestamp 2026-10-14", "!!js/function function(){}", "!custom data"])(
    "CORE schema 拒绝不支持的显式标签：%s",
    (value) => {
      expect(parseDefinitionCode(`value: ${value}`, "yaml").error?.key).toBe("syntaxError");
    },
  );

  it("显式字符串键原样保留，不改数字样的键", () => {
    expect(parseDefinitionCode('"9007199254740993": data\n"42": value', "yaml").value).toEqual({
      "9007199254740993": "data",
      "42": "value",
    });
  });

  it("拒绝超过深度与节点预算的内容，包括短文本别名扩张", () => {
    const deep = '{"child":'.repeat(101) + "{}" + "}".repeat(101);
    expect(parseDefinitionCode(deep, "json").error?.key).toBe("tooDeep");
    const many = JSON.stringify({ values: Array.from({ length: 100_001 }, () => 0) });
    expect(parseDefinitionCode(many, "json").error?.key).toBe("tooManyNodes");
    const aliases = ["a: &a [0, 0]"];
    for (let i = 1; i < 18; i++) {
      const name = String.fromCharCode(97 + i);
      const previous = String.fromCharCode(96 + i);
      aliases.push(`${name}: &${name} [*${previous}, *${previous}]`);
    }
    expect(parseDefinitionCode(aliases.join("\n"), "yaml").error?.key).toBe("tooManyNodes");
  });
});

describe("受控编辑状态", () => {
  it.each(["json", "yaml"] as const)("%s 初始化是干净的，文本修改才变脏", (format) => {
    const state = createDefinitionCodeState({ name: "old" }, format);
    expect(isDefinitionCodeDirty(state)).toBe(false);
    expect(isDefinitionCodeDirty({ ...state, text: state.text + " " })).toBe(true);
  });

  it.each(["json", "yaml"] as const)(
    "%s 大定义格式化超限时仍可往返并保持干净",
    (format) => {
      let value: Record<string, unknown> = { items: Array(90_000).fill(0) };
      for (let depth = 0; depth < 20; depth++) value = { nested: value };
      const source = JSON.stringify(value);
      expect(parseDefinitionCode(source, format).error).toBeNull();

      const state = createDefinitionCodeState(value, format);
      expect(state.text.length).toBeLessThanOrEqual(2_000_000);
      expect(parseDefinitionCode(state.text, format)).toEqual({ value, error: null });
      expect(isDefinitionCodeDirty(state)).toBe(false);
    },
    30_000,
  );

  it("外部定义更新只刷新干净文本，脏文本及原基线保留", () => {
    const state = createDefinitionCodeState({ name: "old" });
    expect(refreshDefinitionCodeState(state, { name: "new" }).text).toContain('"new"');
    const dirty = { ...state, text: '{"name":"local"}' };
    expect(refreshDefinitionCodeState(dirty, { name: "remote" })).toBe(dirty);
  });

  it("JSONB 只调整对象键序不算外部变更，数组顺序仍有意义", () => {
    const state = createDefinitionCodeState({ name: "orders", config: { b: 2, a: [1, 2] } });
    expect(refreshDefinitionCodeState(state, { config: { a: [1, 2], b: 2 }, name: "orders" })).toBe(
      state,
    );
    expect(
      refreshDefinitionCodeState(state, { config: { a: [2, 1], b: 2 }, name: "orders" }),
    ).not.toBe(state);
  });

  it("成功使用服务器规范化值作为文本和基线", () => {
    const base = createDefinitionCodeState({ name: "old" });
    const submitted = { ...base, text: '{"name":"saved"}' };
    const accepted = acceptDefinitionCodeResult(submitted, submitted, {
      name: "saved",
      enabled: true,
    });
    expect(parseDefinitionCode(accepted.text, accepted.format).value).toEqual({
      name: "saved",
      enabled: true,
    });
    expect(isDefinitionCodeDirty(accepted)).toBe(false);
  });

  it("保存返回不覆盖更新的输入，只更新已接受基线", () => {
    const base = createDefinitionCodeState({ name: "old" });
    const submitted = { ...base, text: '{"name":"submitted"}' };
    const newer = { ...submitted, text: '{"name":"newer"}' };
    const accepted = acceptDefinitionCodeResult(newer, submitted, { name: "submitted" });
    expect(accepted.text).toBe('{"name":"newer"}');
    expect(JSON.parse(accepted.base)).toEqual({ name: "submitted" });
    expect(isDefinitionCodeDirty(accepted)).toBe(true);
  });

  it("旧请求不能重置已放弃并切到新基线的状态", () => {
    const submitted = {
      ...createDefinitionCodeState({ name: "old" }),
      text: '{"name":"submitted"}',
    };
    const discarded = createDefinitionCodeState({ name: "remote" });
    expect(acceptDefinitionCodeResult(discarded, submitted, { name: "submitted" })).toBe(discarded);
  });
});
