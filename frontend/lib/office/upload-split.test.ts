import { describe, expect, it } from "vitest";

import { splitUpload } from "./upload-split";

const file = (name: string) => new File(["x"], name);

describe("资产库选了一批文件：能在线编辑的存成文件，其余进输入框", () => {
  it("按能不能在线编辑分开，各自保持原来的顺序", () => {
    const picked = [
      "a.xlsx",
      "b.pdf",
      "c.pptx",
      "d.png",
      "e.csv",
      "F.DOCX",
      "老.ppt",
      "纪要.md",
    ].map(file);
    const { office, rest } = splitUpload(picked);

    expect(office.map((f) => f.name)).toEqual(["a.xlsx", "c.pptx", "e.csv", "F.DOCX", "纪要.md"]);
    expect(rest.map((f) => f.name)).toEqual(["b.pdf", "d.png", "老.ppt"]);
  });

  it("一个都没有也不出错", () => {
    expect(splitUpload([])).toEqual({ office: [], rest: [] });
  });
});
