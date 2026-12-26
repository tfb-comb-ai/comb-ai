import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";

import { useSaveAiProvider } from "./ai-hooks";

const { put } = vi.hoisted(() => ({ put: vi.fn() }));
vi.mock("./api", () => ({ api: { put } }));

it("discards previous models and usage after changing a provider, preserving other providers", async () => {
  const client = new QueryClient();
  const previous = { models: [{ model: "old" }], usage: { total_available: "5" } };
  client.setQueryData(["ai-discovery", 1], previous);
  client.setQueryData(["ai-discovery", 2], previous);
  let save!: ReturnType<typeof useSaveAiProvider>;
  function Probe() {
    save = useSaveAiProvider();
    return null;
  }
  put.mockResolvedValue({
    id: 1,
    name: "New",
    base_url: "https://new.example/v1",
    enabled: true,
    has_key: true,
    sort_order: 0,
    models: [],
    kind: "newapi",
  });
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)));
  try {
    await save.mutateAsync({
      id: 1,
      payload: { name: "New", base_url: "https://new.example/v1", kind: "newapi" },
    });
    expect(client.getQueryData(["ai-discovery", 1])).toBeUndefined();
    expect(client.getQueryData(["ai-discovery", 2])).toEqual(previous);
  } finally {
    client.clear();
    vi.clearAllMocks();
  }
});
