import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CodeResourceDocument, WorkflowSummary } from "./contracts.gen";
import { api } from "./api";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: { ...actual.api, get: vi.fn() } };
});
vi.mock("./code-change", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./code-change")>()),
  fetchResource: vi.fn(),
  saveResource: vi.fn(),
  deleteResource: vi.fn(),
}));

import { deleteResource, fetchResource, saveResource, type CurrentChange } from "./code-change";
import { createWorkflow, deleteWorkflow, renameWorkflow } from "./workflow-code";

const change = (current: { id: string; title: string } | null = { id: "c1", title: "改流程" }) =>
  ({
    spaceId: "sp",
    current,
    create: vi.fn(async (title: string) => ({ id: "c-new", title })),
    refresh: vi.fn(async () => {}),
  }) as unknown as CurrentChange;

const legacy: WorkflowSummary = {
  id: "daily_pull",
  name: "每日取数",
  description: "给财务",
  schedule: "0 3 * * *",
  error_handlers: [{ channel: "feishu", name: "群", url: "https://x" }],
  enabled: false,
  updated_at: "2026-10-01T00:00:00Z",
};
const spec = { nodes: [], edges: [] };

beforeEach(() => vi.resetAllMocks());

describe("工作流经变更写入", () => {
  it("新建存一份只有开始、结束的定义，没有变更就自动新建", async () => {
    const c = change(null);
    expect(await createWorkflow(c, "daily_pull", "每日取数")).toBe("修改 每日取数");
    const [, into, kind, code, body] = vi.mocked(saveResource).mock.calls[0];
    expect([into, kind, code, body.base]).toEqual(["c-new", "workflow", "daily_pull", {}]);
    const nodes = (body.definition.spec as { nodes: { kind: string }[] }).nodes;
    expect(nodes.map((n) => n.kind)).toEqual(["start", "end"]);
  });

  it("老工作流改名：以线上的图和元数据纳入仓库，定时、异常处理不丢", async () => {
    vi.mocked(fetchResource).mockResolvedValue(null);
    vi.mocked(api.get).mockResolvedValue(spec);
    await renameWorkflow(change(), legacy, "每日取数 v2");
    expect(api.get).toHaveBeenCalledWith("/flows/daily_pull/draft");
    const body = vi.mocked(saveResource).mock.calls[0][4];
    expect(body.base).toEqual({});
    expect(body.definition).toEqual({
      name: "每日取数 v2",
      description: "给财务",
      schedule: "0 3 * * *",
      error_handlers: legacy.error_handlers,
      lane: "",
      timeout_seconds: 0,
      spec,
    });
  });

  it("仓库里的改名只动 name，带着读到的基线存回", async () => {
    const definition = { name: "旧", lane: "apm", timeout_seconds: 600, spec };
    vi.mocked(fetchResource).mockResolvedValue({
      files: { "workflow.yaml": "sha-1" },
      definition,
    } as unknown as CodeResourceDocument);
    await renameWorkflow(change(), { id: "daily_pull", name: "旧" }, "新");
    expect(api.get).not.toHaveBeenCalled();
    const body = vi.mocked(saveResource).mock.calls[0][4];
    expect(body).toEqual({
      definition: { ...definition, name: "新" },
      base: { "workflow.yaml": "sha-1" },
    });
  });

  it("删除带基线；变更里找不到就报错，不去删线上", async () => {
    vi.mocked(fetchResource).mockResolvedValueOnce({
      files: { "workflow.yaml": "sha-1" },
    } as unknown as CodeResourceDocument);
    await deleteWorkflow(change(), legacy);
    expect(deleteResource).toHaveBeenCalledWith("sp", "c1", "workflow", "daily_pull", {
      "workflow.yaml": "sha-1",
    });
    vi.mocked(fetchResource).mockResolvedValueOnce(null);
    await expect(deleteWorkflow(change(), legacy)).rejects.toThrow();
  });
});
