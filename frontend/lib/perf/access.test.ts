import { describe, expect, it } from "vitest";
import { canAnalyze } from "./access";

const space = (permissions: string[]) => ({ permissions });
const member = { role: "member", tenant_id: "default" };

describe("canAnalyze：谁能看到性能分析入口", () => {
  it("只读成员（只有查看）不行", () => {
    expect(canAnalyze(member, space(["reports.view", "code.view"]))).toBe(false);
  });

  it("空间里有代码编辑权限的成员可以（编辑 / 评审 / 管理员级都是编辑级以上）", () => {
    for (const action of ["code.edit", "code.review", "code.admin"])
      expect(canAnalyze(member, space(["reports.view", action]))).toBe(true);
  });

  it("平台管理员不看空间权限（也不要求选中了空间）", () => {
    expect(canAnalyze({ role: "admin", tenant_id: "default" }, space([]))).toBe(true);
    expect(canAnalyze({ role: "admin", tenant_id: "default" }, undefined)).toBe(true);
  });

  it("身份还没拿到、空间还没选好：不给", () => {
    expect(canAnalyze(undefined, space(["code.edit"]))).toBe(false);
    expect(canAnalyze(member, undefined)).toBe(false);
  });

  it("只给默认租户：别的租户的管理员、编辑者接口都是 403，不该看到入口", () => {
    expect(canAnalyze({ role: "admin", tenant_id: "acme" }, space(["code.admin"]))).toBe(false);
    expect(canAnalyze({ role: "member", tenant_id: "acme" }, space(["code.edit"]))).toBe(false);

    expect(canAnalyze({ role: "admin" }, space(["code.admin"]))).toBe(false);
  });
});
