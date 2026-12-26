import { describe, expect, it } from "vitest";
import {
  buildFolderHierarchy,
  folderAncestors,
  searchFolderHierarchy,
  grantKey,
  normalizeGrant,
  upsertScopedGrant,
  revokeScopedGrant,
  presetActions,
  grantableForScope,
  permissionPreset,
  effectiveAccessState,
  folderContents,
} from "./folder-access";

describe("folder permissions hierarchy", () => {
  it("includes workflows in the same directory contents as tables and reports", () => {
    const tree = buildFolderHierarchy([{ id: "folder", name: "Shared folder" }]);
    const items = [
      { id: "flow", name: "Flow", kind: "workflow", parent_kind: "folder", parent_id: "folder" },
      { id: "table", name: "Table", kind: "table", parent_kind: "folder", parent_id: "folder" },
      { id: "report", name: "Chart", kind: "report", parent_kind: "folder", parent_id: "folder" },
    ];
    expect(folderContents(items, tree, "folder").children.map((item) => item.id)).toEqual([
      "flow",
      "table",
      "report",
    ]);
  });

  it("uses real parent IDs, preserves duplicate names and includes ancestors in search", () => {
    const tree = buildFolderHierarchy([
      { id: "a", name: "Shared", parent_id: null },
      { id: "b", name: "Shared", parent_id: null },
      { id: "leaf", name: "Needle", parent_id: "a" },
      { id: "deep", name: "Deep", parent_id: "leaf" },
    ]);
    expect(tree.roots.map((node) => node.id)).toEqual(["a", "b"]);
    expect(tree.byId.get("a")?.children.map((node) => node.id)).toEqual(["leaf"]);
    expect(folderAncestors(tree, "deep").map((node) => node.id)).toEqual(["a", "leaf", "deep"]);
    expect([...searchFolderHierarchy(tree, "Needle")].sort()).toEqual(["a", "leaf"]);
  });

  it("retains accessible children when their parent is unavailable without inventing its name", () => {
    const tree = buildFolderHierarchy([
      { id: "visible", name: "Visible child", parent_id: "hidden-parent" },
      { id: "nested", name: "Nested", parent_id: "visible" },
    ]);
    expect(tree.detached.map((node) => node.id)).toEqual(["visible"]);
    expect(tree.byId.has("hidden-parent")).toBe(false);
    expect(tree.byId.get("visible")?.children.map((node) => node.id)).toEqual(["nested"]);
  });

  it("breaks cycles, self-parenting and duplicate IDs without losing or rendering nodes twice", () => {
    const tree = buildFolderHierarchy([
      { id: "a", name: "A", parent_id: "b" },
      { id: "b", name: "B", parent_id: "a" },
      { id: "c", name: "C", parent_id: "a" },
      { id: "self", name: "Self", parent_id: "self" },
      { id: "a", name: "Duplicate", parent_id: null },
    ]);
    const walk = (nodes: typeof tree.roots): string[] =>
      nodes.flatMap((node) => [node.id, ...walk(node.children)]);
    expect(walk([...tree.roots, ...tree.detached]).sort()).toEqual(["a", "b", "c", "self"]);
    expect(tree.invalidIds.size).toBeGreaterThan(0);
    expect(folderAncestors(tree, "c").length).toBeLessThanOrEqual(3);
  });

  it("keeps separately authorized resources visible when their real folder parent is inaccessible", () => {
    const tree = buildFolderHierarchy([
      { id: "folder", name: "Visible folder", parent_kind: "folder", parent_id: null },
    ]);
    const resources = [
      { id: "root", name: "Root report", kind: "report", parent_kind: null, parent_id: null },
      {
        id: "orphan",
        name: "Allowed report",
        kind: "report",
        parent_kind: "folder",
        parent_id: "hidden",
      },
      {
        id: "table",
        name: "Classification table",
        kind: "table",
        parent_kind: "classification",
        parent_id: "hidden",
      },
      { id: "untyped", name: "Unspecified parent", kind: "table", parent_id: "folder" },
      {
        id: "child",
        name: "Child model",
        kind: "model",
        parent_kind: "folder",
        parent_id: "folder",
      },
      {
        id: "secret",
        name: "Credential",
        kind: "credential",
        parent_kind: "folder",
        parent_id: "hidden",
      },
      {
        id: "shared",
        name: "Shared report",
        kind: "report",
        parent_kind: "folder",
        parent_id: "hidden",
        shared: true,
      },
    ];
    const root = folderContents(resources, tree, null);
    expect(root.children.map((item) => item.id)).toEqual(["root", "table", "untyped"]);
    expect(root.detached.map((item) => item.id)).toEqual(["orphan"]);
    expect(folderContents(resources, tree, "folder").children.map((item) => item.id)).toEqual([
      "child",
    ]);
    expect(JSON.stringify(root)).not.toContain("Hidden folder name");
  });

  it("does not turn non-folder classification parents into folder hierarchy", () => {
    const tree = buildFolderHierarchy([
      { id: "parent", name: "Parent", parent_kind: null, parent_id: null },
      { id: "child", name: "Child", parent_kind: "classification", parent_id: "parent" },
    ]);
    expect(tree.roots.map((node) => node.id)).toEqual(["child", "parent"]);
    expect(tree.byId.get("parent")?.children).toEqual([]);
  });

  it("uses repaired folder edges for child lists instead of reintroducing a self cycle", () => {
    const resources = [
      { id: "self", name: "Self", kind: "folder", parent_kind: "folder", parent_id: "self" },
    ];
    const tree = buildFolderHierarchy(resources);
    expect(folderContents(resources, tree, null).detached.map((item) => item.id)).toEqual(["self"]);
    expect(folderContents(resources, tree, "self").children).toEqual([]);
  });
});

describe("scoped access rule drafts", () => {
  const allowSelf = {
    subject_type: "user" as const,
    subject_id: "reader",
    effect: "allow" as const,
    apply_to: "self" as const,
    actions: ["view"],
  };
  const denyChildren = {
    ...allowSelf,
    effect: "deny" as const,
    apply_to: "descendants" as const,
    actions: ["delete"],
  };

  it("preserves legacy allow rules and their existing recursive folder scope", () => {
    expect(
      normalizeGrant({ subject_type: "user", subject_id: "reader", actions: ["view"] }),
    ).toEqual({
      ...allowSelf,
      apply_to: "self_and_descendants",
    });
    expect(normalizeGrant(denyChildren)).toEqual(denyChildren);
  });

  it("updates and revokes only the selected subject, effect and scope", () => {
    const changed = upsertScopedGrant(
      [allowSelf, denyChildren],
      { ...allowSelf, actions: ["view", "edit", "unknown"] },
      ["view", "edit"],
    );
    expect(changed.find((rule) => grantKey(rule) === grantKey(allowSelf))?.actions).toEqual([
      "view",
      "edit",
    ]);
    expect(changed.find((rule) => grantKey(rule) === grantKey(denyChildren))).toEqual(denyChildren);
    expect(revokeScopedGrant(changed, grantKey(allowSelf))).toEqual([denyChildren]);
  });

  it("moves a rule between scopes only when its original identity is explicitly supplied", () => {
    const moved = upsertScopedGrant(
      [allowSelf, denyChildren],
      { ...allowSelf, apply_to: "self_and_descendants" },
      ["view"],
      grantKey(allowSelf),
    );
    expect(moved).toHaveLength(2);
    expect(moved.some((rule) => grantKey(rule) === grantKey(allowSelf))).toBe(false);
    expect(moved.some((rule) => rule.effect === "deny")).toBe(true);
  });

  it("uses type-supported preset actions and never expands an explicit deny selection", () => {
    expect(presetActions("readonly", ["view", "edit", "delete", "manage"])).toEqual(["view"]);
    expect(presetActions("editable", ["view", "use", "edit", "publish"])).toEqual([
      "view",
      "use",
      "edit",
    ]);
    expect(presetActions("deletable", ["view", "use", "edit", "delete", "publish"])).toEqual([
      "view",
      "use",
      "edit",
      "delete",
    ]);
    expect(permissionPreset(["view", "publish"], ["view", "edit", "publish"])).toBe("custom");
    expect(upsertScopedGrant([], denyChildren, ["view", "delete"])[0].actions).toEqual(["delete"]);
  });

  it("labels actual access from allowed actions without treating raw allow rules as effective access", () => {
    expect(effectiveAccessState(["view", "use"])).toEqual(["readOnly"]);
    expect(effectiveAccessState(["view", "edit", "delete"])).toEqual(["canEdit", "canDelete"]);
    expect(effectiveAccessState(["manage"])).toEqual(["manageOnly"]);
    expect(effectiveAccessState([])).toEqual(["noAccess"]);
  });

  it("keeps an explicit empty server delegation limit closed", () => {
    expect(
      grantableForScope("descendants", { descendants: [] }, ["view", "edit"], ["manage"]),
    ).toEqual([]);
    expect(grantableForScope("self", {}, ["view"], ["edit"])).toEqual([]);
    expect(grantableForScope("self", undefined, [], ["edit"])).toEqual([]);
    expect(grantableForScope("self", undefined, undefined, ["view"])).toEqual(["view"]);
  });
});
