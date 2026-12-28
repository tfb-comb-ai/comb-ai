// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { markScroll, resumeScroll } from "./scroll-marks";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const page = (height: number) => {
  const root = document.createElement("div");
  root.innerHTML = "<header></header><main><section></section></main>";
  const box = root.querySelector("section")!;
  Object.defineProperty(box, "scrollHeight", { value: height, configurable: true });
  return { root, box };
};

it("重新加载出来的内容够高了才滚回原位；用户先动了就不抢", () => {
  const old = page(3000);
  const marks = markScroll(old.root, [[old.box, [800, 0]]]);
  expect(marks).toEqual([{ path: [1, 0], top: 800, left: 0 }]);

  const fresh = page(100);
  resumeScroll(fresh.root, marks);
  vi.advanceTimersByTime(1000);
  expect(fresh.box.scrollTop).toBe(0);
  Object.defineProperty(fresh.box, "scrollHeight", { value: 3000 });
  vi.advanceTimersByTime(1000);
  expect(fresh.box.scrollTop).toBe(800);

  const touched = page(3000);
  resumeScroll(touched.root, marks);
  touched.root.dispatchEvent(new Event("wheel"));
  vi.advanceTimersByTime(1000);
  expect(touched.box.scrollTop).toBe(0);
});
