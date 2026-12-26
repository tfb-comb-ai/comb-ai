import { describe, expect, it } from "vitest";

import PLATFORM_TOOLS from "./mcp-tools.gen.json";
import {
  MCP_GROUPS,
  firstSentence,
  fromOffice,
  fromPlatform,
  groupTitle,
  groupTools,
  hasTitle,
} from "./mcp-catalog";

describe("MCP 工具清单", () => {




  it("平台登记了的每个工具都有中文标题，分组都认得", () => {
    const missing = PLATFORM_TOOLS.filter((t) => !hasTitle(t.name)).map((t) => t.name);
    expect(missing, "去 lib/mcp-catalog.ts 的 TITLES 补标题").toEqual([]);
    for (const { group } of PLATFORM_TOOLS)
      expect(MCP_GROUPS as readonly string[], group).toContain(group);
  });

  it("每个分组都有显示名", () => {
    for (const group of MCP_GROUPS) expect(groupTitle(group)).not.toBe("");
  });

  it("表里没有的工具退回服务端标题、再退回说明首句——新工具照样出现", () => {
    const tool = fromPlatform({
      name: "future_tool",
      group: "mcp:query",
      description: "List the spaces you can open. Each space has an id, name and kind.",
      read_only: true,
      enabled: true,
    });
    expect(tool.summary).toBe("List the spaces you can open.");
    expect(
      fromOffice({ name: "office_new_thing", title: "新工具", description: "x。" }).summary,
    ).toBe("新工具");
    expect(
      fromOffice({ name: "office_new_thing", description: "做一件事。再说一句。" }).summary,
    ).toBe("做一件事。");
  });

  it("说明首句：中文句号、英文句点后跟空白；成员写法里的点不算", () => {
    expect(firstSentence("执行一次语义查询（Cube JSON 查询格式）。结果为空时……")).toBe(
      "执行一次语义查询（Cube JSON 查询格式）。",
    );
    expect(firstSentence("query.ungrouped=true takes rows. More.")).toBe(
      "query.ungrouped=true takes rows.",
    );
    expect(firstSentence("第一行没有标点\n第二行")).toBe("第一行没有标点");
    expect(firstSentence("x".repeat(200), 10)).toHaveLength(10);
  });

  it("Office 工具：没写 readOnlyHint 当只读，写了 false 是会改东西的", () => {
    expect(fromOffice({ name: "office_read" }).readOnly).toBe(true);
    expect(
      fromOffice({ name: "office_propose", annotations: { readOnlyHint: false } }).readOnly,
    ).toBe(false);
  });

  it("按固定顺序分组，没工具的组不出现，认不得的组排最后", () => {
    const tool = (name: string, group: string) => ({
      name,
      group,
      summary: name,
      readOnly: true,
      enabled: true,
    });
    const groups = groupTools([
      tool("office_read", "office"),
      tool("x_new", "mcp:spaces"),
      tool("cube_query", "mcp:query"),
      tool("cube_sql", "mcp:sql"),
    ]).map((g) => g.group);
    expect(groups).toEqual(["mcp:query", "mcp:sql", "office", "mcp:spaces"]);
  });
});
