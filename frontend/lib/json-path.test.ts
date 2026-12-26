import { describe, expect, it } from "vitest";

import { checkPath } from "@/lib/json-path";

const errors = (p: string) => checkPath(p).filter((x) => x.level === "error");
const messages = (p: string) =>
  checkPath(p)
    .map((x) => x.message)
    .join(" / ");

describe("拦住那些不报错但结果是错的写法", () => {
  it("[*] —— 实测 3 条的数组这么写只出 1 行", () => {
    expect(errors("$.data.rows[*]")).toHaveLength(1);
    expect(messages("$.data.rows[*]")).toContain("第一条");
  });

  it("[*].字段 也一样", () => {
    expect(errors("$.data.rows[*].name")).toHaveLength(1);
  });

  it("切片", () => {
    expect(errors("$.rows[0:2]")).toHaveLength(1);
    expect(errors("$.rows[1:]")).toHaveLength(1);
  });

  it("下标并集", () => {
    expect(errors("$.rows[0,1]")).toHaveLength(1);
  });

  it("过滤表达式 —— 这个是真会报错的，基础解析器压根不认 ?", () => {
    expect(messages("$.rows[?(@.v>1)]")).toContain("直接报错");
  });

  it("{{变量}} —— 这几个框不做变量替换", () => {
    expect(errors("$.data.{{开始.key}}")).toHaveLength(1);
  });

  it("只有空格 —— 不是空串，会进解析器然后报一句看不懂的话", () => {
    expect(errors("   ")).toHaveLength(1);
  });
});

describe("能跑但多半不是想要的，给提醒不给错", () => {
  it("递归下降只命中第一个", () => {
    const got = checkPath("$..name");
    expect(got).toHaveLength(1);
    expect(got[0].level).toBe("warn");
  });

  it("通配符只命中第一个", () => {
    expect(checkPath("$.*")[0].level).toBe("warn");
  });

  it("取长度没有这种写法", () => {
    expect(checkPath("$.rows.length")[0].level).toBe("warn");
  });

  it("不带 $ 能跑，只是不统一", () => {
    const got = checkPath("data.rows");
    expect(got).toHaveLength(1);
    expect(got[0].level).toBe("warn");
    expect(got[0].message).toContain("$.data.rows");
  });
});

describe("正常写法一句话都不说", () => {
  it.each([
    "",
    "$",
    "$.data",
    "$.data.rows",
    "$.data.rows[0]",
    "$.data.rows[0].name",
    "$.data.rows[-1]",
    "$['a.b']",
    "$['有 空格']",
    "$.中文键",
    "$.kebab-key",
  ])("%s", (path) => expect(checkPath(path)).toEqual([]));
});
