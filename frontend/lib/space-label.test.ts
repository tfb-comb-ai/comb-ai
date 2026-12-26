import { describe, expect, it } from "vitest";
import {
  personalSpaceRelationship,
  personalSpaceRelationshipKey,
  spaceDisplayLabel,
} from "./space-label";

describe("personal space collaboration labels", () => {
  const space = { name: "Analysis", kind: "personal", owner_id: "owner", owner_name: "Alex" };
  it("keeps names for one's own space and identifies the owner for invited spaces", () => {
    expect(spaceDisplayLabel(space, "owner")).toEqual({ name: "Analysis", owner: null });
    expect(spaceDisplayLabel(space, "guest")).toEqual({ name: "Analysis", owner: "Alex" });
    expect(personalSpaceRelationship(space, "owner")).toBe("own");
    expect(personalSpaceRelationship(space, "guest")).toBe("invited");
  });
  it("preserves team labels and uses the stable owner ID if no name is available", () => {
    expect(spaceDisplayLabel({ ...space, kind: "team" }, "guest")).toEqual({
      name: "Analysis",
      owner: null,
    });
    expect(spaceDisplayLabel({ ...space, owner_name: "" }, "guest")).toEqual({
      name: "Analysis",
      owner: "owner",
    });
    expect(personalSpaceRelationship({ ...space, kind: "team" }, "guest")).toBeNull();
  });
  it("labels other people's personal spaces an admin sees as admin access, not invited", () => {
    const seen = { ...space, via_admin: true };
    expect(personalSpaceRelationship(seen, "admin")).toBe("admin");
    expect(spaceDisplayLabel(seen, "admin")).toEqual({ name: "Analysis", owner: "Alex" });

    expect(personalSpaceRelationship(seen, "owner")).toBe("own");
    expect(personalSpaceRelationshipKey("admin")).toBe("common:settings.adminPersonalSpace");
    expect(personalSpaceRelationshipKey("invited")).toBe("common:settings.invitedPersonalSpace");
  });
});
