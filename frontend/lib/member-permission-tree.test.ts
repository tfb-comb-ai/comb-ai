import { describe, expect, it } from "vitest";
import {
  buildMemberPermissionTree,
  flattenMemberPermissionTree,
  memberResourceKey,
  prepareMemberPermissionBatch,
  type MemberPermissionResource,
} from "./member-permission-tree";

const resource = (
  id: string,
  patch: Partial<MemberPermissionResource> = {},
): MemberPermissionResource => ({
  kind: "report",
  id,
  name: id,
  space_id: "team",
  parent_kind: null,
  parent_id: null,
  inherit: true,
  permissions: ["view"],
  platform_required_actions: [],
  shared: false,
  explanation: [],
  revision: 3,
  can_manage: true,
  direct_grants: [],
  grantable_actions_by_scope: { self: ["view", "edit", "delete", "export", "manage"] },
  ...patch,
});

describe("member permission tree", () => {
  it("joins all development resource kinds to the same folders without merging equal IDs", () => {
    const folder = resource("same", { kind: "folder" });
    const nodes = buildMemberPermissionTree([
      resource("same", { parent_kind: "folder", parent_id: "same" }),
      resource("flow", { kind: "workflow", parent_kind: "folder", parent_id: "same" }),
      resource("data", { kind: "table", parent_kind: "folder", parent_id: "same" }),
      folder,
    ]);
    expect(nodes.local).toHaveLength(1);
    expect(nodes.local[0].children.map((n) => n.resource.kind).sort()).toEqual([
      "report",
      "table",
      "workflow",
    ]);
    expect(memberResourceKey(folder)).not.toBe(memberResourceKey(resource("same")));
  });
  it("keeps a hidden-parent child visible without fabricating hidden directory metadata", () => {
    const nodes = buildMemberPermissionTree([
      resource("known", { parent_kind: "folder", parent_id: "secret" }),
    ]);
    expect(nodes.local.map((n) => n.resource.id)).toEqual(["known"]);
    expect(nodes.local[0].children).toEqual([]);
  });
  it("separates controlled shared references even when IDs match a local directory", () => {
    const nodes = buildMemberPermissionTree([
      resource("root", { kind: "folder" }),
      resource("shared", {
        shared: true,
        source_space_id: "source",
        parent_kind: "folder",
        parent_id: "root",
      }),
    ]);
    expect(nodes.local[0].children).toEqual([]);
    expect(nodes.shared.map((n) => n.resource.id)).toEqual(["shared"]);
  });
  it("breaks cyclic parent metadata deterministically and never drops accessible rows", () => {
    const nodes = buildMemberPermissionTree([
      resource("a", { kind: "folder", parent_kind: "folder", parent_id: "b" }),
      resource("b", { kind: "folder", parent_kind: "folder", parent_id: "a" }),
      resource("self", { kind: "folder", parent_kind: "folder", parent_id: "self" }),
    ]);
    const rows = flattenMemberPermissionTree(nodes.local, new Set(nodes.local.map((n) => n.key)));
    expect(new Set(rows.map((n) => n.node.resource.id))).toEqual(new Set(["a", "b", "self"]));
  });
  it("searches collapsed descendants while retaining only their visible ancestors", () => {
    const nodes = buildMemberPermissionTree([
      resource("root", { kind: "folder" }),
      resource("child", { kind: "folder", parent_kind: "folder", parent_id: "root" }),
      resource("match", { name: "Revenue", parent_kind: "folder", parent_id: "child" }),
      resource("other"),
    ]);
    expect(
      flattenMemberPermissionTree(nodes.local, new Set()).map((row) => row.node.resource.id),
    ).toEqual(["root", "other"]);
    expect(
      flattenMemberPermissionTree(nodes.local, new Set(), "revenue").map((row) => [
        row.node.resource.id,
        row.depth,
      ]),
    ).toEqual([
      ["root", 0],
      ["child", 1],
      ["match", 2],
    ]);
  });
});

describe("member resource batch preparation", () => {
  it("uses saved revisions, folder scope and file self without changing drafts", () => {
    const folder = resource("folder", {
      kind: "folder",
      grantable_actions_by_scope: { self_and_descendants: ["view", "edit"] },
    });
    const file = resource("report");
    const result = prepareMemberPermissionBatch([folder, file], "reader", "self_and_descendants", {
      view: "allow",
      edit: "deny",
      export: "keep",
    });
    expect(result).toEqual({
      ok: true,
      items: [
        {
          kind: "folder",
          resource_id: "folder",
          expected_revision: 3,
          apply_to: "self_and_descendants",
          patch: { view: "allow", edit: "deny" },
        },
        {
          kind: "report",
          resource_id: "report",
          expected_revision: 3,
          apply_to: "self",
          patch: { view: "allow", edit: "deny" },
        },
      ],
    });
    expect(file.direct_grants).toEqual([]);
  });
  it("fails the whole draft when any selected resource is shared or not manageable", () => {
    for (const forbidden of [
      resource("shared", { shared: true }),
      resource("readonly", { can_manage: false }),
    ]) {
      expect(
        prepareMemberPermissionBatch([resource("editable"), forbidden], "reader", "self", {
          view: "allow",
        }),
      ).toMatchObject({ ok: false, reason: "unavailable" });
    }
  });
  it("does not fall back from explicit empty scope ceilings or patch unsupported actions", () => {
    expect(
      prepareMemberPermissionBatch(
        [
          resource("folder", {
            kind: "folder",
            grantable_actions_by_scope: { self: ["view"], descendants: [] },
          }),
        ],
        "reader",
        "descendants",
        { view: "allow" },
      ),
    ).toMatchObject({ ok: false, reason: "unsupported_actions" });
    expect(
      prepareMemberPermissionBatch([resource("report")], "reader", "self", { run: "allow" }),
    ).toMatchObject({ ok: false, reason: "unsupported_actions" });
  });
  it("protects an old direct rule containing rights above the caller ceiling", () => {
    const file = resource("report", {
      direct_grants: [
        {
          subject_type: "user",
          subject_id: "reader",
          effect: "allow",
          apply_to: "self",
          actions: ["view", "publish"],
        },
      ],
    });
    expect(
      prepareMemberPermissionBatch([file], "reader", "self", { view: "remove" }),
    ).toMatchObject({ ok: false, reason: "protected_rules" });
  });
  it("rejects duplicate targets, empty changes and over-limit requests before sending", () => {
    const file = resource("report");
    expect(
      prepareMemberPermissionBatch([file, file], "reader", "self", { view: "allow" }),
    ).toMatchObject({ ok: false });
    expect(prepareMemberPermissionBatch([file], "reader", "self", { view: "keep" })).toMatchObject({
      ok: false,
      reason: "empty",
    });
    expect(
      prepareMemberPermissionBatch(
        Array.from({ length: 101 }, (_, i) => resource(String(i))),
        "reader",
        "self",
        { view: "allow" },
      ),
    ).toMatchObject({ ok: false, reason: "limit" });
  });
});
