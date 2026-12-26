// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useWorkspace, type Workspace } from "@/components/assistant/assistant-workspace";
import type { SessionDetail } from "@/lib/assistant.gen";

const { reload, switchHead, carry } = vi.hoisted(() => ({
  reload: vi.fn(),
  switchHead: vi.fn(),
  carry: vi.fn(),
}));
vi.mock("@/components/assistant/assistant-chat", () => ({ AssistantChat: () => null }));
vi.mock("@/lib/assistant/hooks", () => ({
  assistantSessions: { reload, switchHead, carry },
  useSession: () => ({ isPending: false, data: undefined }),
  useMarkSeen: () => {},
  useRefreshSessions: () => () => undefined,
}));

let root: Root | undefined;
let ws: Workspace;

const gate = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};
const detail = (id: string, text: string): SessionDetail =>
  ({
    session: { id, generating: false },
    messages: [{ id: `${id}-user`, role: "user", parts: [{ type: "text", text }], siblings: [] }],
  }) as unknown as SessionDetail;

async function render() {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  function Probe() {
    ws = useWorkspace({ id: "A", nonce: 1 });
    return null;
  }
  await act(async () => root!.render(createElement(Probe)));
}

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("助手工作区的异步结果只更新原来的目标", () => {
  it("分支回答停止后的队列转交新视图仍保持暂停", async () => {
    reload.mockResolvedValueOnce(detail("A", "停止的部分回答"));
    await render();
    await act(async () => ws.reloadBranch([{ text: "等待手动继续", attachments: [] }], true));
    expect(ws.carry).toEqual([{ text: "等待手动继续", attachments: [] }]);
    expect(ws.carryPaused).toBe(true);
    await act(async () => ws.startNew());
    expect(ws.carryPaused).toBe(false);
  });
  it("A 的延迟历史不能覆盖已经选中的 B，也不携带 A 的队列", async () => {
    const pending = gate<SessionDetail>();
    reload.mockReturnValueOnce(pending.promise);
    await render();
    let done!: Promise<void>;
    await act(async () => {
      done = ws.reloadBranch([{ text: "只属于 A 的排队问题", attachments: [] }]);
      ws.select("B");
    });
    const key = ws.open.key;
    await act(async () => {
      pending.resolve(detail("A", "旧的 A 历史"));
      await done;
    });
    expect(ws.open).toMatchObject({ sessionId: "B", key });
    expect(ws.initial).toEqual([]);
    expect(ws.carry).toEqual([]);
  });

  it("旧视图的 reload 回调在切会话后不能再发请求", async () => {
    await render();
    const oldReload = ws.reloadBranch;
    await act(async () => ws.select("B"));
    await act(async () => oldReload([{ text: "旧问题", attachments: [] }]));
    expect(reload).not.toHaveBeenCalled();
    expect(ws.open.sessionId).toBe("B");
  });

  it("切换分支的延迟响应不能覆盖新对话", async () => {
    const pending = gate<SessionDetail>();
    switchHead.mockReturnValueOnce(pending.promise);
    await render();
    let done!: Promise<void>;
    await act(async () => {
      done = ws.switchBranch("A-other-version");
      ws.startNew();
    });
    const key = ws.open.key;
    await act(async () => {
      pending.resolve(detail("A", "A 的另一个分支"));
      await done;
    });
    expect(ws.open).toEqual({ key, sessionId: null, fresh: true });
    expect(ws.initial).toEqual([]);
  });

  it("旧视图迟到的首次创建回调不能覆盖用户刚打开的新对话", async () => {
    await render();
    await act(async () => ws.startNew());
    const oldCreated = ws.created;
    await act(async () => ws.startNew());
    await act(async () => oldCreated("late-created-session"));
    expect(ws.open.sessionId).toBeNull();
  });

  it("新分支不能再次发送上次重挂携带但已经消费的队列", async () => {
    reload.mockResolvedValueOnce(detail("A", "A 的回答"));
    switchHead.mockResolvedValueOnce(detail("A", "A 的另一个分支"));
    await render();
    await act(async () => ws.reloadBranch([{ text: "只需要转交一次", attachments: [] }]));
    expect(ws.carry).toEqual([{ text: "只需要转交一次", attachments: [] }]);
    await act(async () => ws.switchBranch("A-other-version"));
    expect(ws.carry).toEqual([]);
  });

  it("重新打开同一会话后也拒绝上一视图的迟到响应", async () => {
    const pending = gate<SessionDetail>();
    reload.mockReturnValueOnce(pending.promise);
    await render();
    let done!: Promise<void>;
    await act(async () => {
      done = ws.reloadBranch([{ text: "晚到问题", attachments: [] }]);
      ws.select("A");
    });
    const key = ws.open.key;
    await act(async () => {
      pending.resolve(detail("A", "晚到历史"));
      await done;
    });
    expect(ws.open).toMatchObject({ sessionId: "A", key });
    expect(ws.initial).toEqual([]);
    expect(ws.carry).toEqual([]);
  });

  it("切了分支才问要不要带上要点；带上时 from 是离开的那一条、to 是切到的叶子；换会话就不再问", async () => {
    await render();
    switchHead.mockResolvedValueOnce(detail("A", "另一个版本"));
    await act(async () => ws.switchBranch("A-other", "A-left"));
    expect(ws.carryOffer).toBe(true);
    carry.mockResolvedValueOnce(detail("A", "带上了要点"));
    await act(async () => ws.acceptCarry(null));
    expect(carry).toHaveBeenCalledWith("A", "A-left", "A-user", null);
    expect(ws.carryOffer).toBe(false);
    switchHead.mockResolvedValueOnce(detail("A", "再切一次"));
    await act(async () => ws.switchBranch("A-other", "A-left"));
    await act(async () => ws.select("B"));
    expect(ws.carryOffer).toBe(false);
  });
});
