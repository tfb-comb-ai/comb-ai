import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { loadConnectionTable } from "@/components/sql/column-preview";
import { tableSampleRequest, tableSampleUrl } from "./table-sample";

describe("tableSampleRequest", () => {
  it("带上业务域：取样接口按（库, 表名）找数据集", () => {
    expect(tableSampleRequest("orders", "fund")).toMatchObject({
      name: "orders",
      database: "fund",
    });
  });

  it("两个域里的同名表缓存键不同——共用一个键的话，悬停第二个会显示第一个的样例", () => {
    const fund = tableSampleRequest("orders", "fund");
    const energy = tableSampleRequest("orders", "energy");
    expect(fund.queryKey).not.toEqual(energy.queryKey);
  });

  it("没有业务域（空串 / null / undefined）统一成 null，不把空串当成库名发出去", () => {
    for (const empty of ["", null, undefined]) {
      expect(tableSampleRequest("orders", empty)).toMatchObject({ database: null });
    }
    expect(tableSampleRequest("orders", "").queryKey).toEqual(
      tableSampleRequest("orders", null).queryKey,
    );
  });

  it("缓存键的形状是 [前缀, 库, 表名]：左侧目录树和表浏览器共用同一份缓存", () => {
    expect(tableSampleRequest("orders", "fund").queryKey).toEqual([
      "sql-table-sample",
      "fund",
      "orders",
    ]);
  });
});

describe("tableSampleUrl", () => {
  const original = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, "size");
  afterEach(() => {
    if (original) Object.defineProperty(URLSearchParams.prototype, "size", original);
  });

  it("表名转义；版本和库有就带，没有就不留 ?", () => {
    expect(tableSampleUrl("orders")).toBe("/sql/tables/orders/sample");
    expect(tableSampleUrl("订单/明细", null, "fund")).toBe(
      `/sql/tables/${encodeURIComponent("订单/明细")}/sample?database=fund`,
    );
    expect(tableSampleUrl("orders", "asof:2026-07-31", "fund")).toBe(
      "/sql/tables/orders/sample?version=asof%3A2026-07-31&database=fund",
    );
  });

  it("不依赖 URLSearchParams.size：Safari < 17 / Chrome < 113 没有它，读到 undefined 会把参数全丢掉", () => {
    Object.defineProperty(URLSearchParams.prototype, "size", {
      configurable: true,
      get: () => undefined,
    });
    expect(tableSampleUrl("orders", "v1", "fund")).toBe(
      "/sql/tables/orders/sample?version=v1&database=fund",
    );
  });
});

describe("loadConnectionTable", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("取样降级时保留字段并透传 sample_error", async () => {
    vi.spyOn(api, "get").mockResolvedValue({
      table: { schema_name: "dw", name: "ads_kpi" },
      columns: [
        { name: "pt_day", type: "STRING", nullable: true, comment: "分区日期" },
        { name: "vintage", type: "DECIMAL", nullable: true, comment: "" },
      ],
      sample: [],
      sample_error: "column 'vintage' does not have the decimal precision set.",
    });
    const out = await loadConnectionTable("ds_1", "ads_kpi", "dw");
    expect(out.columns).toEqual([
      {
        name: "pt_day",
        type: "STRING",
        nullable: true,
        comment: "分区日期",
        description: "分区日期",
      },
      { name: "vintage", type: "DECIMAL", nullable: true, comment: "", description: "" },
    ]);
    expect(out.rows).toEqual([]);
    expect(out.sampleError).toBe("column 'vintage' does not have the decimal precision set.");
  });

  it("取样正常且 sample_error 为空时 sampleError 为 undefined", async () => {
    vi.spyOn(api, "get").mockResolvedValue({
      table: { schema_name: "dw", name: "orders" },
      columns: [{ name: "id", type: "BIGINT", nullable: false, comment: "" }],
      sample: [{ id: 1 }],
      sample_error: "",
    });
    const out = await loadConnectionTable("ds_1", "orders", "dw");
    expect(out.rows).toEqual([{ id: 1 }]);
    expect(out.sampleError).toBeUndefined();
  });
});
