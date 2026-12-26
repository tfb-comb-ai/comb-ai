import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sonner = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  loading: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: sonner }));

import { plainText, showHostToast } from "./toast";


const ApiErrorDisplay = (_: { apiError: { message: string } }) => null;
const MultipleToastBody = (_: {
  toastsData: { title?: ReactNode; apiError?: { message: string } }[];
}) => null;

beforeEach(() => {
  for (const fn of Object.values(sonner)) fn.mockReset();
});

describe("Lightdash 通知改走宿主 sonner", () => {
  it("副标题里的上游组件换成文字：错误详情取原话，多条错误逐条一行", () => {
    expect(plainText(createElement(ApiErrorDisplay, { apiError: { message: "查询失败" } }))).toBe(
      "查询失败",
    );
    expect(
      plainText(
        createElement(MultipleToastBody, {
          toastsData: [
            { title: "图表 A", apiError: { message: "字段不存在" } },
            { title: "图表 B" },
          ],
        }),
      ),
    ).toBe("图表 A：字段不存在\n图表 B");
    expect(
      plainText(createElement("div", null, "第一段", createElement("b", null, "第二段"))),
    ).toBe("第一段 第二段");
  });

  it("出错的一条停 8 秒、同一个 id 原地更新；明确不自动关的保持不关", () => {
    showHostToast("error", { id: "k1", title: "保存失败", subtitle: "模型正在上线" });
    expect(sonner.error).toHaveBeenCalledWith(
      "保存失败",
      expect.objectContaining({ id: "k1", description: "模型正在上线", duration: 8_000 }),
    );
    showHostToast("info", { id: "k2", title: "导出中", autoClose: false });
    expect(sonner.info).toHaveBeenCalledWith(
      "导出中",
      expect.objectContaining({ duration: Infinity }),
    );
  });

  it("按钮文字取上游 Button 的 children；加载中的用 loading；关掉时回调上游", () => {
    const onClick = vi.fn();
    const onClose = vi.fn();
    showHostToast("success", {
      id: "k3",
      title: "已导出",
      action: { children: "打开", onClick },
      onClose,
    });
    const options = sonner.success.mock.calls[0][1];
    options.action.onClick();
    options.onDismiss();
    expect(onClick).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    showHostToast("info", { id: "k4", title: "正在导出", loading: true });
    expect(sonner.loading).toHaveBeenCalledWith("正在导出", expect.objectContaining({ id: "k4" }));
  });

  it("只有副标题没有标题：副标题当正文，不重复成说明", () => {
    showHostToast("warning", { id: "k5", subtitle: "注意" });
    expect(sonner.warning).toHaveBeenCalledWith(
      "注意",
      expect.objectContaining({ description: undefined }),
    );
  });
});
