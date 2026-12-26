import { describe, expect, it } from "vitest";

import { accountSummary, needsTeamSpaceNotice } from "@/lib/team-space-notice";

describe("needsTeamSpaceNotice", () => {
  const personal = { kind: "personal" };
  const team = { kind: "team" };

  it("shows for a member who only has a personal space", () => {
    expect(needsTeamSpaceNotice({ role: "viewer", spaces: [personal], loading: false })).toBe(true);
    expect(needsTeamSpaceNotice({ role: "viewer", spaces: [], loading: false })).toBe(true);
  });

  it("stays quiet once they are in a team, for admins, and while loading", () => {
    expect(needsTeamSpaceNotice({ role: "viewer", spaces: [personal, team], loading: false })).toBe(
      false,
    );
    expect(needsTeamSpaceNotice({ role: "admin", spaces: [personal], loading: false })).toBe(false);
    expect(needsTeamSpaceNotice({ role: "viewer", spaces: undefined, loading: true })).toBe(false);
    expect(needsTeamSpaceNotice({ role: undefined, spaces: [personal], loading: false })).toBe(
      false,
    );
  });
});

describe("accountSummary", () => {
  const labels = { name: "姓名", code: "登录码", email: "邮箱" };
  it("lists what an admin needs to find the person", () => {
    expect(
      accountSummary({ display_name: "张三", code: "zhangsan", email: "z@corp.com" }, labels),
    ).toBe("姓名：张三\n登录码：zhangsan\n邮箱：z@corp.com");
    expect(accountSummary({ code: "lisi", email: null }, labels)).toBe("姓名：lisi\n登录码：lisi");
  });
});
