import { describe, expect, it } from "vitest";

import {
  DEFAULT_KEY_CLAIM,
  cellToRule,
  isValidKeyId,
  keyMapEqual,
  keyMapIsComplete,
  ruleToCell,
  withRule,
} from "./identity-keys";

describe("格子 ↔ 来源规则", () => {
  it("整段 / @ 前面带上 claim 名", () => {
    expect(cellToRule("whole", "employeeId")).toEqual({ claim: "employeeId", take: "whole" });
    expect(cellToRule("before_at", "email")).toEqual({ claim: "email", take: "before_at" });
  });

  it("不自动取 = 没有规则", () => {
    expect(cellToRule("off")).toBeUndefined();
    expect(cellToRule("off", "email")).toBeUndefined();
  });

  it("claim 名默认 email，前后空白去掉；空白串不会变成空 claim", () => {
    expect(cellToRule("whole")).toEqual({ claim: DEFAULT_KEY_CLAIM, take: "whole" });
    expect(cellToRule("whole", "  upn ")).toEqual({ claim: "upn", take: "whole" });
    expect(cellToRule("before_at", "   ")).toEqual({ claim: DEFAULT_KEY_CLAIM, take: "before_at" });
    expect(DEFAULT_KEY_CLAIM).toBe("email");
  });

  it("没有规则显示成“不自动取”，有规则按 take 显示", () => {
    expect(ruleToCell(undefined)).toBe("off");
    expect(ruleToCell({ claim: "email", take: "whole" })).toBe("whole");
    expect(ruleToCell({ claim: "email", take: "before_at" })).toBe("before_at");
  });

  it("往返不丢信息", () => {
    for (const cell of ["off", "whole", "before_at"] as const) {
      expect(ruleToCell(cellToRule(cell, "employeeId"))).toBe(cell);
    }
  });
});

describe("某个登录方式的来源表 key_map", () => {
  const base = { workno: { claim: "employeeId", take: "whole" as const } };

  it("withRule 不改原对象；给 undefined = 去掉这个键的规则", () => {
    const next = withRule(base, "uid", { claim: "email", take: "before_at" });
    expect(next).toEqual({ ...base, uid: { claim: "email", take: "before_at" } });
    expect(base).toEqual({ workno: { claim: "employeeId", take: "whole" } });
    expect(withRule(next, "workno", undefined)).toEqual({
      uid: { claim: "email", take: "before_at" },
    });
  });

  it("keyMapEqual 不看键的顺序、看每条规则的 claim 和 take", () => {
    const a = {
      x: { claim: "a", take: "whole" as const },
      y: { claim: "b", take: "before_at" as const },
    };
    const b = {
      y: { claim: "b", take: "before_at" as const },
      x: { claim: "a", take: "whole" as const },
    };
    expect(keyMapEqual(a, b)).toBe(true);
    expect(keyMapEqual(a, { ...b, y: { claim: "b", take: "whole" } })).toBe(false);
    expect(keyMapEqual(a, { x: a.x })).toBe(false);
    expect(keyMapEqual({}, undefined)).toBe(true);
  });

  it("claim 名只有空白的规则不能保存", () => {
    expect(keyMapIsComplete(base)).toBe(true);
    expect(keyMapIsComplete({ ...base, uid: { claim: "  ", take: "whole" } })).toBe(false);
    expect(keyMapIsComplete({})).toBe(true);
  });
});

describe("键编号", () => {
  it("小写字母开头，小写字母 / 数字 / 下划线，最长 32 个字符", () => {
    expect(isValidKeyId("workno")).toBe(true);
    expect(isValidKeyId("emp_id2")).toBe(true);
    expect(isValidKeyId("a".repeat(32))).toBe(true);
    expect(isValidKeyId("a".repeat(33))).toBe(false);
    expect(isValidKeyId("")).toBe(false);
    expect(isValidKeyId("1abc")).toBe(false);
    expect(isValidKeyId("_abc")).toBe(false);
    expect(isValidKeyId("Workno")).toBe(false);
    expect(isValidKeyId("work-no")).toBe(false);
  });

  it("内置的三种名字留给内置匹配方式", () => {
    for (const builtin of ["code", "email", "name"]) expect(isValidKeyId(builtin)).toBe(false);
    expect(isValidKeyId("code2")).toBe(true);
  });
});
