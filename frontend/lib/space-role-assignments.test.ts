import { describe, expect, it } from "vitest";
import type { SpaceGroup, SpaceMemberOut } from "./contracts.gen";
import { roleMemberAssignments, canReadSpaceRoster, canModifyRole } from "./space-role-assignments";

const members: SpaceMemberOut[] = [
  { user_id: "owner", display_name: "Owner", is_owner: true, role_ids: ["reader"], actions: [] },
  { user_id: "alice", display_name: "Alice", role_ids: ["reader"], actions: [] },
  { user_id: "bob", display_name: "Bob", role_ids: [], actions: [] },
  { user_id: "charlie", display_name: "Charlie", role_ids: [], actions: ["reports.view"] },
];
const groups: SpaceGroup[] = [
  {
    id: "analysts",
    name: "Analysts",
    description: "",
    revision: 1,
    role_ids: ["reader"],
    member_ids: ["alice", "bob", "former", "owner"],
  },
  {
    id: "finance",
    name: "Finance",
    description: "",
    revision: 1,
    role_ids: ["reader"],
    member_ids: ["bob"],
  },
  {
    id: "writers",
    name: "Writers",
    description: "",
    revision: 1,
    role_ids: ["writer"],
    member_ids: ["charlie"],
  },
];

describe("role member assignments", () => {
  it("deduplicates direct and group assignments and retains their separate sources", () => {
    expect(roleMemberAssignments("reader", members, groups)).toEqual([
      {
        user_id: "alice",
        display_name: "Alice",
        direct: true,
        groups: [{ id: "analysts", name: "Analysts" }],
      },
      {
        user_id: "bob",
        display_name: "Bob",
        direct: false,
        groups: [
          { id: "analysts", name: "Analysts" },
          { id: "finance", name: "Finance" },
        ],
      },
    ]);
  });

  it("does not infer a role assignment from equal legacy actions or a missing member", () => {
    expect(
      roleMemberAssignments("reader", members, groups).map((person) => person.user_id),
    ).toEqual(["alice", "bob"]);
    expect(
      roleMemberAssignments("writer", members, groups).map((person) => person.user_id),
    ).toEqual(["charlie"]);
    expect(roleMemberAssignments("unknown", members, groups)).toEqual([]);
    expect(roleMemberAssignments("reader", [], groups)).toEqual([]);
  });
});

describe("role and roster authorization boundaries", () => {
  it("matches all and only the capabilities accepted by the space roster endpoint", () => {
    for (const capability of [
      "members.manage",
      "groups.manage",
      "roles.manage",
      "access.manage",
      "space.manage",
    ])
      expect(canReadSpaceRoster([capability])).toBe(true);
    expect(canReadSpaceRoster(["folders.manage", "reports.manage"])).toBe(false);
    expect(canReadSpaceRoster([])).toBe(false);
  });

  it("keeps role management separate from space management and blocks protected old actions", () => {
    expect(canModifyRole(["space.manage", "reports.view"], ["reports.view"])).toBe(false);
    expect(canModifyRole(["roles.manage", "reports.view"], ["reports.view"])).toBe(true);
    expect(
      canModifyRole(["roles.manage", "reports.view"], ["reports.view", "reports.export"]),
    ).toBe(false);
    expect(canModifyRole(["roles.manage"], [])).toBe(true);
  });
});
