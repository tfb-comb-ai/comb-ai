import { describe, expect, it } from "vitest";
import {
  decideSpaceLink,
  findFileSpace,
  readLinkedSpace,
  shareLinkUrl,
  withoutSpaceParam,
} from "./space-link";
import { planLinkSwitch, planSpaceSwitch } from "./space-switch";
import { HOME_PATH } from "./page-tabs";

const spaces = [
  { id: "p1", name: "个人空间", kind: "personal" },
  { id: "t1", name: "估值组", kind: "team" },
];

describe("分享链接里的空间", () => {
  it("复制的链接带上文件所在的空间（接收人的当前空间只是浏览器里的偏好，链接里没有就打不开）", () => {
    expect(shareLinkUrl("https://bi.example.com", "/reports?file=f1", "t1")).toBe(
      "https://bi.example.com/reports?file=f1&space=t1",
    );

    expect(shareLinkUrl("https://x", "/reports?file=f1&space=old", "t1")).toBe(
      "https://x/reports?file=f1&space=t1",
    );
    expect(shareLinkUrl("https://x", "/reports", "a b")).toBe("https://x/reports?space=a+b");
  });

  it("读出链接里的空间；没有或为空都当没带", () => {
    expect(readLinkedSpace("?file=f1&space=t1")).toBe("t1");
    expect(readLinkedSpace("file=f1&space=t1")).toBe("t1");
    for (const none of ["", "?", "?file=f1", "?space="]) expect(readLinkedSpace(none)).toBeNull();
  });

  it("设置中心使用targetSpace，忽略旧space参数；业务分享链接仍可切工作空间", () => {
    const search = "?targetSpace=t1&space=t1";
    expect(readLinkedSpace(search, "/settings")).toBeNull();
    expect(readLinkedSpace(search, "/admin/connections")).toBeNull();
    expect(readLinkedSpace(search, "/settings/spaces")).toBeNull();
    expect(readLinkedSpace(search, "/reports")).toBe("t1");
    expect(readLinkedSpace(search, "/admin/collections")).toBe("t1");
  });

  it("去掉 space 参数后的地址保持其余部分不变（含锚点），不留多余的 ? 或 &", () => {
    expect(withoutSpaceParam("/reports", "?file=f1&space=t1")).toBe("/reports?file=f1");
    expect(withoutSpaceParam("/reports", "?space=t1")).toBe("/reports");
    expect(withoutSpaceParam("/reports", "?space=t1&file=f1&published=1")).toBe(
      "/reports?file=f1&published=1",
    );
    expect(withoutSpaceParam("/reports", "?file=f1")).toBe("/reports?file=f1");
  });
});

describe("打开带空间的链接时怎么处理", () => {
  const base = { spaces, loading: false };

  it("链接里没有空间 → 照常；空间列表还没加载 → 先等，不能凭一份空列表就判成没权限", () => {
    expect(decideSpaceLink({ ...base, linked: null, currentId: "p1" })).toEqual({ kind: "none" });
    expect(
      decideSpaceLink({ spaces: [], loading: true, linked: "t1", currentId: undefined }),
    ).toEqual({
      kind: "wait",
    });
  });

  it("就是当前空间 → 只需要去掉参数", () => {
    expect(decideSpaceLink({ ...base, linked: "p1", currentId: "p1" })).toEqual({ kind: "here" });
  });

  it("是我的空间但不是当前的 → 问一句要不要切过去（带上空间名）", () => {
    expect(decideSpaceLink({ ...base, linked: "t1", currentId: "p1" })).toEqual({
      kind: "switch",
      space: spaces[1],
    });
  });

  it("不是我的空间（不存在 / 不是成员）→ 没有权限。服务端对两者的回答一样（不泄露空间是否存在），这里也不区分", () => {
    expect(decideSpaceLink({ ...base, linked: "nope", currentId: "p1" })).toEqual({
      kind: "denied",
    });
  });

  it("加载完了但列表是空的（比如接口失败）也是没权限，不是一直等下去", () => {
    expect(
      decideSpaceLink({ spaces: [], loading: false, linked: "t1", currentId: undefined }),
    ).toEqual({
      kind: "denied",
    });
  });
});

describe("切到链接所在空间后落在哪", () => {
  const homeLabel = "工作台";
  const tabs = [
    { path: HOME_PATH, label: homeLabel },
    { path: "/reports?file=old", label: "报表 · 旧的" },
  ];

  it("在切换空间的那组页签上，再加上链接要打开的那个页签，并落在它上面", () => {
    const plan = planLinkSwitch(
      planSpaceSwitch(tabs, "/reports?file=old", homeLabel),
      "/reports?file=f1",
    );
    expect(plan.target).toBe("/reports?file=f1");
    expect(plan.tabs.map((t) => t.path)).toEqual([
      HOME_PATH,
      "/reports/library",
      "/reports/library?file=f1",
    ]);
  });

  it("目标已经在页签里就不重复加", () => {
    const plan = planLinkSwitch(
      { tabs: [...tabs, { path: "/reports/library?file=f1", label: "x" }], target: "/" },
      "/reports?file=f1",
    );
    expect(plan.tabs.filter((t) => t.path === "/reports/library?file=f1")).toHaveLength(1);
  });
});

describe("不带空间的报表地址", () => {
  it("当前空间读不到时，找到第一个读得到的其他空间；当前空间不再问，都读不到就是 null", async () => {
    const asked: string[] = [];
    const inT1 = async (id: string) => {
      asked.push(id);
      if (id !== "t1") throw new Error("404");
    };
    const all = [...spaces, { id: "t2", name: "交易组", kind: "team" }];
    expect(await findFileSpace(all, "p1", inT1)).toBe(all[1]);
    expect(asked).toEqual(["t1"]);
    expect(await findFileSpace(all, "t1", inT1)).toBeNull();
  });
});
