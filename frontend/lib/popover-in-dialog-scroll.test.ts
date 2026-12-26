// @vitest-environment jsdom



import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UserPicker } from "@/components/user-picker";
import { LocaleProvider } from "@/i18n/provider";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

let root: Root | undefined;
const previousScrollIntoView = HTMLElement.prototype.scrollIntoView;
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  HTMLElement.prototype.scrollIntoView = previousScrollIntoView;
  vi.unstubAllGlobals();
});

const people = Array.from({ length: 100 }, (_, i) => ({
  user_id: `u${i}`,
  display_name: `用户${i}`,
}));

async function render(inDialog: boolean) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView = () => {};
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const picker = createElement(UserPicker, {
    multiple: true,
    people,
    value: [],
    onChange() {},
  });
  const tree = inDialog
    ? createElement(
        Dialog,
        { open: true },
        createElement(
          DialogContent,
          null,
          createElement(DialogTitle, null, "加成员"),
          createElement(DialogDescription, null, "选人"),
          picker,
        ),
      )
    : picker;
  await act(async () =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(LocaleProvider, null, tree),
      ),
    ),
  );
  await act(async () =>
    document.querySelector<HTMLButtonElement>("[data-user-picker] button")!.click(),
  );
  const list = document.querySelector<HTMLElement>('[data-slot="command-list"]')!;
  expect(list).not.toBeNull();

  list.style.overflowY = "auto";
  Object.defineProperties(list, { clientHeight: { value: 288 }, scrollHeight: { value: 4000 } });
  return list;
}

it("对话框里的选人下拉能用滚轮滚，背景照旧锁着", async () => {
  const list = await render(true);
  const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
  await act(async () => list.dispatchEvent(wheel));
  expect(wheel.defaultPrevented).toBe(false);
  const background = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
  document.body.dispatchEvent(background);
  expect(background.defaultPrevented).toBe(true);
});

it("页面上的下拉不变成 modal：不锁页面滚动", async () => {
  await render(false);
  const background = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
  document.body.dispatchEvent(background);
  expect(background.defaultPrevented).toBe(false);
});
