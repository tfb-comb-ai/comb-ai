import { afterEach, describe, expect, it, vi } from "vitest";
import type { DatasetColumn, DatasetSpec, SheetPreview } from "./contracts.gen";
import {
  canConvertInto,
  convertKey,
  convertSummary,
  inFlightRows,
  isSheetFile,
  loadConvert,
  overwriteFit,
  renamed,
  retypedColumns,
  saveConvert,
  sameName,
  sheetAdvice,
  tableAction,
  tablePlan,
  type ConvertRecord,
  type ConvertTable,
} from "./sheet-convert";

const col = (label: string, type: DatasetColumn["type"] = "string", column = label) => ({
  column,
  label,
  type,
});

function sheet(
  name: string,
  headers: (string | [string, DatasetColumn["type"]])[],
  rows: Record<string, unknown>[] = [{}],
  rowCount = rows.length,
): SheetPreview {
  return {
    name,
    row_count: rowCount,
    columns: headers.map((h) => (typeof h === "string" ? col(h) : col(h[0], h[1]))),
    rows,
  };
}

const table = (id: string, name: string, columns: DatasetColumn[]): DatasetSpec =>
  ({ id, name, columns, uploads: true }) as DatasetSpec;

describe("sheetAdvice", () => {
  it("没有数据行 → empty；有数据行不报", () => {
    const advice = sheetAdvice([
      sheet("空", ["a"], [], 0),
      sheet("有", ["a"], [{ a: 1 }, { a: 2 }]),
    ]);
    expect(advice["空"].map((a) => a.kind)).toContain("empty");
    expect(advice["有"].map((a) => a.kind)).not.toContain("empty");
  });

  it("只有 1 行 → single_row；2 行、0 行不报", () => {
    const advice = sheetAdvice([
      sheet("一行", ["a"], [{ a: 1 }]),
      sheet("两行", ["b"], [{ b: 1 }, { b: 2 }]),
      sheet("零行", ["c"], [], 0),
    ]);
    expect(advice["一行"].map((a) => a.kind)).toEqual(["single_row"]);
    expect(advice["两行"]).toEqual([]);
    expect(advice["零行"].map((a) => a.kind)).not.toContain("single_row");
  });

  it("多数列名是数字 / 日期 / 系统补的“列N” → header_suspect，带上可疑的列", () => {
    const advice = sheetAdvice([
      sheet("数字", ["2024", "3.5", "名称"], [{}, {}]),
      sheet("日期", ["2026-01-01 00:00:00", "2026/1/2", "备注"], [{}, {}]),
      sheet("补名", ["列1", "列2", "列3", "金额"], [{}, {}]),
    ]);
    expect(advice["数字"]).toEqual([
      { kind: "header_suspect", params: { columns: ["2024", "3.5"] } },
    ]);
    expect(advice["日期"]).toEqual([
      { kind: "header_suspect", params: { columns: ["2026-01-01 00:00:00", "2026/1/2"] } },
    ]);
    expect(advice["补名"]).toEqual([
      { kind: "header_suspect", params: { columns: ["列1", "列2", "列3"] } },
    ]);
  });

  it("可疑列不到一半、或正好一半不报 header_suspect", () => {
    const advice = sheetAdvice([
      sheet("少数", ["2024", "名称", "金额"], [{}, {}]),
      sheet("一半", ["列1", "名称"], [{}, {}]),
      sheet("带字的列名", ["列名", "列1a", "2024年销售额"], [{}, {}]),
    ]);
    expect(advice["少数"]).toEqual([]);
    expect(advice["一半"]).toEqual([]);
    expect(advice["带字的列名"]).toEqual([]);
  });

  it("列名集合完全相同的 Sheet 两边都报 same_columns（顺序不同也算），不同的不报", () => {
    const advice = sheetAdvice([
      sheet("1月", ["日期", "金额"], [{}, {}]),
      sheet("2月", ["金额", "日期"], [{}, {}]),
      sheet("3月", ["日期", "金额"], [{}, {}]),
      sheet("汇总", ["日期", "金额", "备注"], [{}, {}]),
    ]);
    expect(advice["1月"]).toEqual([{ kind: "same_columns", params: { others: ["2月", "3月"] } }]);
    expect(advice["2月"]).toEqual([{ kind: "same_columns", params: { others: ["1月", "3月"] } }]);
    expect(advice["汇总"]).toEqual([]);
  });

  it("推成文字、但非空值里 ≥ 80% 是数字 → mostly_numeric_text，带列名和不是数字的行数", () => {
    const rows = [
      ...Array.from({ length: 8 }, (_, i) => ({ 金额: i % 2 ? i * 10 : `${i}.5`, 名称: `x${i}` })),
      { 金额: "N/A", 名称: "y" },
      { 金额: "-", 名称: "z" },
      { 金额: null, 名称: "w" },
      { 金额: "  ", 名称: "v" },
    ];
    const advice = sheetAdvice([sheet("表", ["金额", "名称"], rows)]);
    expect(advice["表"]).toEqual([
      { kind: "mostly_numeric_text", params: { column: "金额", nonNumeric: 2 } },
    ]);
  });

  it("数字不到 80%、全是数字（前导零的编码）、类型不是文字的列都不报", () => {
    const rows = [
      { 七成: "1", 编码: "007", 数: 1 },
      { 七成: "2", 编码: "008", 数: 2 },
      { 七成: "3", 编码: "009", 数: 3 },
      { 七成: "4", 编码: "010", 数: 4 },
      { 七成: "5", 编码: "011", 数: 5 },
      { 七成: "6", 编码: "012", 数: 6 },
      { 七成: "7", 编码: "013", 数: 7 },
      { 七成: "a", 编码: "014", 数: 8 },
      { 七成: "b", 编码: "015", 数: 9 },
      { 七成: "c", 编码: "016", 数: 10 },
    ];
    const advice = sheetAdvice([sheet("表", ["七成", "编码", ["数", "integer"]], rows)]);
    expect(advice["表"]).toEqual([]);
  });

  it("千分位、负数、小数都算数字", () => {
    const rows = [{ a: "1,234.50" }, { a: "-3" }, { a: ".5" }, { a: "+7" }, { a: "合计" }];
    expect(sheetAdvice([sheet("表", ["a"], rows)])["表"]).toEqual([
      { kind: "mostly_numeric_text", params: { column: "a", nonNumeric: 1 } },
    ]);
  });
});

describe("tablePlan", () => {
  const empty = new Map<string, DatasetSpec>();

  it("单 Sheet：表名 = 去扩展名的文件名", () => {
    expect(tablePlan("Sales.xlsx", [sheet("Sheet1", ["a"])], empty)).toEqual([
      { sheet: "Sheet1", name: "Sales", existing: null, defaultChecked: true },
    ]);
  });

  it("多 Sheet：表名 = 文件名 - Sheet 名；空 Sheet 默认不勾", () => {
    const plan = tablePlan(
      "Sales.xlsx",
      [sheet("East", ["a"]), sheet("West", ["a"], [], 0)],
      empty,
    );
    expect(plan.map((p) => [p.name, p.defaultChecked])).toEqual([
      ["Sales - East", true],
      ["Sales - West", false],
    ]);
  });

  it("目标空间里同名（不分大小写、去首尾空格）的上传表：带上 existing，新建用的表名加 (2)", () => {
    const old = table("fin_sales", " sales ", [col("a")]);
    const plan = tablePlan("Sales.xlsx", [sheet("Sheet1", ["a"])], new Map([["sales", old]]));
    expect(plan[0]).toEqual({
      sheet: "Sheet1",
      name: "Sales (2)",
      existing: old,
      defaultChecked: true,
    });
  });
});

describe("sameName / overwriteFit / renamed", () => {
  it("sameName 不分大小写、去首尾空格；没有给 null", () => {
    const a = table("x", "  Orders ", []);
    expect(sameName("orders", [a])).toBe(a);
    expect(sameName("orders2", [a])).toBeNull();
  });

  it("overwriteFit：已有表每一列（按 label || column）都要在表头里；多出来的进 extra", () => {
    const existing = table("t", "t", [col("日期"), { column: "amount", type: "decimal" }]);
    expect(overwriteFit(sheet("s", ["日期", "amount", "备注"]), existing)).toEqual({
      ok: true,
      missing: [],
      extra: ["备注"],
    });
    expect(overwriteFit(sheet("s", ["日期"]), existing)).toEqual({
      ok: false,
      missing: ["amount"],
      extra: [],
    });
  });

  it("renamed：名字 (2)、(3)…，按规整后的名字避开", () => {
    expect(renamed("Sales", new Set(["sales"]))).toBe("Sales (2)");
    expect(renamed("Sales", new Set(["sales", "sales (2)"]))).toBe("Sales (3)");
    expect(renamed("Sales", new Set())).toBe("Sales");
  });
});

describe("进度记录", () => {
  const record: ConvertRecord = {
    spaceId: "sp1",
    tables: [
      {
        sheet: "Sheet1",
        code: "fin_sales",
        name: "Sales",
        mode: "new",
        stage: "applying",
        applyId: "ap1",
      },
    ],
  };

  function stub() {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    return store;
  }
  afterEach(() => vi.unstubAllGlobals());

  it("键 = shuzi.sheetConvert.v1:<会话>:<附件>，写了读得回来", () => {
    const store = stub();
    saveConvert("s1", "a1", record);
    expect([...store.keys()]).toEqual(["shuzi.sheetConvert.v1:s1:a1"]);
    expect(convertKey("s1", "a1")).toBe("shuzi.sheetConvert.v1:s1:a1");
    expect(loadConvert("s1", "a1")).toEqual(record);
    expect(loadConvert("s1", "a2")).toBeNull();
  });

  it("只记编号和状态：多余的字段（列、数据行）不写进去", () => {
    const store = stub();
    const dirty = {
      ...record,
      rows: [{ a: 1 }],
      tables: [{ ...record.tables[0], columns: [col("a")] }],
    } as unknown as ConvertRecord;
    saveConvert("s1", "a1", dirty);
    const saved = JSON.parse(store.get(convertKey("s1", "a1"))!);
    expect(saved).toEqual(record);
  });

  it("改列类型的行（mode retype）读写得回来", () => {
    stub();
    const retype: ConvertRecord = {
      ...record,
      tables: [{ ...record.tables[0], mode: "retype", stage: "requested", requestId: "rq1" }],
    };
    saveConvert("s1", "a1", retype);
    expect(loadConvert("s1", "a1")).toEqual(retype);
  });

  it("记了“只在这次对话里用”", () => {
    stub();
    saveConvert("s1", "a1", { spaceId: null, dismissed: true, tables: [] });
    expect(loadConvert("s1", "a1")).toEqual({ spaceId: null, dismissed: true, tables: [] });
  });

  it("坏 JSON、形状不对、不认识的 stage 都当没有", () => {
    const store = stub();
    const key = convertKey("s1", "a1");
    for (const bad of [
      "{",
      "null",
      "[]",
      JSON.stringify({ spaceId: "x" }),
      JSON.stringify({ ...record, tables: [{ ...record.tables[0], stage: "weird" }] }),
      JSON.stringify({ ...record, tables: [{ ...record.tables[0], mode: "merge" }] }),
      JSON.stringify({ ...record, tables: [{ ...record.tables[0], code: 3 }] }),
    ]) {
      store.set(key, bad);
      expect(loadConvert("s1", "a1")).toBeNull();
    }
  });

  it("存储不可用（隐私模式抛错）时读当没有、写不抛", () => {
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    });
    expect(loadConvert("s1", "a1")).toBeNull();
    expect(() => saveConvert("s1", "a1", record)).not.toThrow();
  });
});

describe("界面的显示规则", () => {
  const row = (stage: ConvertTable["stage"], extra: Partial<ConvertTable> = {}): ConvertTable => ({
    sheet: "S",
    code: `c_${stage}`,
    name: stage,
    mode: "new",
    stage,
    ...extra,
  });

  it("只认 xlsx / xlsm / csv（不分大小写）", () => {
    expect(["a.xlsx", "B.XLSM", "c.csv", " d.Csv "].every(isSheetFile)).toBe(true);
    expect(["a.xls", "b.docx", "c.csv.txt", "xlsx"].some(isSheetFile)).toBe(false);
  });

  it("摘要按 正在跑 > 失败 > 等审批 > 停在半路 > 完成 取", () => {
    expect(convertSummary([], false)).toBeNull();
    const all = [row("done"), row("failed", { failure: "import" }), row("requested")];
    expect(convertSummary(all, true)).toEqual({ kind: "running", count: 3 });
    expect(convertSummary(all, false)).toEqual({ kind: "failed", count: 1, first: all[1] });
    expect(convertSummary([row("done"), row("requested")], false)).toEqual({
      kind: "requested",
      count: 1,
    });
    expect(convertSummary([row("done"), row("importing")], false)).toEqual({
      kind: "paused",
      count: 1,
    });
    expect(convertSummary([row("done"), row("done")], false)).toEqual({ kind: "done", count: 2 });
  });

  it("每张表能点什么", () => {
    const off = { running: false, exists: false };
    const on = { running: false, exists: true };
    expect(tableAction(row("done"), { running: true, exists: true })).toBeNull();
    for (const stage of ["requested", "applying", "importing"] as const)
      expect(tableAction(row(stage), off)).toBe("continue");

    expect(tableAction(row("created_pending"), on)).toBe("reconvert");
    expect(tableAction(row("created_pending", { mode: "overwrite" }), on)).toBe("continue");

    expect(tableAction(row("created_pending", { mode: "retype" }), on)).toBeNull();
    expect(tableAction(row("failed", { mode: "retype" }), on)).toBe("reimport");
    expect(tableAction(row("done"), on)).toBe("reimport");
    expect(tableAction(row("failed"), on)).toBe("reimport");
    expect(tableAction(row("failed"), off)).toBe("reconvert");
  });

  it("改了类型的列按表头列出，新加 / 删掉的列不算", () => {
    const before = [col("金额", "string", "amount"), col("日期", "date", "day"), col("x")];
    const after = [
      col("金额", "decimal", "amount"),
      col("日期", "date", "day"),
      col("新列", "integer", "added"),
    ];
    expect(retypedColumns(before, after)).toEqual(["金额"]);
    expect(retypedColumns(before, before)).toEqual([]);
  });

  it("能选的空间：新建表资产 + 仓库编辑；平台管理员不看；归档的、代管的不列", () => {
    const space = (permissions: string[], extra = {}) => ({
      archived: false,
      permissions,
      ...extra,
    });
    expect(canConvertInto(space(["tables.create", "code.edit"]), false)).toBe(true);
    expect(canConvertInto(space(["tables.create", "code.admin"]), false)).toBe(true);

    expect(canConvertInto(space(["tables.create", "code.view"]), false)).toBe(false);
    expect(canConvertInto(space(["code.edit"]), false)).toBe(false);
    expect(canConvertInto(space([]), true)).toBe(true);
    expect(canConvertInto(space([], { archived: true }), true)).toBe(false);
    expect(canConvertInto(space(["tables.create", "code.edit"], { via_admin: true }), true)).toBe(
      false,
    );
  });

  it("进行中的行：等审批 / 上线 / 导入", () => {
    const all = (
      ["created_pending", "requested", "applying", "importing", "done", "failed"] as const
    ).map((stage) => row(stage));
    expect(inFlightRows(all).map((r) => r.stage)).toEqual(["requested", "applying", "importing"]);
  });
});
