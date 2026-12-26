import { describe, expect, it } from "vitest";
import { classifyEndpoint } from "./registry";

describe("registry（1a-1 终审 I1）", () => {
  it("模板规则只认以变量开头的地址模板，不吞掉普通路径——否则守护对任何新的两段接口都失效", () => {
    expect(classifyEndpoint("/brand/new", { includeTemplateOnly: true })).toBeUndefined();
    expect(classifyEndpoint("*/*/*", { includeTemplateOnly: true })).toMatchObject({
      status: "unsupported",
    });
  });

  it("/projects/preview-data-timezone 不被 /projects/* 的规划规则抢走", () => {
    expect(classifyEndpoint("/projects/preview-data-timezone")).toMatchObject({
      status: "unsupported",
    });
  });

  it("条件表达式里的接口也有归属：参数（Explorer 首屏会调）与合并查询", () => {
    expect(classifyEndpoint("/projects/p/parameters")).toMatchObject({
      status: "planned",
      milestone: "1a-2",
    });
    expect(classifyEndpoint("/projects/p/query/merge-query")).toMatchObject({
      status: "unsupported",
    });
    expect(classifyEndpoint("/projects/p/query/compose-merge-query")).toMatchObject({
      status: "unsupported",
    });
  });

  it("取数首屏请求的表分组配置属于已接入接口", () => {
    expect(classifyEndpoint("/projects/personal-space/table-groups")).toMatchObject({
      status: "planned",
      milestone: "1a-2",
    });
  });
});
