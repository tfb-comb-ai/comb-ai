// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { onSchemeChange } from "./scheme-change";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("onSchemeChange", () => {
  it("换方案才回调；换日期、同值重写不回调；断开后不再回调", async () => {
    const html = document.documentElement;
    html.dataset.scheme = "week";
    html.dataset.combDay = "1";
    const callback = vi.fn();
    const stop = onSchemeChange(callback);
    html.dataset.combDay = "2";
    html.dataset.scheme = "week";
    await flush();
    expect(callback).not.toHaveBeenCalled();
    html.dataset.scheme = "week-3";
    await flush();
    expect(callback).toHaveBeenCalledTimes(1);
    stop();
    html.dataset.scheme = "default";
    await flush();
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
