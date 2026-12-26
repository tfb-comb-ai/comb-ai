import { afterEach, describe, expect, it } from "vitest";
import { setRuntimeLocale } from "@/i18n/runtime";
import type { ReportDocument } from "@/lib/contracts.gen";
import { renamedDocument, shownName, storedName } from "./code";

const board = {
  name: "销售经营总览",
  document: {
    kind: "dashboard",
    localizations: { en: { name: "Sales Overview" } },
  } as unknown as ReportDocument,
};

afterEach(async () => {
  await setRuntimeLocale("zh-CN");
});

describe("报表显示名跟着界面语言", () => {
  it("英文界面显示译名，中文界面显示原名", async () => {
    await setRuntimeLocale("en");
    expect(shownName(board.name, board.document.localizations)).toBe("Sales Overview");
    await setRuntimeLocale("zh-CN");
    expect(shownName(board.name, board.document.localizations)).toBe("销售经营总览");
  });

  it("保存时带回的译名仍存原名，真改名才换名字并去掉旧译名", async () => {
    await setRuntimeLocale("en");
    expect(storedName(board, "Sales Overview")).toBe("销售经营总览");
    expect(storedName(board, undefined)).toBe("销售经营总览");
    expect(storedName(board, "My board")).toBe("My board");
    expect(renamedDocument(board.document, board.name, "销售经营总览")).toBe(board.document);
    expect(renamedDocument(board.document, board.name, "My board")?.localizations).toEqual({});
    const described = {
      ...board.document,
      localizations: { en: { name: "Sales Overview", description: "Demo" } },
    } as unknown as ReportDocument;
    expect(renamedDocument(described, board.name, "My board")?.localizations).toEqual({
      en: { description: "Demo" },
    });
  });
});
