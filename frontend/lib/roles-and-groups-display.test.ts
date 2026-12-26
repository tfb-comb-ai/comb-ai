import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocaleProvider } from "@/i18n/provider";
import { AssignedRoleMembers, GroupMemberNames } from "@/components/spaces/roles-and-groups";
import type { SpaceGroup, SpaceMemberOut } from "./contracts.gen";


const withClient = (child: ReactElement) =>
  createElement(
    LocaleProvider,
    null,
    createElement(QueryClientProvider, { client: new QueryClient() }, child),
  );

describe("role and group personnel display", () => {
  it("shows a person's direct and group role sources without duplicating the person", () => {
    const html = renderToStaticMarkup(
      withClient(
        createElement(AssignedRoleMembers, {
          assignments: [
            {
              user_id: "alice",
              display_name: "Alice Analyst",
              direct: true,
              groups: [{ id: "analysts", name: "Finance analysts" }],
            },
          ],
        }),
      ),
    );
    expect(html.match(/data-role-person="alice"/g)).toHaveLength(1);
    expect(html).toContain("Alice Analyst");
    expect(html).toContain('data-role-assignment="direct"');
    expect(html).toContain('data-role-assignment="group" data-group-id="analysts"');
  });

  it("shows roster display names for group members and retains identifiers for an unmatched member", () => {
    const group: SpaceGroup = {
      id: "group",
      name: "Group",
      description: "",
      revision: 1,
      role_ids: [],
      member_ids: ["alice", "former-member"],
    };
    const members: SpaceMemberOut[] = [
      { user_id: "alice", display_name: "Alice Analyst", actions: [] },
    ];
    const html = renderToStaticMarkup(
      withClient(createElement(GroupMemberNames, { group, members })),
    );
    expect(html).toContain('data-group-person="alice"');
    expect(html).toContain("Alice Analyst");
    expect(html).toContain('data-group-person="former-member"');
    expect(html).toContain("former-member");
  });
});
