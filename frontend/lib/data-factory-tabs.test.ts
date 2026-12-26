import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { DataFactory } from "@/components/data-factory/workspace";
import { PageOpeningProvider } from "@/components/page-opening-provider";
import { SpaceProvider } from "@/components/space-provider";
import { SidebarProvider } from "@/components/ui/sidebar";
import { LocaleProvider } from "@/i18n/provider";
import type { SpaceSummary, WhoAmI } from "./contracts.gen";
import { spaceQueryKey } from "./space-selection";

vi.mock("next/navigation", () => ({
  usePathname: () => "/data-factory",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

function renderFactory() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const who: WhoAmI = {
    actor_id: "owner",
    actor_type: "user",
    display_name: "Owner",
    role: "admin",
    tenant_id: "tenant",
  };
  const space: SpaceSummary = {
    id: "space",
    name: "Personal space",
    code: "personal",
    kind: "personal",
    owner_id: who.actor_id,
    permissions: ["folders.manage"],
    revision: 1,
    tenant_id: who.tenant_id,
    archived: false,
  };
  client.setQueryData(["whoami"], who);
  client.setQueryData(spaceQueryKey(who.tenant_id, "user:owner"), [space]);
  client.setQueryData(spaceQueryKey(who.tenant_id, "user:owner", space.id, "resources"), {
    items: [],
  });
  const html = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(
        LocaleProvider,
        null,
        createElement(
          SpaceProvider,
          null,
          createElement(
            PageOpeningProvider,
            null,
            createElement(SidebarProvider, null, createElement(DataFactory)),
          ),
        ),
      ),
    ),
  );
  client.clear();
  return html;
}

describe("data factory category tabs", () => {
  it("shows the colored asset legend while keeping each text label accessible", () => {
    const tabs = renderFactory().match(/<button\b[^>]*role="tab"[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(tabs).toHaveLength(4);
    for (const { label, icon, tone } of [
      { label: "全部", icon: "layout-grid", tone: "text-muted-foreground" },
      { label: "数据集", icon: "layers", tone: "text-violet-600 dark:text-violet-400" },
      { label: "语义模型", icon: "network", tone: "text-orange-600 dark:text-orange-400" },
      { label: "数据资源", icon: "database", tone: "text-sky-600 dark:text-sky-400" },
    ]) {
      const tab = tabs.find((html) => html.endsWith(`${label}</button>`));
      expect(tab, label).toBeDefined();
      const svg = tab?.match(/<svg\b[^>]*>/)?.[0];
      expect(svg, `${label} icon`).toBeDefined();
      expect(svg, label).toContain(`lucide-${icon}`);
      expect(svg, label).toContain(tone);
      expect(svg, label).toContain('aria-hidden="true"');
    }
  });
});
