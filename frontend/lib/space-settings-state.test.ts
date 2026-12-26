import { describe, expect, it } from "vitest";
import { managedSpace, filterManagedSpaces, updateGrant } from "./space-settings-state";

const spaces = [
  { id: "personal", name: "My space", kind: "personal", archived: false },
  { id: "sales", name: "Sales", kind: "team", archived: false },
  { id: "archive", name: "Old sales", kind: "team", archived: true },
];

describe("settings management context", () => {
  it("never falls back to a private space when a target is inaccessible", () => {
    expect(managedSpace(spaces, "missing")).toBeUndefined();
    expect(managedSpace(spaces, null)).toBeUndefined();
    expect(managedSpace(spaces, "sales")?.id).toBe("sales");
  });
  it("searches names without exposing archived spaces in the active filter", () => {
    expect(filterManagedSpaces(spaces, "  SALES  ", "active").map((s) => s.id)).toEqual(["sales"]);
    expect(filterManagedSpaces(spaces, "sales", "archived").map((s) => s.id)).toEqual(["archive"]);
    expect(filterManagedSpaces(spaces, "", "all").map((s) => s.id)).toEqual([
      "personal",
      "sales",
      "archive",
    ]);
  });
});

describe("resource grant editing", () => {
  it("replaces only the chosen subject and retains grants to other subjects", () => {
    const old = [
      { subject_type: "user" as const, subject_id: "alice", actions: ["view"] },
      { subject_type: "group" as const, subject_id: "analysts", actions: ["use"] },
    ];
    expect(updateGrant(old, "user", "alice", ["view", "edit", "view"], ["view", "edit"])).toEqual([
      { subject_type: "group", subject_id: "analysts", actions: ["use"] },
      { subject_type: "user", subject_id: "alice", actions: ["view", "edit"] },
    ]);
    expect(old[0].actions).toEqual(["view"]);
  });
  it("removes empty grants and rejects actions unavailable for this resource type", () => {
    const old = [{ subject_type: "user" as const, subject_id: "alice", actions: ["view"] }];
    expect(updateGrant(old, "user", "alice", [], ["view"])).toEqual([]);
    expect(updateGrant([], "user", "alice", ["share", "view"], ["view"])).toEqual([
      { subject_type: "user", subject_id: "alice", actions: ["view"] },
    ]);
    expect(updateGrant([], "user", "", ["view"], ["view"])).toEqual([]);
  });
});
