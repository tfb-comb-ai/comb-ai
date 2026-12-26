// @vitest-environment jsdom

import { Activity, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { ApplyProgress } from "@/components/code/apply-progress";
import { LocaleProvider } from "@/i18n/provider";
import type { CodeApplyRecord } from "./contracts.gen";

vi.mock("@/lightdash/adapter", () => ({ modelsChanged: vi.fn() }));

it("结束了只报一次：页签藏起再切回来不再调 onDone（否则拿旧的定义当刚上线，盖掉之后的修改）", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const onDone = vi.fn();
  const record = { id: "apply-1", state: "applied" } as CodeApplyRecord;
  const root = createRoot(document.createElement("div"));
  const show = (mode: "visible" | "hidden") =>
    act(async () =>
      root.render(
        createElement(
          LocaleProvider,
          null,
          createElement(Activity, {
            mode,
            children: createElement(ApplyProgress, { spaceId: "s", record, onDone }),
          }),
        ),
      ),
    );
  await show("visible");
  await show("hidden");
  await show("visible");
  expect(onDone).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});
