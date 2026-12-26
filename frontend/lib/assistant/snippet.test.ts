import { describe, expect, it } from "vitest";

import { repoSnippetRead, snippetItem } from "./snippet";

describe("「加进对话」的代码片段", () => {
  it("只带位置，标签是“路径:起-止”，preview 截到 200 字", () => {
    const item = snippetItem(
      { source: "repo", path: "models/a.sql", read: "live" },
      [3, 9],
      "x ".repeat(300),
    );
    expect(item.kind).toBe("snippet");
    expect(item.label).toBe("models/a.sql:3-9");
    expect(item.snippet).toMatchObject({
      source: "repo",
      path: "models/a.sql",
      read: "live",
      lines: [3, 9],
    });
    expect(item.snippet!.preview!.length).toBe(200);
    expect(item.snippet).not.toHaveProperty("text");
  });
  it("附件、产物各带自己的编号；同一个位置的编号稳定", () => {
    const a = snippetItem(
      { source: "attachment", attachmentId: "att", name: "s.sql" },
      [2, 2],
      "x",
    );
    expect(a.label).toBe("s.sql:2");
    expect(a.snippet).toMatchObject({ attachment_id: "att" });
    const b = snippetItem(
      { source: "artifact", artifactId: "art", version: 3, name: "页" },
      [1, 4],
      "x",
      "after",
    );
    expect(b.snippet).toMatchObject({ artifact_id: "art", version: 3, side: "after" });
    expect(b.id).toBe(
      snippetItem({ source: "artifact", artifactId: "art", version: 3, name: "页" }, [1, 4], "y")
        .id,
    );
  });
  it("仓库文件只认 live / change:<编号>", () => {
    expect(repoSnippetRead("live")).toBe("live");
    expect(repoSnippetRead("change:abc")).toBe("change:abc");
    expect(repoSnippetRead("a".repeat(40))).toBeNull();
  });
});
