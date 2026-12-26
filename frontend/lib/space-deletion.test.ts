import { describe, expect, it } from "vitest";
import type { SpaceDeletionPreview, SpaceSummary } from "./contracts.gen";
import {
  canDeleteTeamSpace,
  canSubmitSpaceDeletion,
  isSpaceDeletionPreview,
} from "./space-deletion";

const space: SpaceSummary = {
  id: "archived-team",
  tenant_id: "tenant-a",
  name: "Research space",
  code: "research",
  kind: "team",
  owner_id: "alice",
  archived: true,
  revision: 3,
  permissions: ["space.manage"],
};
const preview: SpaceDeletionPreview = {
  space_id: space.id,
  name: space.name,
  revision: space.revision,
  archived: true,
  can_delete: true,
  blockers: [],
};

describe("archived team space deletion", () => {
  it("requires an actual owner, exact management capability, team kind and archived status", () => {
    expect(canDeleteTeamSpace(space, "alice")).toBe(true);
    expect(canDeleteTeamSpace(space, undefined)).toBe(false);
    expect(canDeleteTeamSpace(space, "platform-admin")).toBe(false);
    expect(canDeleteTeamSpace({ ...space, permissions: ["members.manage"] }, "alice")).toBe(false);
    expect(canDeleteTeamSpace({ ...space, kind: "personal" }, "alice")).toBe(false);
    expect(canDeleteTeamSpace({ ...space, archived: false }, "alice")).toBe(false);
  });

  it("does not use resource_count as evidence that the space can be deleted", () => {
    expect(
      canSubmitSpaceDeletion({ ...space, resource_count: 0 }, "alice", undefined, space.name),
    ).toBe(false);
    expect(canSubmitSpaceDeletion(space, "alice", preview, space.name)).toBe(true);
  });

  it("fails closed when the runtime response omits or corrupts its blocker list", () => {
    for (const blockers of [undefined, null, {}, "", [{ kind: "jobs", count: "1" }]]) {
      const malformed = { ...preview, blockers } as unknown as SpaceDeletionPreview;
      expect(canSubmitSpaceDeletion(space, "alice", malformed, space.name)).toBe(false);
    }
  });

  it("validates required preview fields and positive integer blocker counts before rendering", () => {
    expect(isSpaceDeletionPreview(preview)).toBe(true);
    expect(
      isSpaceDeletionPreview({
        ...preview,
        can_delete: false,
        blockers: [{ kind: "future_dependency", count: 2 }],
      }),
    ).toBe(true);
    for (const malformed of [
      null,
      [],
      { ...preview, space_id: undefined },
      { ...preview, name: undefined },
      { ...preview, revision: 0 },
      { ...preview, revision: 1.5 },
      { ...preview, archived: "true" },
      { ...preview, can_delete: "true" },
      ...[
        null,
        { kind: "", count: 1 },
        { kind: "jobs", count: 0 },
        { kind: "jobs", count: 1.5 },
      ].map((blocker) => ({ ...preview, blockers: [blocker] })),
    ])
      expect(isSpaceDeletionPreview(malformed)).toBe(false);
  });

  it("requires the exact persisted name rather than a localized name, trimmed input or substring", () => {
    expect(canSubmitSpaceDeletion(space, "alice", preview, " Research space ")).toBe(false);
    expect(canSubmitSpaceDeletion(space, "alice", preview, "research space")).toBe(false);
    expect(canSubmitSpaceDeletion(space, "alice", preview, "Research")).toBe(false);
    expect(canSubmitSpaceDeletion(space, "alice", preview, "研发空间")).toBe(false);
  });

  it("blocks owned assets, soft-deleted assets and received references even when the summary count is zero", () => {
    for (const kind of ["table", "report", "recycle", "references", "variable_group", "jobs"])
      expect(
        canSubmitSpaceDeletion(
          { ...space, resource_count: 0 },
          "alice",
          { ...preview, blockers: [{ kind, count: 1 }] },
          space.name,
        ),
      ).toBe(false);
    expect(
      canSubmitSpaceDeletion(space, "alice", { ...preview, can_delete: false }, space.name),
    ).toBe(false);
  });

  it("rejects an old preview after rename, restoration, ownership or identity change", () => {
    expect(
      canSubmitSpaceDeletion({ ...space, name: "Renamed" }, "alice", preview, space.name),
    ).toBe(false);
    expect(canSubmitSpaceDeletion({ ...space, revision: 4 }, "alice", preview, space.name)).toBe(
      false,
    );
    expect(
      canSubmitSpaceDeletion({ ...space, archived: false }, "alice", preview, space.name),
    ).toBe(false);
    expect(
      canSubmitSpaceDeletion({ ...space, owner_id: "bob" }, "alice", preview, space.name),
    ).toBe(false);
    expect(canSubmitSpaceDeletion(space, "bob", preview, space.name)).toBe(false);
  });

  it("cannot apply a preview for another space, inactive archive or incompatible snapshot", () => {
    expect(
      canSubmitSpaceDeletion(space, "alice", { ...preview, space_id: "other" }, space.name),
    ).toBe(false);
    expect(
      canSubmitSpaceDeletion(space, "alice", { ...preview, archived: false }, space.name),
    ).toBe(false);
    expect(canSubmitSpaceDeletion(space, "alice", { ...preview, name: "Other" }, space.name)).toBe(
      false,
    );
    expect(canSubmitSpaceDeletion(space, "alice", { ...preview, revision: 4 }, space.name)).toBe(
      false,
    );
  });
});
