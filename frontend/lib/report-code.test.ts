import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CodeResource, CodeResourceDocument, ReportDocument } from "./contracts.gen";
import { api } from "./api";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: { ...actual.api, put: vi.fn(), post: vi.fn() } };
});
vi.mock("./code-change", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./code-change")>()),
  fetchResource: vi.fn(),
  saveResource: vi.fn(),
  deleteResource: vi.fn(),
}));

import {
  deleteResource,
  fetchResource,
  reportId,
  saveResource,
  type CurrentChange,
} from "./code-change";
import {
  copyReport,
  createReport,
  dataappDefinition,
  deleteReport,
  folderPath,
  isCodeReport,
  isExploreKind,
  renameReport,
  restoreReport,
  saveDataApp,
} from "./report-code";

const resource = (patch: Partial<CodeResource> = {}): CodeResource => ({
  kind: "chart",
  code: "monthly",
  directory: "monthly",
  name: "月度",
  errors: 0,
  warnings: 0,
  ...patch,
});
const document = (patch: Partial<CodeResourceDocument> = {}): CodeResourceDocument => ({
  kind: "chart",
  code: "monthly",
  directory: "monthly",
  name: "月度",
  files: { "chart.yaml": "blob-1" },
  definition: { kind: "chart", binding: { view_name: "sales" }, config: {} },
  issues: [],
  ...patch,
});
const change = (current: { id: string; title: string } | null = { id: "c1", title: "改图表" }) => {
  const create = vi.fn(async (title: string) => ({ id: "c-new", title }));
  const refresh = vi.fn(async () => {});
  return { spaceId: "sp", current, create, refresh } as unknown as CurrentChange & {
    create: typeof create;
    refresh: typeof refresh;
  };
};

beforeEach(() => {
  vi.resetAllMocks();

  vi.mocked(api.post).mockImplementation(async (path, body) => {
    expect(path).toBe("/codes");
    const { kind, space_id } = body as { kind: string; space_id: string };
    expect(space_id).toBe("sp");
    return { codes: [`${kind}_k3f9`] };
  });
});

describe("报表编码", () => {
  it("报表都由仓库管理（阶段 3a 起含明细报表），文件夹不是", () => {
    expect(["chart", "dashboard", "dataapp", "graphic", "perspective"].every(isCodeReport)).toBe(
      true,
    );
    expect(isCodeReport("folder")).toBe(false);
    expect(["graphic", "perspective"].every(isExploreKind)).toBe(true);
    expect(["chart", "dataapp"].some(isExploreKind)).toBe(false);
  });
});

describe("新建", () => {
  it("没有当前变更就新建一个，数据应用存成 dataapp 定义，新资源基线为空", async () => {
    const c = change(null);
    vi.mocked(saveResource).mockResolvedValue(document());
    const created = await createReport(c, "dataapp", "销售 看板", "<h1>hi</h1>");
    expect(c.create).toHaveBeenCalledWith("修改 销售 看板");
    expect(saveResource).toHaveBeenCalledWith("sp", "c-new", "dataapp", "dataapp_k3f9", {
      definition: dataappDefinition("<h1>hi</h1>"),
      base: {},
      name: "销售 看板",
      directory: "dataapp_k3f9",
    });
    expect(c.refresh).toHaveBeenCalled();
    expect(created).toEqual({
      id: await reportId("sp", "dataapp", "dataapp_k3f9"),
      title: "修改 销售 看板",
    });
  });

  it("明细报表建出来还没选数据源：只写一份清单文件，不存定义", async () => {
    const c = change();
    const created = await createReport(c, "perspective", '销售: "明细"');
    expect(saveResource).not.toHaveBeenCalled();
    expect(api.put).toHaveBeenCalledWith(expect.stringContaining("/changes/c1/files"), {
      path: "perspective_k3f9/perspective.yaml",
      content: 'name: "销售: \\"明细\\""\n',
      expected_blob: null,
    });
    expect(created.id).toBe(await reportId("sp", "perspective", "perspective_k3f9"));
  });

  it("已下线的 graphic 工具拒绝新建和另存副本", async () => {
    const c = change();
    const source: ReportDocument = {
      kind: "graphic",
      binding: { kind: "dataset", dataset_id: "ta_1", version: null },
      config: [{ name: "图" }],
    };
    await expect(createReport(c, "graphic", "旧图")).rejects.toThrow(/已下线/);
    await expect(copyReport(c, "graphic", "旧图副本", source)).rejects.toThrow(/已下线/);
  });

  it("另存副本：源内容作为新资源存进变更", async () => {
    const c = change();
    const source: ReportDocument = {
      kind: "perspective",
      binding: { kind: "dataset", dataset_id: "ta_1", version: null },
      config: { plugin: "Datagrid" },
    };
    await copyReport(c, "perspective", "明细", source);
    expect(saveResource).toHaveBeenCalledWith("sp", "c1", "perspective", "perspective_k3f9", {
      definition: source,
      base: {},
      name: "明细",
      directory: "perspective_k3f9",
    });
  });

  it("建在当前所在的文件夹：资源目录放进文件夹对应的仓库路径，部署后就在那个文件夹", async () => {
    vi.mocked(saveResource).mockResolvedValue(document());
    await createReport(change(), "dashboard", "月报", "", "销售/月度");
    expect(vi.mocked(saveResource).mock.calls[0][4]).toMatchObject({
      directory: "销售/月度/dashboard_k3f9",
    });
    await createReport(change(), "perspective", "明细", "", "销售");
    expect(api.put).toHaveBeenCalledWith(expect.stringContaining("/files"), {
      path: "销售/perspective_k3f9/perspective.yaml",
      content: 'name: "明细"\n',
      expected_blob: null,
    });
  });

  it("文件夹链 → 仓库目录：从根往下拼文件夹名，根目录是空串", () => {
    const folders = [
      { id: "a", name: "销售", parent_id: null },
      { id: "b", name: "月度", parent_id: "a" },
    ];
    expect(folderPath(folders, "b")).toBe("销售/月度");
    expect(folderPath(folders, "a")).toBe("销售");
    expect(folderPath(folders, null)).toBe("");
  });

  it("看板建出来是空的", async () => {
    vi.mocked(saveResource).mockResolvedValue(document());
    await createReport(change(), "dashboard", "运营");
    expect(vi.mocked(saveResource).mock.calls[0][4]).toMatchObject({
      definition: { kind: "dashboard", binding: null, config: { tiles: [] } },
      base: {},
    });
  });
});

describe("恢复到这一版（G3）", () => {
  it("用那一版的定义、现在的基线照常保存（这里是存进草稿）", async () => {
    const now = document({ files: { "chart.yaml": "blob-now" } });
    const old = document({ name: "旧名字", definition: { kind: "chart", old: true } as never });
    vi.mocked(fetchResource).mockResolvedValue(now);
    vi.mocked(saveResource).mockResolvedValue(old);
    const c = change();
    expect(await restoreReport(c, resource(), old)).toBe("改图表");
    expect(saveResource).toHaveBeenCalledWith("sp", "c1", "chart", "monthly", {
      definition: old.definition,
      base: { "chart.yaml": "blob-now" },
      name: "旧名字",
    });
  });
  it("那一版读不出定义就不保存", async () => {
    await expect(
      restoreReport(change(), resource(), document({ definition: null })),
    ).rejects.toThrow("完整定义");
    expect(saveResource).not.toHaveBeenCalled();
  });
});

describe("改名", () => {
  it("重新读一遍变更里最新的资源，用它的基线和定义、新名字保存", async () => {
    const latest = document({ files: { "chart.yaml": "blob-2" } });
    vi.mocked(fetchResource).mockResolvedValue(latest);
    vi.mocked(saveResource).mockResolvedValue(latest);
    const c = change();
    expect(await renameReport(c, resource(), "月报")).toBe("改图表");
    expect(fetchResource).toHaveBeenCalledWith("sp", "c1", "chart", "monthly");
    expect(saveResource).toHaveBeenCalledWith("sp", "c1", "chart", "monthly", {
      definition: latest.definition,
      base: { "chart.yaml": "blob-2" },
      name: "月报",
    });
    expect(c.refresh).toHaveBeenCalled();
  });

  it("读不出完整定义（模型没部署）就不保存，免得把空定义写进仓库", async () => {
    vi.mocked(fetchResource).mockResolvedValue(document({ definition: null }));
    await expect(renameReport(change(), resource(), "月报")).rejects.toThrow("完整定义");
    expect(saveResource).not.toHaveBeenCalled();
  });

  it("资源已经不在了", async () => {
    vi.mocked(fetchResource).mockResolvedValue(null);
    await expect(renameReport(change(), resource(), "月报")).rejects.toThrow("不在代码仓库");
    expect(saveResource).not.toHaveBeenCalled();
  });
});

describe("删除", () => {
  it("把读到的 files 原样作基线带回去", async () => {
    vi.mocked(fetchResource).mockResolvedValue(
      document({ files: { "dataapp.yaml": "b1", "index.html": "b2" }, kind: "dataapp" }),
    );
    const c = change();
    await deleteReport(c, resource({ kind: "dataapp", code: "app" }));
    expect(deleteResource).toHaveBeenCalledWith("sp", "c1", "dataapp", "app", {
      "dataapp.yaml": "b1",
      "index.html": "b2",
    });
    expect(c.refresh).toHaveBeenCalled();
  });

  it("资源已经不在了就不发删除", async () => {
    vi.mocked(fetchResource).mockResolvedValue(null);
    await expect(deleteReport(change(), resource())).rejects.toThrow();
    expect(deleteResource).not.toHaveBeenCalled();
  });
});

describe("数据应用换 HTML", () => {
  it("基线和显示名取自读到的那份，译文原样带回", async () => {
    const read = document({
      kind: "dataapp",
      code: "app",
      name: "销售",
      files: { "dataapp.yaml": "b1", "index.html": "b2" },
      definition: { kind: "dataapp", localizations: { en: { name: "Sales" } } },
    });
    vi.mocked(saveResource).mockResolvedValue(read);
    await saveDataApp(change(), read, "<h1>new</h1>");
    expect(saveResource).toHaveBeenCalledWith("sp", "c1", "dataapp", "app", {
      definition: {
        kind: "dataapp",
        binding: null,
        config: { html: "<h1>new</h1>" },
        localizations: { en: { name: "Sales" } },
      },
      base: { "dataapp.yaml": "b1", "index.html": "b2" },
      name: "销售",
    });
  });

  it("保存冲突（409）原样抛出，不吞掉", async () => {
    vi.mocked(saveResource).mockRejectedValue(new Error("资源已被其他人修改"));
    await expect(saveDataApp(change(), document({ kind: "dataapp" }), "<p/>")).rejects.toThrow(
      "已被其他人修改",
    );
  });
});
