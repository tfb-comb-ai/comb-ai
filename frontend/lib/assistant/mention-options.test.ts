import { describe, expect, it } from "vitest";

import { buildMentionGroups, flatOptions, optionOf } from "./mention-options";
import type { Mention } from "./mentions";

const donut: Mention = { kind: "component", id: "donut@1", label: "环形占比图" };
const trend: Mention = { kind: "component", id: "trend@1", label: "趋势图" };
const view: Mention = { kind: "view", id: "sales.orders", label: "订单" };
const upload = { key: "action:upload", action: "upload" as const, label: "上传文件" };

describe("@ 菜单的分组和筛选", () => {
  const sources = {
    data: [optionOf(view, { description: "销售模型" })],
    components: [optionOf(donut), optionOf(trend)],
    files: [upload, optionOf({ kind: "file", id: "f1", label: "a.xlsx" })],
  };

  it("按固定顺序分组，空组不出现", () => {
    const groups = buildMentionGroups(sources, [], "");
    expect(groups.map((g) => g.key)).toEqual(["data", "components", "files"]);
  });

  it("按名字、编号、说明筛选；上传文件这一项总在", () => {
    expect(flatOptions(buildMentionGroups(sources, [], "donut")).map((o) => o.key)).toEqual([
      "component:donut@1",
      "action:upload",
    ]);
    expect(flatOptions(buildMentionGroups(sources, [], "销售")).map((o) => o.key)).toEqual([
      "view:sales.orders",
      "action:upload",
    ]);
  });

  it("最近用过排最前，后面的组里不再重复", () => {
    const groups = buildMentionGroups(sources, [donut], "");
    expect(groups[0]).toMatchObject({ key: "recent", options: [{ key: "component:donut@1" }] });
    expect(groups.find((g) => g.key === "components")!.options.map((o) => o.key)).toEqual([
      "component:trend@1",
    ]);
  });

  it("文件和页面元素不进最近用过", () => {
    const groups = buildMentionGroups(sources, [{ kind: "file", id: "f1", label: "a.xlsx" }], "");
    expect(groups[0]!.key).toBe("data");
  });
});
