import { describe, expect, it } from "vitest";

import { buildCodeTree, codeApi, languageFor, publishMode, statusMark } from "./code-repo";

describe("languageFor", () => {
  it("按扩展名选语言，大小写不敏感，没有扩展名或点开头的按纯文本", () => {
    expect(languageFor("sales/orders.SQL")).toBe("sql");
    expect(languageFor("a/b/clean.py")).toBe("python");
    expect(languageFor("app/index.html")).toBe("html");
    expect(languageFor("app/main.tsx")).toBe("typescript");
    expect(languageFor("model.yml")).toBe("yaml");
    expect(languageFor("README.md")).toBe("markdown");
    expect(languageFor("CODEOWNERS")).toBe("text");
    expect(languageFor(".env")).toBe("text");
    expect(languageFor("data.parquet")).toBe("text");
  });
});

describe("buildCodeTree", () => {
  it("目录在前、文件在后，并把改动标到所有上层目录", () => {
    const tree = buildCodeTree([
      { path: "shuzi.yaml", blob: "1", uncommitted: false },
      { path: "sales/z.sql", blob: "2", status: "modified", uncommitted: true },
      { path: "sales/deep/a.sql", blob: "3", uncommitted: false },
      { path: "a.md", blob: "4", uncommitted: false },
    ]);
    expect(tree.map((n) => n.name)).toEqual(["sales", "a.md", "shuzi.yaml"]);
    const sales = tree[0];
    expect(sales.changed).toBe(true);
    expect(sales.children!.map((n) => n.name)).toEqual(["deep", "z.sql"]);
    expect(sales.children![0].changed).toBeUndefined();
    expect(sales.children![1].entry?.path).toBe("sales/z.sql");
  });

  it("同名的文件和目录各占一个节点，不会互相吞掉", () => {
    const tree = buildCodeTree([
      { path: "x/a.sql", blob: "1", uncommitted: false },
      { path: "x", blob: null, status: "deleted", uncommitted: true },
    ]);
    expect(tree.map((n) => [n.name, !!n.children])).toEqual([
      ["x", true],
      ["x", false],
    ]);
  });
});

describe("statusMark / codeApi", () => {
  it("改动标记与接口地址", () => {
    expect([
      statusMark("added"),
      statusMark("modified"),
      statusMark("deleted"),
      statusMark(null),
    ]).toEqual(["A", "M", "D", ""]);
    expect(codeApi("s 1", "/file", { path: "a/b.sql", change: null })).toBe(
      "/spaces/s%201/code/file?path=a%2Fb.sql",
    );
  });
});

describe("publishMode：按钮是“发布”还是“申请发布”", () => {
  const repo = (over: Record<string, unknown> = {}, protection: Record<string, unknown> = {}) =>
    ({
      level: "review",
      protected: true,
      protection: {
        required_approvals: 1,
        require_code_owner_review: true,
        allow_self_approval: true,
        ...protection,
      },
      ...over,
    }) as never;

  it("评审级且仓库允许自批、只要一个批准：直接发布", () => {
    expect(publishMode(repo())).toBe("publish");
    expect(publishMode(repo({ level: "admin" }))).toBe("publish");
  });
  it("编辑级只能申请", () => {
    expect(publishMode(repo({ level: "edit" }))).toBe("request");
  });
  it("不允许自批、或要两个以上批准：评审级也只能申请", () => {
    expect(publishMode(repo({}, { allow_self_approval: false }))).toBe("request");
    expect(publishMode(repo({}, { required_approvals: 2 }))).toBe("request");
  });
  it("仓库没保护：编辑级也能直接发布", () => {
    expect(publishMode(repo({ level: "edit", protected: false }))).toBe("publish");
  });
  it("还没读到仓库信息时按“申请”处理（文案更保守）", () => {
    expect(publishMode(undefined)).toBe("request");
  });
});
