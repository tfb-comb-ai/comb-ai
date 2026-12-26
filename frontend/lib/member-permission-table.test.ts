import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocaleProvider } from "@/i18n/provider";
import { MemberPermissionTable } from "@/components/spaces/member-permission-dialog";
import {
  buildMemberPermissionTree,
  flattenMemberPermissionTree,
  type MemberPermissionResource,
} from "./member-permission-tree";

const resource: MemberPermissionResource = {
  kind: "report",
  id: "report",
  name: "Report",
  space_id: "team",
  permissions: ["view", "manage"],
  platform_required_actions: [],
  can_manage: false,
  explanation: [
    {
      action: "view",
      allowed: true,
      operation_allowed: true,
      resource_allowed: true,
      platform_allowed: true,
      sources: [],
    },
    {
      action: "export",
      allowed: false,
      operation_allowed: false,
      resource_allowed: true,
      platform_allowed: true,
      sources: [],
      reason_key: "operation_missing",
    },
  ],
};
const render = (value = resource, owner = false) =>
  renderToStaticMarkup(
    createElement(
      LocaleProvider,
      null,
      createElement(MemberPermissionTable, {
        rows: flattenMemberPermissionTree(
          buildMemberPermissionTree([value]).local,
          new Set<string>(),
        ),
        selected: new Set<string>(),
        expanded: new Set<string>(),
        search: "",
        blocked: false,
        owner,
        onSelect: () => {},
        onToggle: () => {},
        onDetails: () => {},
      }),
    ),
  );

describe("member permission tree table", () => {
  it("shows server-effective view and export independently, marking unsupported actions", () => {
    const html = render();
    expect(html).toContain('role="treegrid"');
    expect(html).toContain('data-member-action="view" data-allowed="true"');
    expect(html).toContain('data-member-action="export" data-allowed="false"');
    expect(html).toContain('data-member-action="delete" data-allowed="unsupported"');
  });
  it("does not let the target's manage permission replace caller management authority", () => {
    expect(render()).toContain('disabled=""');
    expect(render({ ...resource, can_manage: true })).not.toContain('disabled=""');
    expect(render({ ...resource, can_manage: true }, true)).toContain('disabled=""');
  });
});
