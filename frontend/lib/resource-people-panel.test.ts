import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocaleProvider } from "@/i18n/provider";
import {
  ResourcePeopleDraftSummary,
  ResourcePeopleMatrix,
} from "@/components/spaces/resource-people-panel";
import type { ResourceGrant, ResourcePersonAccess } from "./contracts.gen";
import { normalizeGrant } from "./folder-access";

const person: ResourcePersonAccess = {
  user_id: "reader",
  display_name: "Reader",
  is_owner: false,
  allowed_actions: ["view"],
  explanation: [
    {
      action: "export",
      allowed: false,
      operation_allowed: true,
      resource_allowed: false,
      platform_allowed: true,
      sources: [],
      reason_key: "resource_missing",
    },
  ],
};


const client = new QueryClient();

function render(overrides: Record<string, unknown> = {}) {
  return renderToStaticMarkup(
    createElement(
      LocaleProvider,
      null,
      createElement(
        QueryClientProvider,
        { client },
        createElement(ResourcePeopleMatrix, {
          items: [person],
          resourceActions: ["view", "edit", "delete", "export", "manage"],
          selected: new Set<string>(),
          blocked: false,
          onSelect: () => {},
          onAdjust: () => {},
          ...overrides,
        }),
      ),
    ),
  );
}

describe("resource people effective matrix", () => {
  it("renders saved view and export independently, without inferring export from view", () => {
    const html = render();
    expect(html).toContain('data-person-action="view" data-allowed="true"');
    expect(html).toContain('data-person-action="export" data-allowed="false"');
    expect(html).toContain('data-person-id="reader"');
  });

  it("marks unsupported folder export as not applicable, even if a fixture lists it as allowed", () => {
    const html = render({
      items: [{ ...person, allowed_actions: ["view", "export"] }],
      resourceActions: ["view", "edit", "delete", "manage"],
    });
    expect(html).toContain('data-person-action="export" data-allowed="unsupported"');
    expect(html).not.toContain('data-person-action="export" data-allowed="true"');
  });

  it("keeps the owner visible with explanations and prevents owner batch selection", () => {
    const html = render({ items: [{ ...person, is_owner: true }] });
    expect(html).toContain('data-person-id="reader"');
    expect(html).toContain('data-person-owner="true"');
    expect(html).toContain('disabled=""');
    expect(html).toContain("data-permission-reasons");
  });
});

describe("resource people draft summary", () => {
  const allow: ResourceGrant = {
    subject_type: "user",
    subject_id: "reader",
    effect: "allow",
    apply_to: "self",
    actions: ["view"],
  };
  const renderDraft = (savedGrants: ResourceGrant[], draftGrants: ResourceGrant[]) =>
    renderToStaticMarkup(
      createElement(
        LocaleProvider,
        null,
        createElement(
          QueryClientProvider,
          { client },
          createElement(ResourcePeopleDraftSummary, {
            savedGrants,
            draftGrants: draftGrants.map(normalizeGrant),
            people: [person],
          }),
        ),
      ),
    );
  it("identifies changed people independently of effect and scope without changing effective cells", () => {
    const html = renderDraft([allow], [allow, { ...allow, effect: "deny", actions: ["export"] }]);
    expect(html).toContain('data-draft-person-id="reader"');
    expect(html).not.toContain('data-person-action="export"');
  });
  it("does not mark reordered equivalent grants as unsaved changes", () => {
    const html = renderDraft(
      [{ ...allow, actions: ["view", "export"] }],
      [{ ...allow, actions: ["export", "view"] }],
    );
    expect(html).not.toContain('data-draft-person-id="reader"');
  });
});
