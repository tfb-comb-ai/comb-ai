import { describe, expect, it } from "vitest";

import type { PolicyMember } from "@/lib/contracts.gen";
import { addUsers, addedRows, pastedIds, removeMember } from "./member-editor";

const u = (id: string): PolicyMember => ({ kind: "user", id });
const g = (id: string): PolicyMember => ({ kind: "group", id });

describe("addUsers", () => {
  it("去重，保持已有顺序，新加的在后", () => {
    expect(addUsers([u("a"), g("x"), u("b")], ["b", "c", "c", "a", "d"])).toEqual([
      u("a"),
      g("x"),
      u("b"),
      u("c"),
      u("d"),
    ]);
  });
  it("和用户组同编号的人照样加", () => {
    expect(addUsers([g("a")], ["a"])).toEqual([g("a"), u("a")]);
  });
});

describe("removeMember", () => {
  it("只删同 kind 同 id", () => {
    expect(removeMember([u("a"), g("a"), u("b")], u("a"))).toEqual([g("a"), u("b")]);
    expect(removeMember([u("a"), g("a")], g("a"))).toEqual([u("a")]);
  });
});

describe("addedRows", () => {
  const names = (m: PolicyMember) =>
    ({ a: "张三", b: "李四", x: "财务部", y: "销售部" })[m.id] ?? m.id;
  const origin = new Map([["a", "FIN-ALL"]]);
  it("用户组在前，人的 via 来自 origin", () => {
    expect(addedRows([u("a"), g("x"), u("b"), g("y")], origin, "", names)).toEqual({
      groups: [g("x"), g("y")],
      users: [{ id: "a", via: "FIN-ALL" }, { id: "b" }],
    });
  });
  it("按名字过滤（不分大小写、去首尾空格）", () => {
    expect(addedRows([u("a"), g("x"), u("b")], origin, " 李 ", names)).toEqual({
      groups: [],
      users: [{ id: "b" }],
    });
    expect(addedRows([u("a"), g("x")], origin, "财务", names).groups).toEqual([g("x")]);
  });
});

describe("pastedIds", () => {
  const result = {
    found: [
      { user_id: "a", display_name: "A" },
      { user_id: "o", display_name: "O" },
    ],
    outside: ["o"],
    unknown: ["zzz"],
    ambiguous: ["wang"],
  };
  it("不是空间成员的默认不加，勾了才加", () => {
    expect(pastedIds(result, false)).toEqual(["a"]);
    expect(pastedIds(result, true)).toEqual(["a", "o"]);
  });
  it("空结果", () => {
    expect(pastedIds({}, true)).toEqual([]);
  });
});
