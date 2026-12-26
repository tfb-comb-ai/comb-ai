import { describe, expect, it } from "vitest";

import { fileFromParams } from "./code-open-file";

describe("fileFromParams：代码页 ?file= 打开指定文件", () => {
  const tree = ["shuzi.yaml", "AGENTS.md", "模型/demo/model.yaml"];

  it("仓库里有这个文件就打开它", () => {
    expect(fileFromParams(new URLSearchParams("file=AGENTS.md"), tree)).toEqual({
      open: "AGENTS.md",
    });
  });

  it("还没有：在新建文件的框里预填这个路径（用户确认才建）", () => {
    expect(fileFromParams(new URLSearchParams("file=模型/AGENTS.md"), tree)).toEqual({
      create: "模型/AGENTS.md",
    });
  });

  it("没有参数、或路径不像话（.. / 开头的斜杠）就什么都不做", () => {
    expect(fileFromParams(new URLSearchParams(""), tree)).toBeNull();
    expect(fileFromParams(new URLSearchParams("file=../x"), tree)).toBeNull();
    expect(fileFromParams(new URLSearchParams("file=/etc/passwd"), tree)).toBeNull();
  });
});

describe("行号（设计 §5.1：复制线上地址 / #L12）", () => {
  it("#L12、#L12-L30、&line= 都认；不认的不带", async () => {
    const { codeFileLink, lineFromHash } = await import("./code-open-file");
    const tree = ["a.sql"];
    expect(fileFromParams(new URLSearchParams("file=a.sql"), tree, "#L12")).toEqual({
      open: "a.sql",
      line: 12,
    });
    expect(fileFromParams(new URLSearchParams("file=a.sql"), tree, "#L3-L9")).toEqual({
      open: "a.sql",
      line: 3,
    });
    expect(fileFromParams(new URLSearchParams("file=a.sql&line=7"), tree)).toEqual({
      open: "a.sql",
      line: 7,
    });
    expect(fileFromParams(new URLSearchParams("file=a.sql"), tree, "#x")).toEqual({
      open: "a.sql",
    });
    expect(lineFromHash("#L0")).toBeUndefined();
    expect(codeFileLink("https://h", "模型/a b.sql", 3, 9)).toBe(
      "https://h/code?file=%E6%A8%A1%E5%9E%8B%2Fa%20b.sql#L3-L9",
    );
    expect(codeFileLink("https://h", "a.sql", 3)).toBe("https://h/code?file=a.sql#L3");
  });
});
