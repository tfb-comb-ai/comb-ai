import { describe, expect, it } from "vitest";

import {
  askFromOtherSpace,
  askable,
  buildAssetGroups,
  isTruncated,
  labelIndex,
  mergeFound,
  officeOwner,
  reportsPath,
  type AssetFilter,
} from "./assets";

const input = (query = "", filter: AssetFilter = "all") => ({
  spaceId: "s1",
  query,
  filter,
  models: [
    {
      id: "sales_model",
      name: "销售模型",
      space_id: "s1",
      views: [
        { name: "orders", label: "订单" },
        { name: "refunds", label: "退款" },
      ],
    },
    { id: "hr", name: "人事", space_id: null, views: [{ name: "staff", label: "" }] },
    { id: "other", name: "别的空间", space_id: "s2", views: [{ name: "x", label: "X" }] },
  ],
  datasets: [
    { id: "b_ds", name: "乙数据集", space_id: "s1" },
    { id: "a_ds", name: "甲数据集", space_id: "s1" },
    { id: "pub", name: "公共日历", space_id: null },
  ],
  reports: [{ id: "f1", name: "经营看板", kind: "dashboard" as const }],
  files: [{ id: "u1", name: "预算.xlsx" }],
});

describe("资产库的树", () => {
  it("分我的文件 / 当前空间 / 平台公共三组；别的空间的不列；组内按段排、段内按名字排", () => {
    const groups = buildAssetGroups(input());
    expect(groups.map((g) => g.key)).toEqual(["files", "space", "platform"]);
    const space = groups[1]!;
    expect(space.sections.map((s) => s.kind)).toEqual(["model", "dataset", "report"]);
    expect(space.sections[1]!.items.map((i) => i.label)).toEqual(["甲数据集", "乙数据集"]);
    expect(space.sections[0]!.items[0]!.children!.map((c) => c.ref)).toEqual([
      { kind: "view", id: "sales_model.orders" },
      { kind: "view", id: "sales_model.refunds" },
    ]);

    expect(groups[2]!.sections[0]!.items[0]!.children![0]!.label).toBe("staff");
    expect(JSON.stringify(groups)).not.toContain("别的空间");
  });

  it("搜索：模型名对上列出全部视图，否则只列对上的视图；什么都没对上的组不出现", () => {
    let groups = buildAssetGroups(input("退款"));
    expect(groups.map((g) => g.key)).toEqual(["space"]);
    expect(groups[0]!.sections[0]!.items[0]!.children!.map((c) => c.label)).toEqual(["退款"]);
    groups = buildAssetGroups(input("销售"));
    expect(groups[0]!.sections[0]!.items[0]!.children).toHaveLength(2);
    expect(buildAssetGroups(input("不存在的东西"))).toEqual([]);
  });

  it("类型筛选只留那一段", () => {
    const groups = buildAssetGroups(input("", "report"));
    expect(groups).toHaveLength(1);
    expect(groups[0]!.sections.map((s) => s.kind)).toEqual(["report"]);
    expect(groups[0]!.sections[0]!.items[0]!.ref).toEqual({ kind: "dashboard", id: "f1" });
    expect(buildAssetGroups(input("", "file"))[0]!.key).toBe("files");
  });

  it("名字索引覆盖所有能打开的叶子（模型本身不能打开）", () => {
    const index = labelIndex(buildAssetGroups(input()));
    expect(index.get("view:sales_model.orders")).toBe("订单");
    expect(index.get("dataset:pub")).toBe("公共日历");
    expect(index.get("file:u1")).toBe("预算.xlsx");
    expect(index.has("model:sales_model")).toBe(false);
  });
});

describe("别的空间", () => {
  const others = (loaded: boolean) => [
    { id: "s2", name: "团队空间", loaded },
    { id: "s3", name: "空的空间", loaded },
  ];

  it("每个够得着的空间一组，排在当前空间和平台公共后面；报表带上所属空间", () => {
    const groups = buildAssetGroups({
      ...input(),
      spaces: others(true),
      reports: [
        { id: "f1", name: "经营看板", kind: "dashboard" },
        { id: "f9", name: "团队看板", kind: "dashboard", space_id: "s2" },
      ],
    });
    expect(groups.map((g) => g.key)).toEqual([
      "files",
      "space",
      "platform",
      "space:s2",
      "space:s3",
    ]);
    const team = groups[3]!;
    expect(team.space).toEqual({ id: "s2", name: "团队空间" });
    expect(team.sections.map((s) => s.kind)).toEqual(["model", "report"]);
    expect(team.sections[1]!.items[0]!.ref).toEqual({ kind: "dashboard", id: "f9", space: "s2" });

    expect(groups[1]!.sections[2]!.items[0]!.ref).toEqual({ kind: "dashboard", id: "f1" });

    expect(groups[4]!.sections).toEqual([]);
  });

  it("报表还没读的空间标 pending；搜索时没读的留着（没搜到它的报表），读过没对上的不出现", () => {
    let groups = buildAssetGroups({ ...input("别的"), spaces: others(false) });
    expect(groups.map((g) => [g.key, g.pending, g.hits])).toEqual([
      ["space:s2", true, 1],
      ["space:s3", true, 0],
    ]);
    groups = buildAssetGroups({ ...input("别的"), spaces: others(true) });
    expect(groups.map((g) => g.key)).toEqual(["space:s2"]);

    expect(
      buildAssetGroups({ ...input("", "model"), spaces: others(false) }).map((g) => g.key),
    ).toEqual(["space", "platform", "space:s2"]);
    expect(
      buildAssetGroups({ ...input("", "file"), spaces: others(false) }).map((g) => g.key),
    ).toEqual(["files"]);
  });

  it("到服务端按关键字查回来的报表不再按名字筛一遍（服务端按原名查，界面显示的可能是译名）", () => {
    const groups = buildAssetGroups({
      ...input("revenue"),
      reports: [
        { id: "f1", name: "经营看板", kind: "dashboard" },
        { id: "f2", name: "营收图", kind: "chart", found: true },
      ],
    });
    expect(groups[0]!.sections[0]!.items.map((i) => i.label)).toEqual(["营收图"]);
  });

  it("仅查看：助手只查得到对话所属空间和平台公共的", () => {
    expect(askable(null, "s1")).toBe(true);
    expect(askable("s1", "s1")).toBe(true);
    expect(askable("s2", "s1")).toBe(false);

    expect(askable("s2", null)).toBe(true);

    const groups = buildAssetGroups({ ...input(), spaces: others(true), chatSpace: "s2" });
    expect(groups.map((g) => [g.key, !!g.viewOnly])).toEqual([
      ["files", false],
      ["space", true],
      ["platform", false],
      ["space:s2", false],
      ["space:s3", true],
    ]);
  });
});

describe("报表超过一页", () => {
  it("目录里还有没列出来的就算截断", () => {
    expect(isTruncated({ total: 200, offset: 0, items: new Array(200) })).toBe(false);
    expect(isTruncated({ total: 950, offset: 0, items: new Array(200) })).toBe(true);
  });

  it("请求：整个空间、每种一页；带关键字就交给目录接口查", () => {
    expect(reportsPath("s 1", "chart")).toBe(
      "/spaces/s%201/files?recursive=true&kind=chart&limit=200",
    );
    expect(reportsPath("s1", "dashboard", " 营收 ")).toBe(
      "/spaces/s1/files?recursive=true&kind=dashboard&limit=200&search=%E8%90%A5%E6%94%B6",
    );
  });

  it("查回来的并进已有的：同一份只留一个，并标成查到的", () => {
    const base = [
      { id: "a", name: "甲", kind: "chart" as const },
      { id: "b", name: "乙", kind: "chart" as const },
    ];
    const found = [
      { id: "b", name: "乙", kind: "chart" as const },
      { id: "z", name: "第 900 个", kind: "chart" as const },
    ];
    expect(mergeFound(base, found).map((r) => [r.id, !!r.found])).toEqual([
      ["a", false],
      ["b", true],
      ["z", true],
    ]);
  });
});

describe("别的空间报表里的「问 AI」", () => {
  const open = [
    { kind: "dashboard" as const, id: "d9", space: "s2", key: "dashboard:d9", opened: 1 },
    { kind: "chart" as const, id: "c1", key: "chart:c1", opened: 1 },
  ];
  it("新对话建在当前空间：从别的空间的看板 / 它的图块问，助手查不到；当前空间的照常", () => {
    expect(askFromOtherSpace(open, { kind: "dashboard", id: "d9", label: "" }, "s1")).toBe(true);
    expect(askFromOtherSpace(open, { kind: "chart", id: "x", label: "", report: "d9" }, "s1")).toBe(
      true,
    );
    expect(askFromOtherSpace(open, { kind: "chart", id: "c1", label: "" }, "s1")).toBe(false);

    expect(askFromOtherSpace(open, { kind: "dashboard", id: "d9", label: "" }, "s2")).toBe(false);

    expect(askFromOtherSpace(open, { kind: "chart", id: "zz", label: "" }, "s1")).toBe(false);
  });
});

describe("我的文件：Office 文件归人 + 空间，和本对话的附件列在一起", () => {
  const withOffice = (query = "", filter: AssetFilter = "all") => ({
    ...input(query, filter),
    officeFiles: [{ id: "F", name: "销售.xlsx" }],
  });

  it("文件组里既有 Office 文件也有附件，点开各是各的页签", () => {
    const files = buildAssetGroups(withOffice()).find((g) => g.key === "files")!;
    const leaves = files.sections.flatMap((s) => s.items);
    expect(leaves.map((l) => [l.key, l.icon])).toEqual([
      ["office:F", "office"],
      ["file:u1", "file"],
    ]);
    expect(leaves[0].ref).toEqual({ kind: "office", id: "F" });
  });

  it("按名字搜得到、只看文件时也在；没有对话（没有附件）时照样列出", () => {
    const found = buildAssetGroups(withOffice("销售", "file"));
    expect(found.map((g) => g.key)).toEqual(["files"]);
    expect(found[0].sections[0].items.map((l) => l.key)).toEqual(["office:F"]);
    const alone = buildAssetGroups({ ...withOffice(), files: [] }).find((g) => g.key === "files")!;
    expect(alone.sections[0].items.map((l) => l.key)).toEqual(["office:F"]);
    expect(labelIndex(buildAssetGroups(withOffice())).get("office:F")).toBe("销售.xlsx");
  });

  it("不给 officeFiles（老调用方）和以前一样", () => {
    const files = buildAssetGroups(input()).find((g) => g.key === "files")!;
    expect(files.sections[0].items.map((l) => l.key)).toEqual(["file:u1"]);
  });
});

describe("Office 文件页签带不带进对话，也看空间", () => {
  const files = [
    { id: "F", space_id: "s1" },
    { id: "old", space_id: null },
  ];

  it("文件在别的空间的对话里只能看：不登记成上下文（带上去整条消息 422 SPACE_MISMATCH）", () => {
    expect(askable(officeOwner(files, "F"), "s2")).toBe(false);
    expect(askable(officeOwner(files, "F"), "s1")).toBe(true);
  });

  it("没有空间的老文件、没绑空间的老对话不收口；清单里没有的（还没读到）先不拦", () => {
    expect(askable(officeOwner(files, "old"), "s2")).toBe(true);
    expect(askable(officeOwner(files, "F"), null)).toBe(true);
    expect(officeOwner(files, "nope")).toBeUndefined();
  });
});

describe("我的文件按类型画图标", () => {
  it("Office 文件的显示名是标题（不带扩展名），叶子带上带扩展名的文件名；附件就用它的名字", async () => {
    const { fileTypeOf } = await import("@/components/files/file-type-icon");
    const groups = buildAssetGroups({
      spaceId: "s1",
      query: "",
      filter: "file",
      models: [],
      datasets: [],
      reports: [],
      files: [{ id: "a1", name: "会议纪要.md" }],
      officeFiles: [
        { id: "o1", name: "预算", file: "预算.xlsx" },
        { id: "o2", name: "汇报", file: "汇报.pptx" },
      ],
    });
    const leaves = groups[0]!.sections[0]!.items.map((leaf) => [leaf.label, leaf.file]);
    expect(leaves).toEqual([
      ["汇报", "汇报.pptx"],
      ["会议纪要.md", "会议纪要.md"],
      ["预算", "预算.xlsx"],
    ]);
    expect(leaves.map(([, file]) => fileTypeOf(file!))).toEqual(["slides", "md", "sheet"]);
    expect(fileTypeOf("docx")).toBe("doc");
    expect(fileTypeOf("报告.PDF")).toBe("pdf");
    expect(fileTypeOf("图片.png")).toBeNull();
  });
});
