// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AssistantProvider } from "@/components/assistant/assistant-context";
import { MessageParts } from "@/components/assistant/message-parts";
import { LocaleProvider } from "@/i18n/provider";
import type { MessageOut } from "@/lib/assistant.gen";
import { toDisplayMessages } from "@/lib/assistant/branches";
import { buildIndex } from "@/lib/assistant/charts";
import { t } from "@/lib/assistant/edit-text";
import { parseReceipt } from "@/lib/assistant/receipt";
import type { UiPart } from "@/lib/assistant/tool-groups";
import type * as OfficeApply from "@/lib/office/ai/apply";
import { ait } from "@/lib/office/ai/text";

const calls = vi.hoisted(() => ({ execution: vi.fn() }));
vi.mock("@/lib/office/ai/apply", async (original) => ({
  ...(await original<object>()),
  serverExecution: calls.execution,
  evaluate: () => new Promise(() => {}),
}));
vi.mock("@/components/space-provider", () => ({
  useSpace: () => ({ current: undefined, spaces: [] }),
}));

vi.mock("@/lightdash/adapter", () => ({ prefetchInlineChart: vi.fn(), modelsChanged: vi.fn() }));
vi.mock("@/components/ai-elements/message", () => ({
  MessageContent: ({ children }: { children: unknown }) => children,
  MessageResponse: () => null,
}));
vi.mock("@/components/assistant/code-block", () => ({ AssistantCode: () => null }));
vi.mock("@/components/assistant/artifact-card", () => ({ ArtifactCard: () => null }));
vi.mock("@/components/assistant/attachments", () => ({ MessageAttachments: () => null }));
vi.mock("@/components/assistant/convert-table", () => ({ ConvertTableBars: () => null }));
vi.mock("@/components/assistant/deck-card", () => ({ DeckCard: () => null }));
vi.mock("@/components/assistant/chart-card", () => ({ ChartCard: () => null }));
vi.mock("@/components/assistant/query-table-card", () => ({ QueryTableCard: () => null }));
vi.mock("@/components/assistant/component-card", () => ({ ComponentCard: () => null }));
vi.mock("@/components/code/apply-dialog", () => ({ ApplyDialog: () => null }));

let root: Root | undefined;
let client: QueryClient;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  calls.execution.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  client.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});


async function show(status: MessageOut["status"], ...parts: UiPart[]) {
  const [message] = toDisplayMessages([
    { id: "row-0", role: "assistant", status, parts },
  ] as unknown as MessageOut[]);
  const sendText = vi.fn((_text: string) => true);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const body = createElement(MessageParts, {
    role: "assistant",
    messageId: message.id,
    parts: message.parts as UiPart[],
    streaming: false,
  });
  await act(async () =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          LocaleProvider,
          null,
          createElement(AssistantProvider, {
            index: buildIndex([]),
            sendText,
            sessionId: "s1",
            spaceId: "sp1",
            children: body,
          }),
        ),
      ),
    ),
  );
  const cards = (slot: string) => [...host.querySelectorAll<HTMLElement>(`[data-slot="${slot}"]`)];
  return { host, sendText, cards };
}
const settle = (check: () => void) =>
  vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    check();
  });

const SINGLE = { callProviderMetadata: { shuzi: { single_call: true } } };
const edit: UiPart = {
  type: "tool-propose_edit",
  toolCallId: "call_1",
  state: "output-available",
  input: {
    summary: "改名称",
    edits: [
      {
        kind: "model",
        code: "sales",
        base: { "model.yaml": "b1" },
        ops: [{ op: "replace", path: "/name", value: "销售" }],
      },
    ],
  },
  output: { proposed: true },
};

describe("propose_edit：从接口的行到卡片", () => {
  const labels = (host: HTMLElement) =>
    [...host.querySelectorAll("button")].map((button) => button.textContent);

  it.each(["interrupted", "error"] as const)("%s、没有标记：没有批准键", async (status) => {
    const { host, cards } = await show(status, edit);
    expect(cards("proposal-card").map((card) => card.dataset.phase)).toEqual(["unclear"]);
    expect(host.textContent).toContain(t.unclearHint());
    expect(labels(host)).not.toContain(t.approve());
    expect(labels(host)).not.toContain(t.reject());
  });
  it("正常收尾，或中途结束但有标记：有批准键", async () => {
    const whole = await show("complete", edit);
    expect(labels(whole.host)).toContain(t.approve());
    await act(async () => root!.unmount());
    const marked = await show("interrupted", { ...edit, ...SINGLE });
    expect(labels(marked.host)).toContain(t.approve());
  });
});

const office = (): UiPart => ({
  type: "tool-office_propose",
  toolCallId: "call_1",
  state: "output-available",
  input: { summary: "改标题" },
  output: {
    proposed: true,
    artifact_id: "f1",
    base_version: 2,
    format: "docx",
    changes: [{ command: "text.replace", params: { find: "旧", replace: "新" } }],
  },
});

describe("分不清的 Office 提议：先看服务端有没有执行过", () => {
  it("执行过：显示已处理，补发“已应用”的回执", async () => {
    calls.execution.mockResolvedValue({ status: "applied", version: 3 });
    const { sendText, cards } = await show("interrupted", office());
    await settle(() => expect(sendText).toHaveBeenCalledTimes(1));
    expect(parseReceipt(sendText.mock.calls[0][0])?.items).toMatchObject([
      { kind: "office", status: "applied", version: 3 },
    ]);
    expect(cards("office-card")[0].dataset.phase).toBe("resolved");
  });
  it("从旧版本认出来的“已应用”没有读回：照常显示，回执只发一条、不带读回", async () => {
    calls.execution.mockResolvedValue({
      status: "applied",
      version: 3,
      latest_version: 3,
      message: "",
      readback: "",
      problems: [],
      refreshable: [],
      lost: [],
      warnings: [],
    });
    const { host, sendText, cards } = await show("interrupted", office());
    await settle(() => expect(sendText).toHaveBeenCalledTimes(1));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(sendText).toHaveBeenCalledTimes(1);
    const [item] = parseReceipt(sendText.mock.calls[0][0])!.items;
    expect(item).toMatchObject({ status: "applied", version: 3 });
    expect(item).not.toHaveProperty("readback");
    expect(cards("office-card")[0].dataset.status).toBe("applied");
    expect(host.textContent).toContain(ait.savedVersion(3));
    expect(cards("office-readback")).toHaveLength(0);
    expect(cards("office-issues")).toHaveLength(0);
  });

  it.each([
    [404, "NOT_FOUND"],
    [409, "OFFICE_EXEC_UNKNOWN"],
    [503, "DATABASE_UNAVAILABLE"],
  ])("接口回 %i %s", async (status, code) => {
    const real = await vi.importActual<typeof OfficeApply>("@/lib/office/ai/apply");
    calls.execution.mockImplementation(real.serverExecution);
    vi.stubGlobal(
      "fetch",
      async () => new Response(JSON.stringify({ error: { code, message: "x" } }), { status }),
    );
    const { host, sendText } = await show("interrupted", office());
    const [shown, hidden] =
      status === 404
        ? [t.unclearHint(), ait.recordUnknown()]
        : [ait.recordUnknown(), t.unclearHint()];
    await settle(() => expect(host.textContent).toContain(shown));
    expect(host.textContent).not.toContain(hidden);
    expect(sendText).not.toHaveBeenCalled();
  });
  it("先查到执行中、再查就出错：改成没查到，不一直转圈", async () => {
    calls.execution
      .mockResolvedValueOnce({ status: "running" })
      .mockRejectedValue(new Error("说不准"));
    const { host, sendText } = await show("interrupted", office());
    await settle(() => expect(host.textContent).toContain(t.applying()));
    await act(async () => client.refetchQueries({ queryKey: ["assistant", "office-exec"] }));
    await settle(() => expect(host.textContent).toContain(ait.recordUnknown()));
    expect(host.textContent).not.toContain(t.unclearHint());
    expect(sendText).not.toHaveBeenCalled();
  });
  it("断网时查询没发出去：也是没查到，不叫用户重新提议", async () => {
    onlineManager.setOnline(false);
    try {
      const { host, sendText } = await show("interrupted", office());
      expect(calls.execution).not.toHaveBeenCalled();
      expect(host.textContent).toContain(ait.recordUnknown());
      expect(host.textContent).not.toContain(t.unclearHint());
      expect(sendText).not.toHaveBeenCalled();
    } finally {
      onlineManager.setOnline(true);
    }
  });
  it("没执行过：写明无法批准，不发消息", async () => {
    calls.execution.mockResolvedValue(null);
    const { host, sendText } = await show("interrupted", office());
    await settle(() => expect(host.textContent).toContain(t.unclearHint()));
    expect(sendText).not.toHaveBeenCalled();
  });
  it("还没查到、查不到：都不叫用户重新提议", async () => {
    let fail = (_error: Error) => {};
    calls.execution.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
    const { host, sendText } = await show("interrupted", office());
    expect(host.textContent).toContain(ait.checkingRecord());
    expect(host.textContent).not.toContain(t.unclearHint());
    await act(async () => fail(new Error("网络断了")));
    await settle(() => expect(host.textContent).toContain(ait.recordUnknown()));
    expect(host.textContent).not.toContain(t.unclearHint());
    expect(sendText).not.toHaveBeenCalled();
  });
  it("同编号的两张（内容也一样，旧存档就是这样）：执行记录只算在后一张头上，回执只发一条", async () => {
    calls.execution.mockResolvedValue({ status: "applied", version: 3 });
    const { sendText, cards } = await show("complete", office(), office());
    await settle(() => expect(sendText).toHaveBeenCalledTimes(1));
    expect(calls.execution).toHaveBeenCalledTimes(1);
    expect(cards("office-card").map((card) => card.dataset.phase)).toEqual(["unclear", "resolved"]);
  });
});
