import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocaleProvider } from "@/i18n/provider";
import { LibraryFolderTree } from "@/components/explorers/library-folder-tree";
import type { LibraryItem, ResourceSummary } from "./contracts.gen";

const folder = (id: string, name: string, parent_id: string | null, space_id = "space") =>
  ({ id, name, parent_id, space_id, kind: "folder", path: `/${name}` }) as LibraryItem;

function render(items: LibraryItem[]) {
  return renderToStaticMarkup(
    createElement(
      LocaleProvider,
      null,
      createElement(LibraryFolderTree, {
        items,
        spaceId: "space",
        selected: null,
        onSelect: () => {},
        onOpen: () => {},
        renderFiles: () => null,
      }),
    ),
  );
}

describe("shared module folder tree", () => {
  it("keeps a manage-only directory menu without opening content or inventing file metadata", () => {
    const resource: ResourceSummary = {
      id: "manage",
      kind: "folder",
      name: "Manage only",
      space_id: "space",
      parent_id: "hidden",
      parent_kind: "folder",
      inherit: true,
      permissions: ["manage"],
      platform_required_actions: [],
      shared: false,
    };
    const html = renderToStaticMarkup(
      createElement(
        LocaleProvider,
        null,
        createElement(LibraryFolderTree, {
          items: [],
          managedFolders: [resource],
          spaceId: "space",
          selected: null,
          onSelect: () => {
            throw new Error("Manage cannot open");
          },
          onOpen: () => {},
          canOpen: () => false,
          renderFiles: () => null,
          renderActions: (item) => createElement("button", { "data-menu-id": item.id }, "Manage"),
        }),
      ),
    );
    expect(html).toContain('data-menu-id="manage"');
    expect(html).toMatch(
      /disabled=""[^>]*data-folder-id="manage"|data-folder-id="manage"[^>]*disabled=""/,
    );
    expect(html).not.toContain('title="/Manage only"');
    expect(html).not.toContain("hidden");
  });
  it("keeps independently visible folders when their parent is hidden", () => {
    const html = render([folder("visible", "Independently visible", "hidden")]);
    expect(html).toContain("Independently visible");
    expect(html).not.toContain("Secret parent name");
  });

  it("renders a cyclic tree safely without dropping every folder", () => {
    const html = render([folder("a", "Cycle A", "b"), folder("b", "Cycle B", "a")]);
    expect(html).toContain("Cycle A");
    expect(html.match(/title="\/Cycle A"/g)).toHaveLength(1);
  });

  it("does not display folders belonging to another space", () => {
    const html = render([
      folder("local", "Current space folder", null),
      folder("foreign", "Other space private folder", null, "other-space"),
    ]);
    expect(html).toContain("Current space folder");
    expect(html).not.toContain("Other space private folder");
  });
});
