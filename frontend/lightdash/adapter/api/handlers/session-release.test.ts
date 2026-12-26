import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublishedSemanticModel, SpaceSummary } from "@/lib/contracts.gen";
import { MODEL } from "../../cube/model.test.fixture";
import { modelsChanged } from "../../models-changed";
import type { Backend } from "../backend";
import { createSession, PUBLISHED_TTL_MS } from "./session";

const NAME = "valuation__asset_view";


function released(): PublishedSemanticModel {
  const model = structuredClone(MODEL);
  model.artifact_id = "art2";
  model.release_id = "rel2";
  model.members[0].dimensions.push({
    ...model.members[0].dimensions[0],
    name: "region",
    label: "区域",
  });
  return model;
}

function setup() {
  let current = structuredClone(MODEL);
  const calls: string[] = [];
  const backend: Backend = {
    async get<T>(path: string): Promise<T> {
      calls.push(path.split("?")[0]);
      return (path === "/semantic-models/published" ? [current] : current) as T;
    },
    async send<T>(): Promise<T> {
      throw new Error("读字段不能写后端");
    },
  };
  const session = createSession(backend, () => ({
    space: { id: "s1" } as SpaceSummary,
    userId: "u1",
  }));
  const fields = async () => [...(await session.explore(NAME)).fields.keys()].join(",");
  return { session, calls, fields, publish: () => (current = released()) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("模型发布新版本后报表会话重读字段", () => {
  it("上线通知之后，打开着的会话读到新加的维度", async () => {
    const { fields, publish } = setup();
    expect(await fields()).not.toContain("region");
    publish();
    modelsChanged();
    expect(await fields()).toContain("region");
  });

  it("没有通知（别的页签、别人发布）：清单过期后再打开也读到新字段", async () => {
    vi.useFakeTimers();
    const { fields, publish } = setup();
    expect(await fields()).not.toContain("region");
    publish();
    vi.advanceTimersByTime(PUBLISHED_TTL_MS + 1);
    expect(await fields()).toContain("region");
  });

  it("清单过期但模型没变：不重读字段（按产物编号缓存）", async () => {
    vi.useFakeTimers();
    const { session, calls } = setup();
    const first = await session.explore(NAME);
    vi.advanceTimersByTime(PUBLISHED_TTL_MS + 1);
    expect(await session.explore(NAME)).toBe(first);
    expect(calls).toEqual(["/semantic-models/published", "/schema", "/semantic-models/published"]);
  });
});
