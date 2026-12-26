import { describe, expect, it } from "vitest";

import { t } from "./text";
import TOOL_KINDS from "./tool-kinds.json";
import {
  collapseToolErrors,
  foldProcess,
  joinContinuations,
  processStats,
  toolKind,
  latestTodos,
  withoutTodos,
  type UiPart,
} from "./tool-groups";

const tool = (name: string, id = name) => ({ type: `tool-${name}`, toolCallId: id });
const text = (t: string) => ({ type: "text", text: t });

describe("collapseToolErrors：同一轮只展示一次相同失败", () => {
  it("相同工具、参数和错误只保留第一张卡", () => {
    const error = (id: string) => ({
      ...tool("cube_query", id),
      state: "output-error",
      input: { model_id: "valuation" },
      errorText: "查询引擎返回 HTTP 500",
    });
    expect(collapseToolErrors([error("a"), error("b")])).toHaveLength(1);
  });

  it("重复失败后的通用 interrupted 卡不再单独显示", () => {
    const base = {
      type: "tool-cube_query",
      input: { model_id: "valuation" },
      state: "output-error",
    };
    const parts = [
      { ...base, toolCallId: "a", errorText: "查询引擎返回 HTTP 500" },
      { ...base, toolCallId: "b", errorText: "Tool execution was interrupted by an error." },
    ];
    expect(collapseToolErrors(parts)).toHaveLength(1);
  });

  it("通用 interrupted 卡排在具体错误前时，也只保留具体错误", () => {
    const base = {
      type: "tool-cube_query",
      input: { model_id: "valuation" },
      state: "output-error",
    };
    const parts = [
      { ...base, toolCallId: "a", errorText: "Tool execution was interrupted by an error." },
      { ...base, toolCallId: "b", errorText: "查询引擎返回 HTTP 500" },
    ];
    expect(collapseToolErrors(parts)).toEqual([parts[1]]);
  });


  const shown = (...errors: string[]) => {
    const parts = errors.map((errorText, i) => ({
      ...tool("cube_query", `q${i}`),
      state: "output-error",
      input: { model_id: "valuation" },
      errorText,
    }));
    const [group] = foldProcess(collapseToolErrors(parts));
    const steps = group.kind === "process" ? group.parts : [];
    return { errors: steps.map((p) => p.errorText), ...processStats(steps) };
  };
  const REAL = "查询引擎返回 HTTP 500";

  it.each([
    ["中文", "这一轮中途出错，这次调用没有结果（不是这个工具自己失败）。"],
    ["停止或超时的中文", "这一步被中断了，没有执行完。"],
    ["旧对话里的英文", "Tool execution was interrupted by an error."],
  ])("%s占位：有具体错误时不显示也不计数，没有时每次调用都保留", (_, placeholder) => {
    const onlyReal = { errors: [REAL], steps: 1, queries: 1 };
    expect(shown(REAL, placeholder)).toEqual(onlyReal);
    expect(shown(placeholder, REAL)).toEqual(onlyReal);
    expect(shown(placeholder, placeholder)).toEqual({
      errors: [placeholder, placeholder],
      steps: 2,
      queries: 2,
    });
  });

  it("真正的错误不当成占位，哪怕开头和占位一样", () => {
    for (const similar of [
      "这一轮中途出错，这次调用没有结果：字段不存在",
      "这一步被中断了，没有执行完：连接超时",
    ]) {
      expect(shown(REAL, similar)).toEqual({ errors: [REAL, similar], steps: 2, queries: 2 });
    }
  });

  it("不同错误仍保留，避免掩盖可修正的问题", () => {
    const make = (errorText: string) => ({
      ...tool("make_chart"),
      state: "output-error",
      input: { chart: errorText },
      errorText,
    });
    expect(collapseToolErrors([make("字段不存在"), make("类型不支持")])).toHaveLength(2);
  });
});

describe("foldProcess：一轮的处理过程合成一个收起的块，外面只留要用户看 / 动手的", () => {
  const reasoning = (r = "想一想") => ({ type: "reasoning", text: r, state: "done" });
  const ok = (name: string, id = name) => ({ ...tool(name, id), state: "output-available" });
  const failed = (name: string, id = name) => ({ ...tool(name, id), state: "output-error" });
  const kinds = (out: ReturnType<typeof foldProcess>) =>
    out.map((g) => (g.kind === "process" ? `process:${g.parts.length}` : g.part.type));

  it("思考 → 过渡话 → 工具 反复几轮（开发库里真实的形状）合成一个块，只有最后的回答在外面", () => {
    const out = foldProcess([
      reasoning(),
      text("我先找一下模型。"),
      ok("cube_list_models", "a"),
      { type: "step-start" },
      reasoning("再读字段"),
      text("读取字段说明。"),
      ok("cube_get_metadata", "b"),
      ok("load_skill", "c"),
      ok("page_kit", "d"),
      ok("office_view", "e"),
      text("开始取数。"),
      ok("cube_query", "q"),
      text("合计 100。"),
    ]);
    expect(kinds(out)).toEqual(["process:11", "text"]);
  });

  it("要用户批准 / 回答的（提议、提问）和图、页面留在外面，把过程断开", () => {
    const out = foldProcess([
      reasoning(),
      ok("code_get", "a"),
      text("找到问题了，改法如下："),
      ok("propose_edit", "p"),
    ]);
    expect(kinds(out)).toEqual(["process:2", "text", "tool-propose_edit"]);
    expect(kinds(foldProcess([ok("cube_query", "q"), ok("make_chart", "c")]))).toEqual([
      "process:1",
      "tool-make_chart",
    ]);
    expect(kinds(foldProcess([reasoning(), ok("ask_user", "a")]))).toEqual([
      "process:1",
      "tool-ask_user",
    ]);
  });

  it("没通过校验的提议 / 提问只是过程里的一次尝试，折起来", () => {
    const out = foldProcess([failed("propose_edit", "p1"), ok("propose_edit", "p2")]);
    expect(kinds(out)).toEqual(["process:1", "tool-propose_edit"]);
  });

  it("没登记的工具折进过程（工具种类由服务端登记，助手测试保证每个工具都登记了）", () => {
    expect(toolKind("write_something")).toBe("unknown");
    expect(kinds(foldProcess([reasoning(), ok("write_something", "x")]))).toEqual(["process:2"]);
  });

  it("出错的查询在过程里，照样算一步", () => {
    const out = foldProcess([ok("cube_query", "a"), failed("cube_query", "b"), text("结论")]);
    expect(processStats(out[0].kind === "process" ? out[0].parts : [])).toEqual({
      steps: 2,
      queries: 2,
    });
  });

  it("回答写完之后又调了工具、出错收尾：结束后回答仍在外面；生成中先折进去等结果", () => {
    const parts = [reasoning(), text("答案是 42。"), failed("cube_query", "q")];
    expect(kinds(foldProcess(parts))).toEqual(["process:1", "text", "process:1"]);
    expect(kinds(foldProcess(parts, true))).toEqual(["process:3"]);
  });

  it("生成中正在写的最后一段正文在外面", () => {
    expect(kinds(foldProcess([reasoning(), ok("cube_query", "q"), text("合计")], true))).toEqual([
      "process:2",
      "text",
    ]);
  });

  it("插话把过程断开；空思考、step-start 不算一步也不撑出块", () => {
    const steer = { type: "data-steer", data: { id: "s", text: "顺便看下去年" } };
    expect(kinds(foldProcess([ok("cube_query", "a"), steer, ok("cube_query", "b")]))).toEqual([
      "process:1",
      "data-steer",
      "process:1",
    ]);
    expect(kinds(foldProcess([reasoning(""), { type: "step-start" }, text("直接回答")]))).toEqual([
      "text",
    ]);
  });
});

describe("工具种类与标题：每个登记的工具都有中文标题，提问 / 提议不是 read", () => {
  it.each(Object.keys(TOOL_KINDS))("%s", (name) => {
    expect(t.toolTitle(name)).not.toBe(name);
  });
  it("提问和提议留在外面", () => {
    expect(toolKind("ask_user")).toBe("interactive");
    for (const name of ["propose_edit", "propose_memory", "propose_component", "office_propose"])
      expect(toolKind(name)).toBe("write");
  });
});

describe("joinContinuations：被截断后接着写的文字连成一条", () => {
  const text = (t: string) => ({ type: "text", text: t });
  const cont = {
    type: "tool-continue_writing",
    toolCallId: "continue_writing_1",
    state: "output-available",
  };

  it("去掉内部的接着写这一步，把前后的文字接起来", () => {
    expect(joinContinuations([text("上半段，"), cont, text("下半段。")])).toEqual([
      text("上半段，下半段。"),
    ]);
  });

  it("别的工具照旧把文字隔开", () => {
    const query = { type: "tool-cube_query", toolCallId: "q1" };
    expect(joinContinuations([text("a"), query, text("b")])).toEqual([text("a"), query, text("b")]);
  });

  it("只有接着写的那一步、后面还没文字（正在生成）：先不显示它", () => {
    expect(joinContinuations([text("上半段"), cont])).toEqual([text("上半段")]);
  });
});

describe("执行清单：只摆最后一份、在折叠外", () => {
  const todo = (id: string, items: unknown, state = "output-available"): UiPart => ({
    type: "tool-todo_write",
    toolCallId: id,
    state,
    input: {},
    output: { items },
  });
  it("取最后一次成功的清单，丢掉形状不对的项", () => {
    const parts = [
      todo("a", [{ id: "1", text: "查数", status: "pending" }]),
      todo("b", [
        { id: "1", text: "查数", status: "done" },
        { id: "2", text: 3, status: "pending" },
      ]),
      todo("c", [], "output-error"),
    ];
    expect(latestTodos(parts)).toEqual([{ id: "1", text: "查数", status: "done" }]);
    expect(withoutTodos(parts).map((p) => p.toolCallId)).toEqual(["c"]);
    expect(latestTodos([])).toBeNull();
  });
  it("todo_write 是 visible：不折进处理过程", () => {
    expect(toolKind("todo_write")).toBe("visible");
  });
  it("新建的演示（deck_create）是 visible：成功的卡片在折叠外，没通过校验的那次折进处理过程", () => {
    expect(toolKind("deck_create")).toBe("visible");
    const ok = { ...tool("deck_create", "d1"), state: "output-available", output: {} };
    const bad = { ...tool("deck_create", "d0"), state: "output-error", errorText: "第 3 页放不下" };
    const groups = foldProcess([bad, ok, text("做好了")]);
    expect(groups.map((g) => g.kind)).toEqual(["process", "part", "part"]);
    expect(groups[1]).toEqual({ kind: "part", part: ok });
  });
});
