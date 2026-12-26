import { describe, expect, it } from "vitest";
import type { ResourceSummary } from "./contracts.gen";
import {
  managedResourceMetadata,
  resourceIdentity,
  resourcePlacement,
} from "./library-resource-permissions";

const item = (
  kind: ResourceSummary["kind"],
  id: string,
  permissions: ResourceSummary["permissions"],
  extra: Partial<ResourceSummary> = {},
): ResourceSummary => ({
  kind,
  id,
  name: id,
  space_id: "mine",
  parent_id: null,
  parent_kind: null,
  inherit: true,
  shared: false,
  platform_required_actions: [],
  permissions,
  ...extra,
});

describe("module permission metadata", () => {
  it("exposes only local manageable metadata that cannot be read, without importing foreign/shared/platform scopes", () => {
    const own = item("report", "own", ["manage"]);
    expect(
      managedResourceMetadata(
        [
          own,
          item("report", "readable", ["view", "manage"]),
          item("report", "reader", ["view"]),
          item("report", "foreign", ["manage"], { space_id: "other" }),
          item("report", "shared", ["manage"], { shared: true }),
          item("workflow", "wrong-kind", ["manage"]),
        ],
        "mine",
        ["report"],
      ),
    ).toEqual([own]);
  });
  it("uses typed public parent relations and shows a child with an unavailable parent at root", () => {
    const hidden = item("table", "table", ["manage"], {
      parent_id: "private",
      parent_kind: "folder",
    });
    expect(resourcePlacement(hidden, new Set())).toBeNull();
    expect(resourcePlacement(hidden, new Set(["private"]))).toBe("private");
    expect(resourcePlacement({ ...hidden, parent_kind: null }, new Set(["private"]))).toBeNull();
  });
  it("keeps kind and space in menu identity even when ids collide", () => {
    expect(resourceIdentity(item("table", "same", ["manage"]))).not.toEqual(
      resourceIdentity(item("workflow", "same", ["manage"])),
    );
    expect(resourceIdentity(item("table", "same", ["manage"]))).not.toEqual(
      resourceIdentity(item("table", "same", ["manage"], { space_id: "other" })),
    );
  });
});
