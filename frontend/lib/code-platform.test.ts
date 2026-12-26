import { describe, expect, it } from "vitest";

import {
  environmentSaveBody,
  environmentWithConnection,
  isCodeKind,
  minimalDefinition,
} from "./code-platform";

describe("新建数据集 / 模型的最小定义", () => {
  it("数据集没有表，模型没有 cube、视图和绑定", () => {
    expect(minimalDefinition("collection", "sales", "销售", "sp")).toEqual({
      id: "sales",
      name: "销售",
      space_id: "sp",
      tables: [],
    });
    expect(minimalDefinition("model", "sales_model", "销售模型", "sp")).toEqual({
      id: "sales_model",
      name: "销售模型",
      space_id: "sp",
      native: { cubes: [], views: [] },
      bindings: {},
    });
  });
  it("数据集、模型、表资产（阶段 3b 起）由代码仓库管理，文件夹不是", () => {
    expect(["collection", "model", "table"].every(isCodeKind)).toBe(true);
    expect(isCodeKind("folder")).toBe(false);
  });
});

describe("环境设置的保存请求体", () => {
  const environment = { revision: 7 };
  const edit = { autoDeploy: true, parsed: { uploads: { "a.b": "u1" } }, refreshCron: "" };

  it("总是带上 refresh_cron，空串表示不定时", () => {
    expect(environmentSaveBody(environment, edit)).toMatchObject({ refresh_cron: null });
    expect(
      environmentSaveBody(environment, { ...edit, refreshCron: " 0 18 * * * " }),
    ).toMatchObject({
      refresh_cron: "0 18 * * *",
    });
  });
  it("缺省的映射补成空对象，并带上修订号", () => {
    expect(environmentSaveBody(environment, edit)).toEqual({
      auto_deploy: true,
      connections: {},
      uploads: { "a.b": "u1" },
      row_policies: {},
      refresh_cron: null,
      expected_revision: 7,
    });
  });
});

describe("数据集页换连接（2026-10-29 spec §6）：写的是环境的连接映射，不改数据集定义", () => {
  const environment = {
    id: "e1",
    name: "production",
    auto_deploy: false,
    connections: { warehouse: "c1" },
    uploads: { "ds.a": "up-0" },
    row_policies: {},
    refresh_cron: null,
    revision: 2,
  } as never;

  it("只加这一条映射，其余设置原样带回", () => {
    expect(environmentWithConnection(environment, "ds_elsewhere", "ds_here")).toEqual({
      auto_deploy: false,
      connections: { warehouse: "c1", ds_elsewhere: "ds_here" },
      uploads: { "ds.a": "up-0" },
      row_policies: {},
      refresh_cron: null,
      expected_revision: 2,
    });
  });

  it("环境里已有名字映射到这个（已删 / 停用的）连接：改那条映射，不另加一条以连接编号为名的", () => {


    expect(environmentWithConnection(environment, "c1", "c9").connections).toEqual({
      warehouse: "c9",
    });
  });
});
