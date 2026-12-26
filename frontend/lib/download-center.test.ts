import { describe, expect, it } from "vitest";

import { justFinished } from "./download-center";

const item = (id: string, status: string) =>
  ({ id, status, title: `${id}.csv` }) as unknown as Parameters<typeof justFinished>[1][number];

describe("下载中心：哪些刚生成好", () => {
  it("只报从排队/生成中变成完成的，首次加载时已完成的不报", () => {
    const seen = new Map<string, string>();
    expect(justFinished(seen, [item("a", "done"), item("b", "running")])).toEqual([]);
    expect(justFinished(seen, [item("a", "done"), item("b", "done")]).map((i) => i.id)).toEqual([
      "b",
    ]);

    expect(justFinished(seen, [item("b", "done")])).toEqual([]);
  });

  it("失败、取消的不当成完成", () => {
    const seen = new Map<string, string>();
    justFinished(seen, [item("a", "pending"), item("b", "running")]);
    expect(justFinished(seen, [item("a", "failed"), item("b", "cancelled")])).toEqual([]);
  });
});
