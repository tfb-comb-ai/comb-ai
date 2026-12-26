import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, api } from "./api";
import type { SemanticModelDraft } from "./contracts.gen";
import {
  draftOf,
  isConflict,
  previewKey,
  previewModel,
  previewQuery,
  restoreGate,
  rowCoverage,
  saveModel,
  shouldAdopt,
  stashDiffers,
} from "./semantic-model-code";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), request: vi.fn() },
}));

const draft: SemanticModelDraft = {
  id: "finance",
  name: "财务",
  native: { cubes: [], views: [] },
  bindings: {},
  layout: {},
};

beforeEach(() => vi.clearAllMocks());

describe("读文档里的定义", () => {
  const doc = (definition: Record<string, unknown> | null) =>
    ({ code: "finance", kind: "model", definition, files: {}, issues: [] }) as never;

  it("没写时区按 UTC 补上，写了的不动", () => {
    expect(draftOf(doc({ id: "finance", name: "财务" }))?.timezone).toBe("UTC");
    expect(draftOf(doc({ id: "finance", name: "财务", timezone: "Asia/Shanghai" }))?.timezone).toBe(
      "Asia/Shanghai",
    );
  });

  it("文件有错误时后端不给定义，编辑器据此只读展示问题", () => {
    expect(draftOf(doc(null))).toBeNull();
  });
});

describe("保存模型", () => {
  it("存进变更里的 model 资源，保存基线原样带回去", async () => {
    await saveModel("sp", "c1", draft, { "model.yaml": "sha1" });
    expect(api.put).toHaveBeenCalledWith("/spaces/sp/code/changes/c1/resources/model/finance", {
      definition: draft,
      base: { "model.yaml": "sha1" },
    });
  });

  it("只有 409 算并发冲突（要重新读取），别的错误不是", () => {
    const error = (status: number) => new ApiError("X", "m", status, null);
    expect(isConflict(error(409))).toBe(true);
    expect(isConflict(error(400))).toBe(false);
    expect(isConflict(new Error("409"))).toBe(false);
  });
});

describe("读到新文档要不要换掉草稿", () => {
  const base = { "model.yaml": "a", "cubes/o.yml": "b" };

  it("文件版本没变（包括自己刚保存的回读）不换，顺序无关", () => {
    expect(shouldAdopt(base, { "cubes/o.yml": "b", "model.yaml": "a" }, false)).toBe(false);
  });

  it("别处保存过且本地干净才换；新增、删除文件都算变了", () => {
    expect(shouldAdopt(base, { ...base, "model.yaml": "c" }, false)).toBe(true);
    expect(shouldAdopt(base, { ...base, "views/v.yml": "d" }, false)).toBe(true);
    expect(shouldAdopt(base, { "model.yaml": "a" }, false)).toBe(true);
  });

  it("有未保存的修改或正在保存时不换，保存基线留在旧版本等服务器报 409", () => {
    expect(shouldAdopt(base, { ...base, "model.yaml": "c" }, true)).toBe(false);
  });
});

describe("变更内预览", () => {
  it("预览指纹随变更和文件版本变化，和文件顺序无关", () => {
    const base = { "model.yaml": "a", "cubes/o.yml": "b" };
    expect(previewKey("c1", base)).toBe(
      previewKey("c1", { "cubes/o.yml": "b", "model.yaml": "a" }),
    );
    expect(previewKey("c1", base)).not.toBe(previewKey("c2", base));
    expect(previewKey("c1", base)).not.toBe(previewKey("c1", { ...base, "model.yaml": "x" }));
  });

  it("先编译变更里的模型，再用返回的产物查询", async () => {
    await previewModel("sp", "c 1", "finance");
    expect(api.post).toHaveBeenCalledWith("/spaces/sp/code/changes/c%201/preview/models/finance");
    const body = {
      artifact_id: "a".repeat(64),
      model_id: "finance",
      view: "revenue",
      query: { measures: ["revenue.n"] },
    };
    await previewQuery("sp", "c 1", body);
    expect(api.post).toHaveBeenLastCalledWith("/spaces/sp/code/changes/c%201/preview/query", body);
  });

  it("视图的行权限覆盖检查：同一个预览前缀、只问这一个视图，变更号 stash 也行", async () => {
    await rowCoverage("sp", "stash", "finance", "nav_overview");
    expect(api.post).toHaveBeenLastCalledWith(
      "/spaces/sp/code/changes/stash/preview/models/finance/row-coverage?view=nav_overview",
    );
  });
});

describe("restoreGate：修改历史里“恢复到这一版”能不能载入", () => {
  it("正在保存：不载入（edit 会直接忽略，不能再报“已载入”）", () => {
    expect(restoreGate({ saving: true, codeDirty: false, dirty: true })).toBe("busy");
  });
  it("代码模式里有没应用的文本：不载入（缓冲区会盖掉恢复的内容，撤销也找不回）", () => {
    expect(restoreGate({ saving: false, codeDirty: true, dirty: true })).toBe("code");
  });
  it("有没保存的修改：先确认；没有：直接载入", () => {
    expect(restoreGate({ saving: false, codeDirty: false, dirty: true })).toBe("confirm");
    expect(restoreGate({ saving: false, codeDirty: false, dirty: false })).toBe("load");
  });
});

describe("stashDiffers", () => {
  const doc = (definition: Record<string, unknown>) =>
    ({
      kind: "model",
      code: "m",
      name: "m",
      directory: "m",
      definition,
      files: {},
      issues: [],
    }) as never;

  it("刚由数据工厂新建、文档就是按暂存拼的：不问（最小定义没写时区）", () => {
    const minimal = {
      id: "m",
      name: "新模型",
      space_id: "s",
      native: { cubes: [], views: [] },
      bindings: {},
    };
    expect(stashDiffers(minimal, doc(minimal))).toBe(false);
  });

  it("键的先后不同不算不一样", () => {
    const a = { id: "m", name: "x", native: { views: [], cubes: [] }, timezone: "UTC" };
    const b = { timezone: "UTC", native: { cubes: [], views: [] }, name: "x", id: "m" };
    expect(stashDiffers(a, doc(b))).toBe(false);
  });

  it("真的不一样（多了一张表）照旧要问", () => {
    const live = { id: "m", name: "x", native: { cubes: [], views: [] } };
    const stashed = { id: "m", name: "x", native: { cubes: [{ name: "orders" }], views: [] } };
    expect(stashDiffers(stashed, doc(live))).toBe(true);
  });
});
