import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { toLightdashError } from "../errors";
import { conflict } from "./code";

const FILES = { "chart.yaml": "b1" };

const message = (e: unknown) => toLightdashError(e).error.message;

describe("报表保存被拒：只有基线对不上才说“已被他人修改”", () => {
  it("基线对不上（EDIT_CONFLICT）→ 已被他人修改", () => {
    const e = new ApiError("EDIT_CONFLICT", "资源已被其他人修改，请重新读取后再保存", 409, null);
    expect(message(conflict(e, FILES))).toContain("已被其他人");
  });

  it("模型正在上线（MODEL_DEPLOYING）→ 原样给后端的话，不说“被其他人修改”", () => {
    const text =
      "模型「finance」正在上线新版本，完成后再改这份报表；要和模型一起改，选“跟模型一起发布”";
    const e = new ApiError("MODEL_DEPLOYING", text, 409, null);
    expect(message(conflict(e, FILES))).toBe(text);
  });

  it("新建（没有基线）撞了编码 → 原样上抛", () => {
    const e = new ApiError("EDIT_CONFLICT", "目录已存在", 409, null);
    expect(conflict(e, {})).toBe(e);
  });
});
