// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import EmbedPage from "@/app/embed/page";
import { DataAppEditor } from "@/components/explorers/data-app-editor";
import { LocaleProvider } from "@/i18n/provider";
import { api } from "./api";
import type { ReportFile, SpaceSummary } from "./contracts.gen";
import { viewerEmbed } from "./report-access";

const HTML = '<html data-style="gone-blue"><body>页面</body></html>';

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("s=share-1") }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

vi.mock("./data-app", async (actual) => ({
  ...(await actual<typeof import("./data-app")>()),
  buildSrcdoc: () => "<p></p>",
}));

vi.mock("@/components/explorers/report-file-bar", () => ({ ReportFileBar: () => null }));
vi.mock("@/components/explorers/report-access-dialogs", () => ({
  AccessLogButton: () => null,
  ShareButton: () => null,
}));
vi.mock("@/components/code/history-dialog", () => ({ HistoryDialog: () => null }));
vi.mock("@/components/code/request-notice", () => ({
  useRequestedDocument: () => ({ files: { "index.html": "" }, issues: [] }),
}));
vi.mock("./code-change", async (actual) => ({
  ...(await actual<typeof import("./code-change")>()),
  errorsOf: () => [],
  useCodeRepo: () => ({ canEdit: true }),
  useCodeResource: () => ({
    data: undefined,
    error: null,
    isPending: false,
    change: { spaceId: "s1", apply: { review: false } },
  }),
  useLiveResource: () => undefined,
}));
vi.mock("./report-access", async (actual) => ({
  ...(await actual<typeof import("./report-access")>()),
  recordView: async () => undefined,
}));

let client: QueryClient;
let container: HTMLDivElement;
let root: Root;

async function render(node: ReactNode) {
  await act(async () =>
    root.render(
      createElement(QueryClientProvider, { client }, createElement(LocaleProvider, null, node)),
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(container.querySelector("iframe")).not.toBeNull();
  return container.querySelector('[data-slot="page-style-missing"]');
}


function report(actions: string[], readOnly = false) {
  vi.spyOn(api, "get").mockImplementation(async (path: string) =>
    path.includes("/access") ? { allowed_actions: actions, disabled_actions: [] } : { models: [] },
  );
  return createElement(DataAppEditor, {
    space: { id: "s1", archived: false } as SpaceSummary,
    resource: undefined,
    projection: {
      id: "r1",
      name: "报表",
      revision: 1,
      document: { config: { html: HTML } },
    } as unknown as ReportFile,
    onBack: () => undefined,
    readOnly,
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["whoami"], { actor_id: "u1", actor_type: "user", tenant_id: "default" });
  client.setQueryData(["page-statics"], {
    styles: [{ id: "light" }],
    libs: [],
    components: [],
    analyses: [],
    card: [],
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("页面用了这一版没有的主题：只对能改的人说一声", () => {
  it("能改这份报表的人看得到，写明是哪一套", async () => {
    expect((await render(report(["view", "edit"])))?.textContent).toContain("gone-blue");
  });

  it("只能看的人看不到", async () => {
    expect(await render(report(["view"]))).toBeNull();
  });

  it("报表中心的只读页看不到，能改的人打开也一样", async () => {
    expect(await render(report(["view", "edit"], true))).toBeNull();
  });

  it("嵌入页看不到", async () => {
    vi.spyOn(viewerEmbed, "report").mockResolvedValue({
      html: HTML,
      file_id: "r1",
      name: "报表",
      can_export: false,
    } as Awaited<ReturnType<typeof viewerEmbed.report>>);
    expect(await render(createElement(EmbedPage))).toBeNull();
  });
});
