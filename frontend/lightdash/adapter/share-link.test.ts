import { describe, expect, it } from "vitest";
import { shareLinkFor } from "./share-link";

const origin = "https://bi.example.com";

describe("复制分享链接（报表层按钮）", () => {
  it("已保存图表、看板：复制的是宿主里的报表地址，并带上文件所在的空间", () => {
    expect(shareLinkFor("/projects/sp1/saved/c1/view", origin)).toBe(
      "https://bi.example.com/reports?file=c1&space=sp1",
    );
    expect(shareLinkFor("/projects/sp1/saved/c1/edit", origin)).toBe(
      "https://bi.example.com/reports?file=c1&space=sp1",
    );

    expect(shareLinkFor("/projects/sp2/dashboards/d1/view/tabs/t1", origin)).toBe(
      "https://bi.example.com/reports?file=d1&space=sp2",
    );
  });

  it("取数页的状态只在这个浏览器里（没有保存），没有能复制出去的地址 → null（按钮隐藏）", () => {
    expect(shareLinkFor("/projects/sp1/tables", origin)).toBeNull();
    expect(shareLinkFor("/projects/sp1/tables/m__v", origin)).toBeNull();
  });

  it("文件夹、首页也不是可分享的对象 → null", () => {
    expect(shareLinkFor("/projects/sp1/spaces/root", origin)).toBeNull();
    expect(shareLinkFor("/projects/sp1/home", origin)).toBeNull();
    expect(shareLinkFor("/", origin)).toBeNull();
  });
});
