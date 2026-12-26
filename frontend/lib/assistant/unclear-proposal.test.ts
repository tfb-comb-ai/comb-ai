// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AssistantProvider } from "@/components/assistant/assistant-context";
import { MemoryCard } from "@/components/assistant/memory-card";
import { LocaleProvider } from "@/i18n/provider";
import type { MessageOut } from "@/lib/assistant.gen";
import { toDisplayMessages } from "@/lib/assistant/branches";
import { buildIndex } from "@/lib/assistant/charts";
import { t } from "@/lib/assistant/edit-text";
import { memoryProposalKey, memoryProposalOf } from "@/lib/assistant/memory-proposal";
import { cardPhase, isConfirmed } from "@/lib/assistant/proposal-view";
import { receiptText } from "@/lib/assistant/receipt";
import type { UiPart } from "@/lib/assistant/tool-groups";

vi.mock("@/lib/assistant/memory-hooks", () => ({
  useApplyMemory: () => ({ mutate: vi.fn(), isPending: false }),
  useMemories: () => ({ data: { general: null, work: [], enabled: true, notice: null } }),
}));

const OK = { proposed: true };
const call = (name: string, id: string, input: unknown = {}, output: unknown = OK): UiPart => ({
  type: `tool-${name}`,
  toolCallId: id,
  state: "output-available",
  input,
  output,
});

const turn = (...parts: UiPart[]): UiPart[] => {
  const rows = parts.map((part, i) => ({
    id: `row-${i}`,
    role: "assistant",
    status: "complete",
    parts: [part],
  }));
  const [message] = toDisplayMessages(rows as unknown as MessageOut[]);
  return message.parts as UiPart[];
};
const confirmed = (parts: UiPart[]) => parts.map((part) => isConfirmed(parts, part));

describe("旧存档里分不清有没有成功的提议", () => {
  it("同一编号一次失败一次成功（都被存成成功）：只有最后一次能批准", () => {
    expect(confirmed(turn(call("propose_edit", "call_1"), call("propose_edit", "call_1")))).toEqual(
      [false, true],
    );
  });
  it("重复三次以上：仍然只有最后一次", () => {
    const again = () => call("propose_memory", "call_1");
    expect(confirmed(turn(again(), again(), again(), again()))).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });
  it("编号唯一的正常旧提议不受影响；另一轮里的同一个编号也不算重复", () => {
    expect(confirmed(turn(call("propose_edit", "call_1"), call("propose_edit", "call_2")))).toEqual(
      [true, true],
    );
    expect(confirmed(turn(call("propose_edit", "call_1")))).toEqual([true]);
  });
  it("别的工具先用过同一编号：后面的提议能批准；别的工具后用：前面的提议不能批准", () => {
    const read = call("code_get", "call_1", {}, OK);
    const propose = call("propose_edit", "call_1");
    expect(isConfirmed(turn(read, propose), propose)).toBe(true);
    expect(isConfirmed(turn(propose, read), propose)).toBe(false);
  });
  it("后面的查询存档时换了编号：编号看着唯一，但输出是查询的，不能批准", () => {
    const reference = { queryId: "call_1~2", columns: [], rowCount: 0 };
    const propose = call("propose_edit", "call_1", {}, reference);
    expect(isConfirmed(turn(propose, call("cube_query", "call_1~2", {}, reference)), propose)).toBe(
      false,
    );
  });
});

describe("中途停止 / 出错的一轮（重复编号存档时已经合成一条）", () => {
  type Row = [status: MessageOut["status"], ...parts: UiPart[]];

  const judge = (...rows: Row[]) => {
    const [message] = toDisplayMessages(
      rows.map(([status, ...parts], i) => ({
        id: `row-${i}`,
        role: "assistant",
        status,
        parts,
      })) as unknown as MessageOut[],
    );
    const parts = message.parts as UiPart[];
    return parts.map((part) => isConfirmed(parts, part));
  };
  const propose = (meta?: unknown): UiPart => ({
    ...call("propose_edit", "call_1"),
    ...(meta ? { callProviderMetadata: meta } : {}),
  });
  const SINGLE = { shuzi: { single_call: true } };

  it.each(["interrupted", "error"] as const)("%s：没有标记不能批准，有标记能批准", (status) => {
    expect(judge([status, propose()])).toEqual([false]);
    expect(judge([status, propose({ shuzi: { single_call: false } })])).toEqual([false]);
    expect(judge([status, propose({ other: { single_call: true } })])).toEqual([false]);
    expect(judge([status, propose(SINGLE)])).toEqual([true]);
  });
  it("标记不能代替另外两条：不是最后一次、输出不是提议的，照样不能批准", () => {
    expect(judge(["error", propose(SINGLE), call("code_get", "call_1")])[0]).toBe(false);
    expect(judge(["error", { ...propose(SINGLE), output: { queryId: "q" } }])).toEqual([false]);
  });
  it("正常收尾的不看标记", () => {
    expect(judge(["complete", propose()])).toEqual([true]);
  });
  it("一轮里几行状态不同：看这次调用所在的那一行，不看合成后的状态", () => {
    const text: UiPart = { type: "text", text: "好" };
    expect(judge(["interrupted", propose()], ["complete", text])[0]).toBe(false);
    expect(judge(["complete", propose()], ["interrupted", text])[0]).toBe(true);
    expect(judge(["interrupted", propose()], ["complete", propose()])).toEqual([false, true]);
    expect(judge(["complete", propose()], ["interrupted", propose()])).toEqual([false, false]);
  });
  it("流式得到、还没重读的卡片没有状态：不误拦；还没返回结果的不算", () => {
    const live = propose();
    expect(isConfirmed([live], live)).toBe(true);
    const waiting = { ...live, state: "input-available" };
    expect(isConfirmed([waiting], waiting)).toBe(false);
  });
});

const CHANGE = {
  summary: "记下口径",
  change: { action: "create", title: "口径", description: "", body: "含税" },
};
const KEY = memoryProposalKey("call_1", memoryProposalOf(CHANGE)!);

describe("cardPhase：分不清的只挡批准", () => {
  const args = { partState: "output-available", receipt: undefined, answered: false };
  it("没有回执：unclear；已有批准 / 拒绝 / 撤回的回执：照旧是已处理，键不变", () => {
    expect(cardPhase({ ...args, confirmed: false })).toBe("unclear");
    expect(cardPhase({ ...args, answered: true, confirmed: false })).toBe("ignored");
    for (const status of ["applied", "rejected", "undone"] as const) {
      const text = receiptText({ call: KEY, items: [{ kind: "memory", code: "口径", status }] });
      const index = buildIndex([{ role: "user", parts: [{ type: "text", text }] }]);
      const receipt = index.receipts.get(KEY);
      expect(receipt).toBeDefined();
      expect(cardPhase({ ...args, receipt, confirmed: false })).toBe("resolved");
    }
  });
});

let root: Root | undefined;
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mount(isSure: boolean) {
  const sendText = vi.fn((_text: string) => true);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const card = createElement(MemoryCard, {
    part: call("propose_memory", "call_1", CHANGE),
    answered: false,
    confirmed: isSure,
    messageId: "m1",
  });
  await act(async () =>
    root!.render(
      createElement(
        LocaleProvider,
        null,
        createElement(AssistantProvider, {
          index: buildIndex([]),
          sendText,
          sessionId: "s1",
          children: card,
        }),
      ),
    ),
  );
  return { host, sendText };
}

describe("提议卡片", () => {
  it("分不清的：没有批准键也没有拒绝键，写明原因，内容还看得到", async () => {
    const { host, sendText } = await mount(false);
    expect(host.textContent).toContain(t.unclearHint());
    expect(host.textContent).toContain("含税");
    expect(host.querySelectorAll("button")).toHaveLength(0);
    expect(sendText).not.toHaveBeenCalled();
  });
  it("确认成功的：照旧能批准", async () => {
    const { host } = await mount(true);
    const labels = [...host.querySelectorAll("button")].map((button) => button.textContent);
    expect(labels).toContain(t.approve());
    expect(host.querySelector('[data-slot="proposal-unclear"]')).toBeNull();
  });
});
