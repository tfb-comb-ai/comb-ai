// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpaceDeleteDialog } from "@/components/spaces/space-delete-dialog";
import { LocaleProvider } from "@/i18n/provider";
import type { SpaceSummary, WhoAmI } from "./contracts.gen";
import { spaceListKey, useSpaces } from "./space-hooks";

vi.mock("@/components/space-provider", () => ({
  useSpace: () => ({ current: { id: "personal" } }),
}));
vi.mock("@/components/page-tabs-provider", () => ({
  usePageTabs: () => ({
    deleteSpace: async (_id: string, remove: () => Promise<void>) => {
      await remove();
      return true;
    },
  }),
}));

const who: WhoAmI = {
  actor_id: "owner",
  actor_type: "user",
  display_name: "Owner",
  role: "admin",
  tenant_id: "tenant",
};
const initial: SpaceSummary = {
  id: "team",
  tenant_id: "tenant",
  name: "Archived team",
  code: "team",
  kind: "team",
  owner_id: "owner",
  owner_name: "Owner",
  archived: true,
  revision: 1,
  permissions: ["space.manage"],
  member_count: 1,
  resource_count: 0,
};

let root: Root | undefined;
let client: QueryClient | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  client?.clear();
  client = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function Directory() {
  useSpaces();
  const { data } = useSpaces({ counts: true });
  const space = data?.find((item) => item.id === "team");
  return space ? createElement(SpaceDeleteDialog, { space, onClose: () => {} }) : null;
}

async function settle(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    check();
  });
}

async function confirmName(value: string) {
  const input = document.querySelector<HTMLInputElement>("#delete-space-name")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("空间删除重新检查", () => {
  it("版本冲突后刷新目录的计数缓存，允许使用新版本重新确认", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }));
    let revision = 1;
    vi.stubGlobal("fetch", async (url: string, options?: RequestInit) => {
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === "/api/v1/spaces/team" && options?.method === "DELETE") {
        revision = 2;
        return json({ error: { code: "CONFLICT", message: "Revision conflict" } }, 409);
      }
      if (url === "/api/v1/spaces/team/deletion-preview")
        return json({
          space_id: "team",
          name: "Archived team",
          revision,
          archived: true,
          can_delete: true,
          blockers: [],
        });
      if (url === "/api/v1/spaces" || url === "/api/v1/spaces?counts=true")
        return json([
          {
            ...initial,
            revision,
            member_count: url.includes("counts=true") ? 1 : null,
            resource_count: url.includes("counts=true") ? 0 : null,
          },
        ]);
      throw new Error(`Unexpected request: ${url}`);
    });

    client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(["whoami"], who);
    client.setQueryData(spaceListKey("tenant", "user:owner"), [
      { ...initial, member_count: null, resource_count: null },
    ]);
    client.setQueryData(spaceListKey("tenant", "user:owner", true), [initial]);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        createElement(
          QueryClientProvider,
          { client: client! },
          createElement(LocaleProvider, null, createElement(Directory)),
        ),
      );
    });
    const submit = () => document.querySelector<HTMLButtonElement>("[data-space-delete-submit]")!;
    await settle(() => expect(document.querySelector("#delete-space-name")).not.toBeNull());
    await confirmName("Archived team");
    expect(submit().disabled).toBe(false);
    await act(async () => submit().click());
    await settle(() => {
      expect(document.body.textContent).toContain("Revision conflict");
      expect(submit().disabled).toBe(true);
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>("[data-space-delete-reload]")!.click();
    });
    await settle(() => {
      const space = client!.getQueryData<SpaceSummary[]>(
        spaceListKey("tenant", "user:owner", true),
      )![0];
      expect(space).toMatchObject({ revision: 2, member_count: 1, resource_count: 0 });
      expect(document.querySelector<HTMLInputElement>("#delete-space-name")!.disabled).toBe(false);
    });
    await confirmName("Archived team ");
    expect(submit().disabled).toBe(true);
    await confirmName("Archived team");
    expect(submit().disabled).toBe(false);
  });
});
