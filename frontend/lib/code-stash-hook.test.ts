// @vitest-environment jsdom
import { Activity, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useStash } from "./code-stash";
import type { CodeStash } from "./contracts.gen";

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  api: { get, put, delete: vi.fn() },
}));

const stash = (revision: number, definition: unknown = { v: 0 }): CodeStash => ({
  kind: "model",
  code: "m",
  definition: definition as CodeStash["definition"],
  base: {},
  revision,
  updated_at: `2026-12-23T10:0${revision}:00Z`,
});

let root: Root;
let hook: ReturnType<typeof useStash>;
function Probe({ live }: { live: unknown }) {
  hook = useStash("s", "m", true, "model", (d) => JSON.stringify(d) !== JSON.stringify(live));
  return null;
}
const render = (mode: "visible" | "hidden", live: unknown) =>
  act(async () =>
    root.render(createElement(Activity, { mode, children: createElement(Probe, { live }) })),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("useStash：页签切走再切回、判断要不要问", () => {
  it("切走时写掉没写的改动；切回不再读，writer 和版本号不变", async () => {
    get.mockResolvedValue(stash(1));
    put.mockResolvedValue(stash(2));
    await render("visible", { v: 0 });
    const writer = hook.writer;
    act(() => writer!.schedule({ v: 9 }, {}));
    await render("hidden", { v: 0 });
    expect(put).toHaveBeenCalledWith(
      expect.stringContaining("/stash/model/m"),
      expect.objectContaining({ definition: { v: 9 }, expected_revision: 1 }),
    );
    await render("visible", { v: 0 });
    expect(get).toHaveBeenCalledTimes(1);
    expect(hook.writer).toBe(writer);
  });

  it("enabled 关一下再开（应用前后空间状态刷新）：不再读，writer 不换", async () => {
    get.mockResolvedValue(stash(1));
    function Toggle({ on }: { on: boolean }) {
      hook = useStash("s", "m", on, "model", () => false);
      return null;
    }
    await act(async () => root.render(createElement(Toggle, { on: true })));
    const writer = hook.writer;
    await act(async () => root.render(createElement(Toggle, { on: false })));
    await act(async () => root.render(createElement(Toggle, { on: true })));
    expect(get).toHaveBeenCalledTimes(1);
    expect(hook.writer).toBe(writer);
  });

  it("第一次比出来一样就定下：之后线上变了（应用上线）也不问", async () => {
    get.mockResolvedValue(stash(1, { v: 0 }));
    await render("visible", { v: 0 });
    expect(hook.ask).toBe(false);
    await render("visible", { v: 5 });
    expect(hook.ask).toBe(false);
  });

  it("不一样就问，settle 之后不再问", async () => {
    get.mockResolvedValue(stash(1, { v: 3 }));
    await render("visible", { v: 0 });
    expect(hook.ask).toBe(true);
    act(() => hook.settle());
    expect(hook.ask).toBe(false);
  });

  it("线上还没读到（differs 为 null）不问也不定下", async () => {
    get.mockResolvedValue(stash(1, { v: 3 }));
    function Pending({ ready }: { ready: boolean }) {
      hook = useStash("s", "m", true, "model", ready ? () => true : null);
      return null;
    }
    await act(async () => root.render(createElement(Pending, { ready: false })));
    expect(hook.ask).toBe(false);
    await act(async () => root.render(createElement(Pending, { ready: true })));
    expect(hook.ask).toBe(true);
  });
});
