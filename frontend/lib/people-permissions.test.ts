import { describe, expect, it } from "vitest";
import {
  applyBulkPermissionPatch,
  revokePeopleDirectGrants,
  peoplePermissionsCsv,
} from "./people-permissions";
import type { ScopedGrantDraft } from "./folder-access";

const grant = (
  id: string,
  actions: string[],
  effect: "allow" | "deny" = "allow",
  scope: ScopedGrantDraft["apply_to"] = "self",
): ScopedGrantDraft => ({ subject_type: "user", subject_id: id, effect, apply_to: scope, actions });
const limits = {
  self: ["view", "edit", "delete", "export", "manage"],
  self_and_descendants: ["view", "edit", "delete", "export", "manage"],
  descendants: ["view", "edit", "delete", "export", "manage"],
};

describe("bulk personnel permissions", () => {
  it("changes only chosen actions and users, preserving scopes, groups and input", () => {
    const grants: ScopedGrantDraft[] = [
      grant("a", ["view", "export"]),
      grant("a", ["edit"], "deny"),
      grant("a", ["delete"], "allow", "descendants"),
      grant("b", ["view"]),
      { ...grant("a", ["edit"]), subject_type: "group" },
    ];
    const before = structuredClone(grants);
    const result = applyBulkPermissionPatch({
      grants,
      subjectIds: ["a"],
      scope: "self",
      patch: { edit: "allow", export: "keep" },
      grantableByScope: limits,
      isFolder: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);
    expect(result.grants).toContainEqual(grant("a", ["view", "export", "edit"]));
    expect(result.grants).not.toContainEqual(grant("a", ["edit"], "deny"));
    expect(result.grants).toContainEqual(before[2]);
    expect(result.grants).toContainEqual(before[3]);
    expect(result.grants).toContainEqual(before[4]);
    expect(grants).toEqual(before);
  });

  it("removes legacy file self_and_descendants conflicts without changing untouched rights", () => {
    const grants = [grant("a", ["view", "edit"], "deny", "self_and_descendants")];
    const result = applyBulkPermissionPatch({
      grants,
      subjectIds: ["a"],
      scope: "self",
      patch: { view: "allow" },
      grantableByScope: limits,
      isFolder: false,
    });
    expect(result).toEqual({
      ok: true,
      grants: [grant("a", ["edit"], "deny", "self_and_descendants"), grant("a", ["view"])],
    });
  });

  it("fails atomically when changing an old rule containing nondelegable actions", () => {
    const grants = [grant("a", ["view", "manage"]), grant("b", ["view"])];
    expect(
      applyBulkPermissionPatch({
        grants,
        subjectIds: ["a", "b"],
        scope: "self",
        patch: { view: "deny" },
        grantableByScope: { ...limits, self: ["view"] },
        isFolder: true,
      }),
    ).toEqual({ ok: false, reason: "protected_rules", subjectIds: ["a"] });
    expect(grants[1]).toEqual(grant("b", ["view"]));
  });

  it("does not fall back from explicit empty delegation limits", () => {
    expect(
      applyBulkPermissionPatch({
        grants: [],
        subjectIds: ["a"],
        scope: "self",
        patch: { export: "allow" },
        grantableByScope: { ...limits, self: [] },
        isFolder: false,
      }),
    ).toEqual({ ok: false, reason: "unsupported_actions", subjectIds: ["a"] });
  });

  it("keeps folder scope boundaries and never adds export to a view patch", () => {
    const result = applyBulkPermissionPatch({
      grants: [grant("a", ["view"], "deny", "descendants")],
      subjectIds: ["a"],
      scope: "self_and_descendants",
      patch: { view: "allow" },
      grantableByScope: limits,
      isFolder: true,
    });
    expect(result).toEqual({
      ok: true,
      grants: [
        grant("a", ["view"], "deny", "descendants"),
        grant("a", ["view"], "allow", "self_and_descendants"),
      ],
    });
  });

  it("removes both effects for chosen action while preserving other rights", () => {
    expect(
      applyBulkPermissionPatch({
        grants: [grant("a", ["view", "edit"]), grant("a", ["view", "export"], "deny")],
        subjectIds: ["a"],
        scope: "self",
        patch: { view: "remove" },
        grantableByScope: limits,
        isFolder: true,
      }),
    ).toEqual({ ok: true, grants: [grant("a", ["edit"]), grant("a", ["export"], "deny")] });
  });

  it("revokes only direct user rules, preserves groups, and refuses protected multi-scope revocation", () => {
    const group = { ...grant("a", ["view"]), subject_type: "group" as const };
    const grants = [
      grant("a", ["view"]),
      grant("a", ["manage"], "deny", "descendants"),
      group,
      grant("b", ["edit"]),
    ];
    expect(
      revokePeopleDirectGrants({ grants, subjectIds: ["a"], grantableByScope: limits }),
    ).toEqual({ ok: true, grants: [group, grants[3]] });
    expect(
      revokePeopleDirectGrants({
        grants,
        subjectIds: ["a"],
        grantableByScope: { ...limits, descendants: [] },
      }),
    ).toEqual({ ok: false, reason: "protected_rules", subjectIds: ["a"] });
  });

  it("checks the API 500-rule bound before changing draft", () => {
    expect(
      applyBulkPermissionPatch({
        grants: [grant("b", ["view"])],
        subjectIds: ["a"],
        scope: "self",
        patch: { view: "allow" },
        grantableByScope: limits,
        isFolder: false,
        maxGrants: 1,
      }),
    ).toEqual({ ok: false, reason: "limit", subjectIds: ["a"] });
  });
});

describe("personnel permission CSV", () => {
  const columns = {
    spaceName: "Space",
    spaceId: "Space ID",
    resourceName: "Resource",
    resourceId: "Resource ID",
    kind: "Kind",
    userName: "Person",
    userId: "Person ID",
    owner: "Owner",
    view: "View",
    edit: "Edit",
    delete: "Delete",
    export: "Export",
    manage: "Manage",
    actions: "Actions",
    sources: "Sources",
    readAt: "Read at",
    revision: "Direct ACL revision",
  };
  const labels = {
    columns,
    yes: "Yes",
    no: "No",
    notSupported: "N/A",
    action: (a: string) => a,
    source: (s: { name: string }) => s.name,
  };
  it("uses saved effective actions and escapes formulas, commas, quotes and line breaks", () => {
    const csv = peoplePermissionsCsv({
      access: {
        kind: "report",
        resource_id: "r",
        space_id: "s",
        revision: 3,
        total: 1,
        items: [
          {
            user_id: "u",
            display_name: ' \t=cmd,"hi"\nnext',
            is_owner: false,
            allowed_actions: ["view"],
            explanation: [
              {
                action: "view",
                allowed: true,
                sources: [{ kind: "direct", id: "g", name: "+Source", actions: ["view"] }],
              },
            ],
          },
        ],
      },
      spaceName: "@space",
      resourceName: "-report",
      exportedAt: "2026-10-05T12:00:00Z",
      labels,
    });
    expect(csv.startsWith("\ufeffSpace,")).toBe(true);
    expect(csv).toContain("'@space");
    expect(csv).toContain("'-report");
    expect(csv).toContain('"\' \t=cmd,""hi""\nnext"');
    expect(csv).toContain(",No,Yes,No,No,No,No,view,'+Source,");
    expect(csv).toContain("2026-10-05T12:00:00Z,3");
  });
  it("marks folder export unsupported even if child grant sources mention export", () => {
    const csv = peoplePermissionsCsv({
      access: {
        kind: "folder",
        resource_id: "f",
        space_id: "s",
        revision: 0,
        total: 1,
        items: [
          {
            user_id: "u",
            display_name: "Person",
            is_owner: false,
            allowed_actions: ["view"],
            explanation: [
              {
                action: "view",
                allowed: true,
                sources: [
                  { kind: "inherited", id: "f", name: "Parent", actions: ["view", "export"] },
                ],
              },
            ],
          },
        ],
      },
      spaceName: "Space",
      resourceName: "Folder",
      exportedAt: "now",
      labels,
    });
    expect(csv).toContain(",No,Yes,No,No,N/A,No,view,Parent,");
  });
});
