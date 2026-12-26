import { describe, expect, it } from "vitest";
import { workflowFolderRows, workflowInScope, workflowLibraryHref } from "./workflow-folders";

const workflows = [
  { id: "personal", name: "Personal", space_id: "personal", folder_id: "shared-id" },
  { id: "team", name: "Team", space_id: "team", folder_id: "shared-id" },
  { id: "root", name: "Root", space_id: "team", folder_id: null },
  { id: "orphan", name: "Independent", space_id: "team", folder_id: "hidden" },
  { id: "platform", name: "Platform", space_id: null, folder_id: null },
];

describe("workflow common-folder context", () => {
  it("keeps personal/team ownership distinct even when folder IDs or names match", () => {
    expect(workflowInScope(workflows, "space", "team").map((row) => row.id)).toEqual([
      "team",
      "root",
      "orphan",
    ]);
    expect(workflowInScope(workflows, "space", "personal").map((row) => row.id)).toEqual([
      "personal",
    ]);
    expect(workflowInScope(workflows, "space", undefined)).toEqual([]);
  });
  it("shows platform workflows only through the platform context", () => {
    expect(workflowInScope(workflows, "platform", "team").map((row) => row.id)).toEqual([
      "platform",
    ]);
  });
  it("filters content without changing the common folder tree", () => {
    const team = workflowInScope(workflows, "space", "team");
    expect(
      workflowFolderRows(team, "shared-id", new Set(["shared-id"]), "").map((row) => row.id),
    ).toEqual(["team"]);
    expect(workflowFolderRows(team, null, new Set(["shared-id"]), "").map((row) => row.id)).toEqual(
      ["root", "orphan"],
    );
  });
  it("searches allowed workflows across folders without adding other spaces", () => {
    expect(
      workflowFolderRows(
        workflowInScope(workflows, "space", "team"),
        null,
        new Set(["shared-id"]),
        "Team",
      ).map((row) => row.id),
    ).toEqual(["team"]);
  });
  it("returns to the owning space and real folder; legacy platform workflows go to the library root", () => {
    const path = workflowLibraryHref({ space_id: "team", folder_id: "folder / 1" });
    const url = new URL(path, "https://local.test");
    expect(url.pathname).toBe("/workflows");
    expect(url.searchParams.get("space")).toBe("team");
    expect(url.searchParams.get("folder")).toBe("folder / 1");
    expect(workflowLibraryHref({ space_id: null, folder_id: null })).toBe("/workflows");
    expect(workflowLibraryHref(undefined)).toBe("/workflows");
  });
});
