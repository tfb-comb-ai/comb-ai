import { describe, expect, it } from "vitest";
import type { DatasetTableEntry } from "@/lib/contracts.gen";
import { wideDecimalColumn, withWideDecimal } from "@/lib/wide-decimals";


const TOO_WIDE =
  "列「金额」要 40 位（整数位加小数位）才放得下，超过 DECIMAL 的 38 位上限，继续取会丢小数或变成错数，所以停下了。 / " +
  'Column "金额" needs 40 digits (integer plus fractional), more than the 38 that DECIMAL can hold';
const STILL = "列「amount」保留 2 位小数后仍放不下：整数部分要 37 位，超过 DECIMAL 的 38 位上限";

const entry = (source: DatasetTableEntry["source"]): DatasetTableEntry => ({
  id: "t",
  name: "t",
  source,
});

describe("wideDecimalColumn", () => {
  it("认出超宽的列", () => {
    expect(wideDecimalColumn(TOO_WIDE)).toBe("金额");
    expect(wideDecimalColumn(STILL)).toBe("amount");
    expect(wideDecimalColumn('Column "x" needs 39 digits')).toBe("x");
  });
  it("别的报错不认", () => {
    expect(wideDecimalColumn("列「金额」装不进列式类型")).toBeNull();
    expect(wideDecimalColumn(null)).toBeNull();
  });
});

describe("withWideDecimal", () => {
  const direct = entry({ kind: "sql", sql: "select 1", query_context: { connection_id: "erp" } });
  it("设置、改、恢复默认", () => {
    const set = withWideDecimal(direct, "amount", 2);
    expect(set.source).toMatchObject({ wide_decimals: { amount: 2 } });
    const text = withWideDecimal(set, "amount", "text");
    expect(text.source).toMatchObject({ wide_decimals: { amount: "text" } });
    expect(withWideDecimal(text, "amount", null).source).toMatchObject({ wide_decimals: {} });
  });
  it("平台 SQL 不能设", () => {
    const platform = entry({ kind: "sql", sql: "select 1" });
    expect(withWideDecimal(platform, "amount", 2)).toBe(platform);
  });
});
