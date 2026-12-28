import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  HOME_PATH,
  displayTabLabel,
  closeOtherTabs,
  closeTab,
  closeTabsToTheLeft,
  canonicalTabPath,
  closeTabsToTheRight,
  forgetTabs,
  labelFor,
  loadTabs,
  loadWorkspacePath,
  openTab,
  reorderTabs,
  saveTabs,
  saveWorkspacePath,
  tabIdentity,
  tabKeyFor,
  tabScope,
  type PageTab,
} from "./page-tabs";

it("设置分类不进入业务页签，打开设置后业务草稿页签原样保留", () => {
  const tabs: PageTab[] = [
    { path: "/", label: "工作台" },
    { path: "/workflows/edit?id=a", label: "草稿" },
  ];
  expect(
    openTab(tabs, { path: "/settings?scope=spaces&section=members&targetSpace=b", label: "成员" }),
  ).toBe(tabs);
  expect(openTab(tabs, { path: "/admin/capabilities", label: "节点能力" })).toBe(tabs);
});

describe("labelFor", () => {
  it("工作台固定在首页，取数使用独立路由", () => {
    expect(labelFor("/", "")).toBe("AI 工作台");
    expect(labelFor("/explore", "")).toBe("取数");
  });
  it("已登记的路由用侧栏里的名字，不是裸路径", () => {
    expect(labelFor("/reports/library", "")).toBe("报表&图表开发");
    expect(labelFor("/reports", "")).toBe("报表中心");
  });
  it("没登记的路径原样兜底", () => {
    expect(labelFor("/no-such-page", "")).toBe("/no-such-page");
  });
  it("带 ?id= 的详情页缀上 id，同名页面开几个也分得出", () => {
    expect(labelFor("/admin/datasets/edit", "id=fact_fx")).toBe("数据资源 · fact_fx");
  });
  it("上传数据页有自己的页签名称，不会和数据工厂重名", () => {

    expect(labelFor("/admin/upload", "")).toBe("上传数据");
    expect(labelFor("/admin/upload", "")).not.toBe(labelFor("/data-factory", ""));
  });
  it("id 太长时截断，标签不会把横条撑爆", () => {
    expect(labelFor("/admin/datasets/edit", "id=a-very-long-dataset-identifier")).toBe(
      "数据资源 · a-very-long-…",
    );
  });
});

describe("openTab / closeTab", () => {
  const home: PageTab = { path: HOME_PATH, label: "取数" };

  it("开一个没开过的页面，追加到末尾", () => {
    const next = openTab([home], { path: "/metrics", label: "指标" });
    expect(next).toEqual([home, { path: "/metrics", label: "指标" }]);
  });

  it("已经开着的页面再开一次，不挪位置、不产生重复", () => {
    const tabs = [home, { path: "/metrics", label: "指标" }, { path: "/views", label: "业务视角" }];
    const next = openTab(tabs, { path: "/metrics", label: "指标" });
    expect(next).toBe(tabs);
  });

  it("同一个地址标题变了（比如详情页名字加载完成），原地更新不挪位置", () => {
    const tabs = [home, { path: "/admin/datasets/edit?id=x", label: "数据表 · x" }];
    const next = openTab(tabs, { path: "/admin/datasets/edit?id=x", label: "客户信息 · x" });
    expect(next).toEqual([home, { path: "/admin/datasets/edit?id=x", label: "客户信息 · x" }]);
  });

  it("不同运行记录共用一个页签，保留最后查看的运行链接", () => {
    const first = openTab([home], { path: "/workflows/runs?run=one", label: "运行记录" });
    expect(openTab(first, { path: "/workflows/runs?run=two", label: "运行记录" })).toEqual([
      home,
      { path: "/workflows/runs?run=two", label: "运行记录" },
    ]);
  });

  it("首页关不掉", () => {
    expect(closeTab([home, { path: "/metrics", label: "指标" }], HOME_PATH)).toEqual([
      home,
      { path: "/metrics", label: "指标" },
    ]);
  });

  it("关掉之后从列表里消失", () => {
    const tabs = [home, { path: "/metrics", label: "指标" }, { path: "/views", label: "业务视角" }];
    expect(closeTab(tabs, "/metrics")).toEqual([home, { path: "/views", label: "业务视角" }]);
  });

  it("打开很多页面时保留原有页签，由用户显式关闭，避免悄悄丢掉草稿", () => {
    let tabs: PageTab[] = [home];
    for (let i = 0; i < 15; i++) {
      tabs = openTab(tabs, { path: `/page-${i}`, label: `页面 ${i}` });
    }
    expect(tabs).toHaveLength(16);
    expect(tabs[0]).toEqual(home);
    expect(tabs.some((t) => t.path === "/page-14")).toBe(true);
    expect(tabs.some((t) => t.path === "/page-0")).toBe(true);
  });
});

describe("closeOtherTabs / closeTabsToTheLeft / closeTabsToTheRight", () => {
  const home: PageTab = { path: HOME_PATH, label: "取数" };
  const a: PageTab = { path: "/a", label: "A" };
  const b: PageTab = { path: "/b", label: "B" };
  const c: PageTab = { path: "/c", label: "C" };
  const tabs = [home, a, b, c];

  it("关闭其他：只留首页和点中的那个", () => {
    expect(closeOtherTabs(tabs, "/b")).toEqual([home, b]);
  });

  it("以工作台为锚点关闭所有页面，只保留工作台", () => {
    expect(closeOtherTabs(tabs, HOME_PATH)).toEqual([home]);
  });

  it("关闭右边：保留首页、点中的那个和它左边的", () => {
    expect(closeTabsToTheRight(tabs, "/b")).toEqual([home, a, b]);
  });

  it('关闭左边：保留首页、点中的那个和它右边的——首页不算在"左边"里', () => {
    expect(closeTabsToTheLeft(tabs, "/b")).toEqual([home, b, c]);
  });

  it("点中的路径不存在时原样返回", () => {
    expect(closeOtherTabs(tabs, "/no-such")).toBe(tabs);
    expect(closeTabsToTheRight(tabs, "/no-such")).toBe(tabs);
    expect(closeTabsToTheLeft(tabs, "/no-such")).toBe(tabs);
  });
});

describe("reorderTabs", () => {
  const home: PageTab = { path: HOME_PATH, label: "取数" };
  const a: PageTab = { path: "/a", label: "A" };
  const b: PageTab = { path: "/b", label: "B" };
  const c: PageTab = { path: "/c", label: "C" };
  const tabs = [home, a, b, c];

  it("把拖动的页签挪到目标位置", () => {
    expect(reorderTabs(tabs, "/a", "/c")).toEqual([home, b, c, a]);
    expect(reorderTabs(tabs, "/c", "/a")).toEqual([home, c, a, b]);
  });

  it("首页不能被拖动，也不能被拖到首页的位置上", () => {
    expect(reorderTabs(tabs, HOME_PATH, "/a")).toBe(tabs);
    expect(reorderTabs(tabs, "/a", HOME_PATH)).toBe(tabs);
  });

  it("拖到自己身上或路径不存在时原样返回", () => {
    expect(reorderTabs(tabs, "/a", "/a")).toBe(tabs);
    expect(reorderTabs(tabs, "/no-such", "/a")).toBe(tabs);
  });
});

describe("loadTabs / saveTabs", () => {



  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => store.clear(),
    });
  });

  it("合并旧报表入口且保留文件与发布参数", () => {
    saveTabs(
      [
        { path: "/graphic-walker", label: "报表开发" },
        { path: "/perspective", label: "表格开发" },
        { path: "/perspective?file=saved&published=1", label: "旧文件" },
      ],
      "t/u/a",
    );
    expect(loadTabs("取数", "t/u/a")).toEqual([
      { path: HOME_PATH, label: "取数" },
      { path: "/reports/library", label: "报表&图表开发" },
      { path: "/reports/library?file=saved&published=1", label: "报表&图表开发" },
    ]);
  });

  it("恢复旧会话时合并目录页签，保留文件图标", () => {
    saveTabs(
      [
        { path: "/reports", label: "目录" },
        { path: "/reports?folder=a", label: "文件夹 A", icon: "folder" },
        { path: "/reports?file=x", label: "文件 X", icon: "graphic" },
        { path: "/reports?inbox=1", label: "共享给我", icon: "folder" },
      ],
      "t/u/a",
    );

    expect(loadTabs("取数", "t/u/a")).toEqual([
      { path: HOME_PATH, label: "取数" },
      { path: "/reports", label: "目录" },
      { path: "/reports/library?inbox=1", label: "共享给我", icon: "folder" },
      { path: "/reports/library?file=x", label: "文件 X", icon: "graphic" },
    ]);
  });

  it("存储是空的，回退到只有首页", () => {
    expect(loadTabs("取数", "t/u/a")).toEqual([{ path: HOME_PATH, label: "取数" }]);
  });

  it("存储里坏了个格式，回退到只有首页，不炸整个页签栏", () => {
    sessionStorage.setItem("shuzi.page-tabs:t/u/a", "not json");
    expect(loadTabs("取数", "t/u/a")).toEqual([{ path: HOME_PATH, label: "取数" }]);
  });

  it("保存之后能读回来，首页总在第一位", () => {
    const tabs: PageTab[] = [
      { path: HOME_PATH, label: "取数" },
      { path: "/metrics", label: "指标" },
    ];
    saveTabs(tabs, "t/u/a");
    expect(loadTabs("取数", "t/u/a")).toEqual(tabs);
  });

  it("每个人在每个空间各有一组，互不影响；删掉一组不动别的", () => {
    const [a, b, bob] = [
      tabScope("t", "user:u", "a"),
      tabScope("t", "user:u", "b"),
      tabScope("t", "user:bob", "a"),
    ];
    const tabs = [
      { path: HOME_PATH, label: "取数" },
      { path: "/reports/library?file=x", label: "只在 A" },
    ];
    saveTabs(tabs, a);
    saveWorkspacePath("/reports/library?file=x", a);
    for (const other of [b, bob]) {
      expect(loadTabs("取数", other)).toEqual([tabs[0]]);
      expect(loadWorkspacePath(other)).toBeNull();
    }
    saveWorkspacePath("/sql", b);
    forgetTabs(b);
    expect(loadWorkspacePath(b)).toBeNull();
    expect(loadTabs("取数", a)).toEqual(tabs);
    expect(loadWorkspacePath(a)).toBe("/reports/library?file=x");
  });

  it("存着的地址不是站内业务地址就当没有", () => {
    for (const bad of ["//evil.example", "https://evil.example", "/settings?scope=spaces"]) {
      saveWorkspacePath(bad, "t/u/a");
      expect(loadWorkspacePath("t/u/a")).toBeNull();
    }
  });

  it("浏览器会话恢复时保留超过十个已打开页面", () => {
    const tabs = Array.from({ length: 15 }, (_, index) => ({
      path: `/page-${index}`,
      label: `页面 ${index}`,
    }));
    saveTabs(tabs, "t/u/a");
    expect(loadTabs("工作台", "t/u/a")).toHaveLength(16);
  });
});

describe("报表页签身份", () => {
  it("目录导航只复用一个页签，保留最新路径", () => {
    const tabs = openTab([{ path: "/reports/library", label: "目录" }], {
      path: "/reports?folder=child",
      label: "子目录",
      icon: "folder",
    });
    expect(tabs).toEqual([
      { path: "/reports/library?folder=child", label: "子目录", icon: "folder" },
    ]);
  });
  it("同一个文件的冗余参数和旧入口不产生重复页签", () => {
    const tabs = openTab([{ path: "/reports?file=a", label: "销售", icon: "graphic" }], {
      path: "/graphic-walker?folder=x&file=a",
      label: "销售",
      icon: "graphic",
    });
    expect(tabs).toHaveLength(1);
    expect(tabs[0].path).toBe("/reports/library?file=a");
  });
  it("同名不同文件与已发布预览保留独立页签", () => {
    let tabs = [{ path: "/reports?file=a", label: "销售" }];
    tabs = openTab(tabs, { path: "/reports?file=b", label: "销售" });
    tabs = openTab(tabs, { path: "/reports?published=1&file=a", label: "销售" });
    expect(tabs).toHaveLength(3);
  });
  it("名称不变时也更新文件图标", () => {
    expect(
      openTab([{ path: "/reports?file=a", label: "销售" }], {
        path: "/reports?file=a",
        label: "销售",
        icon: "perspective",
      })[0].icon,
    ).toBe("perspective");
  });
});

it.each([
  ["/reports?file=a", "销售分析", "graphic", "报表 · 销售分析"],
  ["/reports?file=b", "明细", "perspective", "表格 · 明细"],
  ["/reports?sharedFile=a", "销售分析", "reference", "共享报表 · 销售分析"],
  ["/reports?folder=a", "月报", "folder", "文件夹 · 月报"],
  ["/workflows/edit?id=a", "每日同步", undefined, "工作流 · 每日同步"],
  ["/admin/datasets/edit?id=a", "数据资源 · 行情", undefined, "数据资源 · 行情"],


  ["/reports?file=c", "报表&图表开发 · 明细", "perspective", "表格 · 明细"],
  ["/admin/collections/edit?id=a", "业务数据", undefined, "数据集 · 业务数据"],
  ["/models/edit?id=a", "销售模型", undefined, "语义模型 · 销售模型"],
  ["/reports/library", "报表&图表开发", "folder", "报表&图表开发"],
] as const)("formats %s consistently", (path, label, icon, expected) => {
  expect(displayTabLabel({ path, label, icon })).toBe(expected);
});

it("数据工厂目录和旧列表共用一个页签，文件详情保持独立", () => {
  let tabs: PageTab[] = [{ path: "/", label: "取数" }];
  for (const path of [
    "/admin/datasets",
    "/admin/collections",
    "/models",
    "/data-factory?folder=one",
    "/data-factory?folder=two&kind=table",
  ])
    tabs = openTab(tabs, { path, label: "数据工厂" });
  expect(tabs).toHaveLength(2);
  tabs = openTab(tabs, { path: "/models/edit?id=m1", label: "模型一" });
  tabs = openTab(tabs, { path: "/models/edit?id=m2", label: "模型二" });
  expect(tabs).toHaveLength(4);
});

it("工作流切换目录复用列表页签，编辑器各自独立", () => {
  let tabs: PageTab[] = [{ path: "/", label: "首页" }];
  for (const path of ["/workflows", "/workflows?folder=one", "/workflows?space=team&folder=two"])
    tabs = openTab(tabs, { path, label: "工作流" });
  expect(tabs).toHaveLength(2);
  expect(tabs[1].path).toBe("/workflows?space=team&folder=two");
  tabs = openTab(tabs, { path: "/workflows/edit?id=one", label: "流程一" });
  tabs = openTab(tabs, { path: "/workflows/edit?id=two", label: "流程二" });
  expect(tabs).toHaveLength(4);
});

describe("已下线页面的残留页签", () => {
  it("sessionStorage 里留着 /dashboards 页签时，标签回落为路径本身而不是抛错", () => {
    expect(labelFor("/dashboards", "")).toBe("/dashboards");
  });
});

describe("帮助文档页签", () => {
  it("文档页内换篇目是同一个页签：地址更新成最后看的那篇，不会一篇开一个页签", () => {
    expect(tabIdentity("/docs?p=explore/table-calculations")).toBe("/docs");
    expect(tabIdentity("/docs?p=explore/formula-functions")).toBe("/docs");
    const tabs: PageTab[] = [
      { path: HOME_PATH, label: "工作台" },
      {
        path: "/docs?p=explore/table-calculations",
        label: "帮助文档 · 表计算",
        titleKind: "custom",
      },
    ];
    const next = openTab(tabs, {
      path: "/docs?p=explore/formula-functions",
      label: "帮助文档 · 公式函数参考",
      titleKind: "custom",
    });
    expect(next.map((t) => t.path)).toEqual([HOME_PATH, "/docs?p=explore/formula-functions"]);
  });
});

describe("助手页签", () => {
  it("/ai?session= 只是打开哪个会话：还是同一个页签，保活的键也不带参数", () => {
    expect(tabIdentity("/ai?session=abc")).toBe("/ai");
    expect(tabKeyFor("/ai", "session=abc")).toBe("/ai");
    const tabs: PageTab[] = [
      { path: HOME_PATH, label: "工作台" },
      { path: "/ai", label: "AI 助手" },
    ];
    const next = openTab(tabs, { path: "/ai?session=abc", label: "AI 助手" });
    expect(next.map((t) => t.path)).toEqual([HOME_PATH, "/ai?session=abc"]);
  });

  it("AI 工作台换页签、换会话还是同一个页签，地址记住最后的位置", () => {

    expect(tabKeyFor("/", "open=dataset:a&tab=dataset:a&session=s")).toBe("/");
    const tabs: PageTab[] = [{ path: HOME_PATH, label: "AI 工作台" }];
    const next = openTab(tabs, { path: "/?tab=templates", label: "AI 工作台" });
    expect(next.map((t) => t.path)).toEqual([HOME_PATH]);
  });
});

describe("tabKeyFor（页面给保活 / 未保存记号当键）", () => {
  it("和 provider 登记页签的算法一致：报表按文件、忽略目录等无关参数；别的页面带完整 query", () => {
    expect(tabKeyFor("/reports", "file=abc&folder=f1")).toBe("/reports/library?file=abc");
    expect(tabKeyFor("/reports/library", "file=abc&published=1")).toBe(
      "/reports/library?file=abc&published=1",
    );
    expect(tabKeyFor("/reports/library", "folder=f1")).toBe("/reports/library");

    expect(tabKeyFor("/reports", "section=s1")).toBe("/reports");
    expect(tabKeyFor("/reports/view", "item=i1&x=1")).toBe("/reports/view?item=i1");
    expect(tabKeyFor("/models/edit", "id=m1")).toBe("/models/edit?id=m1");
    expect(tabKeyFor("/models/edit", "")).toBe("/models/edit");
    expect(tabKeyFor("/explore", "")).toBe("/explore");
    expect(tabKeyFor("/explore", "model=a&view=b")).toBe("/explore?model=a&view=b");
  });

  it("页签关闭时用 tab.path 算身份销毁保活内容：对打开着的页签，两个算法给出同一个键", () => {
    for (const [pathname, search] of [
      ["/reports", "file=abc"],
      ["/reports", "sharedFile=s1"],
      ["/models/edit", "id=m1&collection=c"],
      ["/explore", "model=a&view=b"],
    ] as const) {
      const registered = canonicalTabPath(`${pathname}?${search}`);
      expect(tabIdentity(registered)).toBe(tabKeyFor(pathname, search));
    }
  });
});

it("代码页的主线和各个变更共用一个页签", () => {
  expect(tabIdentity("/code")).toBe("/code");
  expect(tabIdentity("/code?change=c1")).toBe("/code");
});
