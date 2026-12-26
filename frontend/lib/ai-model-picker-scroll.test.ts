// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { ModelPicker } from "@/components/assistant-settings/model-picker";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

let root: Root | undefined;
const previousScrollIntoView = HTMLElement.prototype.scrollIntoView;
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  HTMLElement.prototype.scrollIntoView = previousScrollIntoView;
  vi.unstubAllGlobals();
});

it("allows wheel scrolling the portaled model list while retaining the dialog's background scroll lock", async () => {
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
  await act(async () =>
    root!.render(
      createElement(
        Dialog,
        { open: true },
        createElement(
          DialogContent,
          null,
          createElement(DialogTitle, null, "Models"),
          createElement(DialogDescription, null, "Choose a model"),
          createElement(ModelPicker, {
            models: Array.from({ length: 100 }, (_, i) => ({ model: `model-${i}` })),
            value: "",
            loading: false,
            onSelect() {},
          }),
        ),
      ),
    ),
  );
  await act(async () => document.querySelector<HTMLButtonElement>("#model-name")!.click());
  const list = document.querySelector<HTMLElement>('[data-slot="command-list"]')!;
  expect(list).not.toBeNull();

  list.style.overflowY = "auto";
  Object.defineProperties(list, { clientHeight: { value: 288 }, scrollHeight: { value: 4000 } });
  const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
  await act(async () => list.dispatchEvent(wheel));
  expect(wheel.defaultPrevented).toBe(false);
  const backgroundWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
  document.body.dispatchEvent(backgroundWheel);
  expect(backgroundWheel.defaultPrevented).toBe(true);

  await act(async () =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="popover-content"]')).toBeNull(),
  );
  const dialog = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
  dialog.style.overflowY = "auto";
  Object.defineProperties(dialog, { clientHeight: { value: 300 }, scrollHeight: { value: 1000 } });
  const dialogWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
  await act(async () => dialog.dispatchEvent(dialogWheel));
  expect(dialogWheel.defaultPrevented).toBe(false);
});
