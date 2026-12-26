import { describe, expect, it } from "vitest";

import { formatUserCode } from "@/lib/mcp-oauth";

describe("formatUserCode", () => {
  it("大小写、空格、连字符不计较，多出来的截掉", () => {
    expect(formatUserCode("wdjb mjht")).toBe("WDJB-MJHT");
    expect(formatUserCode("WDJB-MJHTXX")).toBe("WDJB-MJHT");
    expect(formatUserCode("wdj")).toBe("WDJ");
  });

  it("链接里带的不是字母的一律丢掉", () => {
    expect(formatUserCode('"><script>1')).toBe("SCRI-PT");
  });
});
