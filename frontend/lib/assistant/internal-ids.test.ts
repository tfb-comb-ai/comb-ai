import { describe, expect, it } from "vitest";

import { buildIndex } from "./charts";
import { hideInternalIds } from "./internal-ids";
import type { UiPart } from "./tool-groups";

const AID = "3f2b8c1e-5d6a-4b7c-9e8f-0a1b2c3d4e5f";
const artifacts = new Map([[AID, "销售经营看板"]]);
const queries = ["call_b2g3g26oa4gcl6s4vs0nze8m"];

describe("hideInternalIds", () => {
  it("本会话的产物编号换成产物名称，连同前缀、反引号和只剩名称的括号", () => {
    const text = `看板已经写好了（artifact_id: \`${AID}\`），最新是第 1 版。`;
    expect(hideInternalIds(text, artifacts, queries)).toBe(
      "看板已经写好了「销售经营看板」，最新是第 1 版。",
    );
    expect(hideInternalIds(`产物编号：${AID}`, artifacts, queries)).toBe("「销售经营看板」");
  });

  it("查询编号去掉，只剩空括号的连括号一起去掉", () => {
    expect(
      hideInternalIds(
        "按月趋势（query_id: call_b2g3g26oa4gcl6s4vs0nze8m）已跑通。",
        artifacts,
        queries,
      ),
    ).toBe("按月趋势已跑通。");
  });

  it("不是本会话的编号、普通文字不动；单词里的 id 不当前缀", () => {
    const other = "用户贴的编号 11111111-2222-4333-8444-555555555555 原样留着";
    expect(hideInternalIds(other, artifacts, queries)).toBe(other);
    expect(hideInternalIds(`valid ${AID}`, artifacts, queries)).toBe("valid 「销售经营看板」");
    expect(hideInternalIds("没有编号的话", artifacts, queries)).toBe("没有编号的话");
  });

  it("产物名称从对话里的写入结果来（buildIndex）", () => {
    const parts = [
      {
        type: "tool-write_artifact",
        toolCallId: "w1",
        state: "output-available",
        input: {},
        output: { artifact_id: AID, version: 2, kind: "html", title: "经营看板" },
      },
    ] as unknown as UiPart[];
    const index = buildIndex([{ role: "assistant", parts }]);
    expect(hideInternalIds(`见 ${AID}`, index.artifacts, index.queries.keys())).toBe(
      "见 「经营看板」",
    );
  });
});
