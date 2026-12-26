import { describe, expect, it } from "vitest";

import { groupMemberStatus } from "@/lib/group-member-status";

const server = { member_ids: ["a", "s"], synced_member_ids: ["s"] };

describe("groupMemberStatus", () => {
  it("按服务端成员和表单勾选比出加入 / 移出 / 不变", () => {
    expect(groupMemberStatus("a", ["a"], server)).toBe("member");
    expect(groupMemberStatus("a", [], server)).toBe("leaving");
    expect(groupMemberStatus("b", ["b"], server)).toBe("joining");
    expect(groupMemberStatus("b", [], server)).toBeNull();
  });
  it("SSO 组带进来的人一律算在组里，勾不勾都一样", () => {
    expect(groupMemberStatus("s", [], server)).toBe("synced");
    expect(groupMemberStatus("s", ["s"], server)).toBe("synced");
  });
  it("新建的组没有服务端那份，不标", () => {
    expect(groupMemberStatus("a", ["a"])).toBeNull();
  });
});
