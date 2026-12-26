import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ProposedEdit } from "./apply-proposal";
import {
  autoExempt,
  proposalReadiness,
  readAutoApply,
  shouldAutoApply,
  writeAutoApply,
} from "./auto-apply";

const store = new Map<string, string>();
const fake = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

beforeEach(() => {
  store.clear();
  vi.stubGlobal("window", { localStorage: fake, addEventListener: () => undefined });
});

describe("自动执行的浏览器设置", () => {
  it("默认关；写了就记住；写 false 就关", () => {
    expect(readAutoApply()).toBe(false);
    writeAutoApply(true);
    expect(readAutoApply()).toBe(true);
    writeAutoApply(false);
    expect(readAutoApply()).toBe(false);
  });

  it("存储不可用 / 里面是别的东西：当作关，不抛", () => {
    store.set("assistant.autoapply.v1", "maybe");
    expect(readAutoApply()).toBe(false);
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("denied");
        },
        setItem: () => {
          throw new Error("denied");
        },
      },
      addEventListener: () => undefined,
    });
    expect(readAutoApply()).toBe(false);
    expect(() => writeAutoApply(true)).not.toThrow();
  });
});

describe("shouldAutoApply：什么时候替用户批准", () => {
  const base = {
    enabled: true,
    allowed: true,
    phase: "pending" as const,
    arrivedLive: true,
    stale: false,
    ready: true,
    canAct: true,
  };
  it("条件都满足才批", () => {
    expect(shouldAutoApply(base)).toBe(true);
  });
  it.each([
    ["用户没打开自动执行", { enabled: false }],
    ["管理员没允许（租户开关关了）", { allowed: false }],
    ["不是等批准的阶段（已处理 / 已略过 / 还在拟定）", { phase: "resolved" as const }],
    ["分不清有没有成功的旧提议", { phase: "unclear" as const }],
    ["不是刚到达的：重新打开旧对话里没处理的提议不自动批", { arrivedLive: false }],
    ["基线已经过期（助手读完之后资源被改过）", { stale: true }],
    ["现状还没读到：不知道有没有过期，不批", { ready: false }],
    ["现在批不了（对话正忙 / 没有空间 / 没有会话）", { canAct: false }],
  ])("%s → 不批", (_name, over) => {
    expect(shouldAutoApply({ ...base, ...over })).toBe(false);
  });
});

describe("proposalReadiness：现状读到了没有、过期没有（新建项没有现状）", () => {
  const create: ProposedEdit = { kind: "dataset", code: "a", create: { name: "a" } };
  const change: ProposedEdit = { kind: "dataset", code: "b", base: { "x.yaml": "a" }, ops: [] };

  it("全是新建：不需要读现状，立刻 ready，永远不过期", () => {
    expect(proposalReadiness([create, create], [undefined, undefined])).toEqual({
      ready: true,
      stale: false,
    });
  });

  it("新建和修改混着：修改的现状没读到之前不 ready，新建的不拖后腿", () => {
    expect(proposalReadiness([create, change], [undefined, undefined]).ready).toBe(false);
    expect(proposalReadiness([create, change], [undefined, { fresh: true }])).toEqual({
      ready: true,
      stale: false,
    });
  });

  it("修改的基线对不上（fresh 为假）：stale，自动执行据此不批", () => {
    expect(proposalReadiness([create, change], [undefined, { fresh: false }])).toEqual({
      ready: true,
      stale: true,
    });
  });

  it("没有任何项不算 ready（流式过程中的空提议）", () => {
    expect(proposalReadiness([], []).ready).toBe(false);
  });
});

describe("报表来源项的就绪与例外（计划 4）", () => {
  const chart: ProposedEdit = { kind: "chart", code: "图", chart_id: "c1" };
  const dataapp: ProposedEdit = { kind: "dataapp", code: "页", artifact_id: "a1" };
  const addTiles: ProposedEdit = {
    kind: "dashboard",
    code: "看板",
    base: { "dashboard.yaml": "a" },
    tiles: [{ chart: "图" }],
  };
  const done = { warnings: [] };

  it("来源项要等预览编译出结果（成功或失败都算）才就绪；没有基线的不需要读现状", () => {
    expect(proposalReadiness([chart], [undefined], [undefined]).ready).toBe(false);
    expect(proposalReadiness([chart], [undefined], [done]).ready).toBe(true);
    expect(proposalReadiness([chart], [undefined], ["error"]).ready).toBe(true);
  });

  it("往已有看板加图块带基线：还要读到现状；基线对不上就是 stale", () => {
    expect(proposalReadiness([addTiles], [undefined], [done]).ready).toBe(false);
    expect(proposalReadiness([addTiles], [{ fresh: true }], [done])).toEqual({
      ready: true,
      stale: false,
    });
    expect(proposalReadiness([addTiles], [{ fresh: false }], [done]).stale).toBe(true);
  });

  it("autoExempt：数据应用、丢了筛选、预览编译失败的提议不自动执行", () => {
    expect(autoExempt([chart], [done])).toBe(false);
    expect(autoExempt([addTiles], [{ warnings: [{ kind: "dashboardFilters", count: 2 }] }])).toBe(
      false,
    );
    expect(autoExempt([dataapp], [done])).toBe(true);
    expect(autoExempt([chart], [{ warnings: [{ kind: "dropped", count: 1 }] }])).toBe(true);
    expect(autoExempt([chart], ["error"])).toBe(true);
    expect(autoExempt([chart, dataapp], [done, done])).toBe(true);
  });
});

describe("shouldAutoApply：exempt 的提议不自动批准", () => {
  const ok = {
    enabled: true,
    allowed: true,
    phase: "pending" as const,
    arrivedLive: true,
    stale: false,
    ready: true,
    canAct: true,
  };
  it("其余条件都满足，exempt 就是不批；没给 exempt 照旧批（老调用方不受影响）", () => {
    expect(shouldAutoApply(ok)).toBe(true);
    expect(shouldAutoApply({ ...ok, exempt: false })).toBe(true);
    expect(shouldAutoApply({ ...ok, exempt: true })).toBe(false);
  });
});
