// @vitest-environment jsdom
import { Activity, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const dropped: Array<() => void> = [];
vi.mock("@/components/keep-alive", () => ({
  useKeptTabKey: () => "/reports/edit?id=1",
  onKeptDropped: (_id: string, callback: () => void) => {
    dropped.push(callback);
    return () => {};
  },
}));
const { useDirtyWatch } = await import("@/components/explorers/dirty-watch");

function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let changed = false;
  const marks: boolean[] = [];
  const check = async () => changed;
  const onDirtyChange = (dirty: boolean) => void marks.push(dirty);
  function Page() {
    useDirtyWatch(true, check, onDirtyChange);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const show = (visible: boolean) =>
    act(() =>
      root.render(
        createElement(Activity, {
          mode: visible ? "visible" : "hidden",
          children: createElement(Page),
        }),
      ),
    );
  return { show, marks, edit: () => void (changed = true) };
}

it("改完不到一次比较的间隔就切走：隐藏时补判，页签记成有草稿", async () => {
  const { show, marks, edit } = setup();
  await show(true);
  edit();
  await show(false);
  await act(async () => {});
  expect(marks.at(-1)).toBe(true);
});

it("隐藏着被关掉：补判的结果不再写", async () => {
  const { show, marks, edit } = setup();
  await show(true);
  edit();
  dropped.forEach((callback) => callback());
  await show(false);
  await act(async () => {});
  expect(marks.at(-1)).toBe(false);
});
