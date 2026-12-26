import { describe, expect, it } from "vitest";
import { selectSpace, spaceQueryKey, selectedMemberActions } from "./space-selection";

describe("空间选择与授权边界", () => {
  const spaces = [
    { id: "personal", kind: "personal" as const },
    { id: "team", kind: "team" as const },
  ];
  it("失效选择回到自己的个人空间，空目录不保留旧空间", () => {
    expect(selectSpace(spaces, "team")?.id).toBe("team");
    expect(selectSpace(spaces, "removed")?.id).toBe("personal");
    expect(selectSpace([], "team")).toBeUndefined();
  });
  it("成员缓存区分租户、身份和空间", () => {
    const key = spaceQueryKey("tenant-a", "user:a", "one", "members");
    expect(key).not.toEqual(spaceQueryKey("tenant-b", "user:a", "one", "members"));
    expect(key).not.toEqual(spaceQueryKey("tenant-a", "user:b", "one", "members"));
    expect(key).not.toEqual(spaceQueryKey("tenant-a", "user:a", "two", "members"));
  });
  it("加入他人的个人空间后，无效偏好优先回到自己的个人空间", () => {
    const shared = [
      { id: "invited", kind: "personal", owner_id: "other" },
      { id: "own", kind: "personal", owner_id: "self" },
      { id: "team", kind: "team", owner_id: "other" },
    ];
    expect(selectSpace(shared, "removed", "self")?.id).toBe("own");
    expect(selectSpace(shared, "invited", "self")?.id).toBe("invited");
    expect(selectSpace(shared, null, "self")?.id).toBe("own");
    expect(selectSpace([], "removed", "self")).toBeUndefined();
  });
  it("不默认授权，也不能通过成员授权授予所有者权限或未知操作", () => {
    expect(selectedMemberActions([])).toEqual([]);
    expect(
      selectedMemberActions(["space.manage", "connections.use", "unknown", "connections.use"]),
    ).toEqual(["connections.use"]);
  });
});
