// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { disposeOutsideReact } from "./dispose-later";






function Host({ dispose }: { dispose: (unmountInner: () => void) => void }) {
  useEffect(() => {
    const box = document.createElement("div");
    document.body.appendChild(box);
    const inner = createRoot(box);
    inner.render(createElement("span", null, "univer"));
    return () => dispose(() => inner.unmount());
  }, [dispose]);
  return null;
}

const SYNC_UNMOUNT = /synchronously unmount a root while React was already rendering/;
let outer: Root | null = null;

afterEach(() => {
  vi.restoreAllMocks();
  outer = null;
  document.body.innerHTML = "";
});

async function mountAndUnmount(dispose: (unmountInner: () => void) => void) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const container = document.createElement("div");
  document.body.appendChild(container);
  outer = createRoot(container);
  await act(async () => outer!.render(createElement(Host, { dispose })));
  await act(async () => outer!.unmount());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return errors.mock.calls.map((args) => args.map(String).join(" "));
}

it("对照：在 effect 清理里同步卸内层的根，React 报错（就是用户看到的那条）", async () => {
  const messages = await mountAndUnmount((unmountInner) => unmountInner());
  expect(messages.some((m) => SYNC_UNMOUNT.test(m))).toBe(true);
});

it("disposeOutsideReact 挪到 React 这一轮之外再卸，不报错，内层的根照样卸掉", async () => {
  const messages = await mountAndUnmount((unmountInner) => disposeOutsideReact(unmountInner));
  expect(messages.filter((m) => SYNC_UNMOUNT.test(m))).toEqual([]);
  expect(document.body.textContent).not.toContain("univer");
});

it("dispose 抛错不冒到全局（编辑器已经不在页面上了）", async () => {
  vi.useFakeTimers();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  disposeOutsideReact(() => {
    throw new Error("boom");
  });
  expect(() => vi.runAllTimers()).not.toThrow();
  expect(warn).toHaveBeenCalled();
  vi.useRealTimers();
});
