import { describe, expect, it } from "vitest";
import { reportTree } from "./row-policy-report";

const zhang = {
  id: "u1",
  name: "张三",
  code: "san.zhang",
  email: "san.zhang@x.com",
  values: ["上海园区", "苏州园区"],
};
const li = { id: "u2", name: "李四", code: "lisi", email: "", values: ["北京园区"] };
const missed = [
  { user: "查无此人", reason: "no_account" as const, rows: 2, first_row: 3, values: ["上海园区"] },
  { user: "lisi2", reason: "blank" as const, rows: 1, first_row: 4, values: [] },
  { user: "nobody", reason: "no_account" as const, rows: 1, first_row: 7, values: ["广州园区"] },
];

describe("reportTree", () => {
  it("空关键字全列，没对上的人按原因分组", () => {
    const tree = reportTree([zhang, li], missed, " ");
    expect(tree.matched).toHaveLength(2);
    expect(tree.unmatched.map((g) => [g.reason, g.people.map((p) => p.user)])).toEqual([
      ["no_account", ["查无此人", "nobody"]],
      ["blank", ["lisi2"]],
    ]);
  });
  it("按人名、邮箱、登录码、值都能搜，不分大小写", () => {
    expect(reportTree([zhang, li], missed, "SAN.ZHANG").matched).toEqual([zhang]);
    expect(reportTree([zhang, li], missed, "北京").matched).toEqual([li]);
    const park = reportTree([zhang, li], missed, "上海");
    expect(park.matched).toEqual([zhang]);
    expect(park.unmatched.flatMap((g) => g.people.map((p) => p.user))).toEqual(["查无此人"]);
  });
  it("已对上但不是空间成员的人单列一组，接口客户端留在已对上里", () => {
    const outsider = {
      id: "u3",
      name: "王五",
      code: "wangwu",
      email: "",
      values: ["上海园区"],
      member: false,
    };
    const client = {
      id: "c1",
      name: "报表机器人",
      code: "bot",
      email: "",
      values: ["上海园区"],
      member: false,
      client: true,
    };
    const member = { ...zhang, member: true };
    const tree = reportTree([member, outsider, client], [], "");
    expect(tree.matched).toEqual([member, client]);
    expect(tree.outside).toEqual([outsider]);
    const q = reportTree([member, outsider, client], missed, "王五");
    expect(q.matched).toEqual([]);
    expect(q.outside).toEqual([outsider]);
    expect(q.unmatched).toEqual([]);
    const shanghai = reportTree([member, outsider, client], missed, "上海");
    expect(shanghai.matched).toEqual([member, client]);
    expect(shanghai.outside).toEqual([outsider]);
    expect(shanghai.unmatched.flatMap((g) => g.people.map((p) => p.user))).toEqual(["查无此人"]);
  });
});
