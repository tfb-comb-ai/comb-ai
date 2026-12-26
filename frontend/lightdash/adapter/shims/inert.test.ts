import { describe, expect, it } from "vitest";
import {
  inertAction,
  inertComponent,
  inertConstant,
  inertFunction,
  inertHook,
  inertReducer,
  inertSlice,
} from "./inert";

describe("惰性替身", () => {
  it("hook 返回的对象可以按查询结果的形状解构", () => {
    const { data, isLoading, isError, refetch, mutate } = inertHook() as Record<string, unknown>;
    expect(data).toBeUndefined();
    expect(isLoading).toBe(false);
    expect(isError).toBe(false);
    expect(typeof refetch).toBe("function");
    expect(typeof mutate).toBe("function");
  });

  it("hook 返回值可以按数组解构——上游有 [value, setValue] 形状的 hook", () => {
    const [value, setValue] = inertHook() as unknown as [unknown, () => void];
    expect(value).toBeUndefined();
    expect(setValue).toBeUndefined();
  });

  it("hook 返回值不是 thenable——否则被 await 时会永远挂起", () => {
    expect((inertHook() as Record<string, unknown>).then).toBeUndefined();
  });

  it("未知属性是 undefined：隐藏功能的开关（canRequest、isAvailable）不能读成已开启", () => {
    const h = inertHook() as Record<string, unknown>;
    expect(h.canRequest).toBeUndefined();
    expect(h.isAvailable).toBeUndefined();
    expect(typeof h.mutateAsync).toBe("function");
    expect(typeof h.reset).toBe("function");
  });

  it("动作动词开头的属性是空函数：上游会从替身里解构出动作直接调用（triggerMetadataGeneration）", () => {
    const h = inertHook() as Record<string, unknown>;
    expect(typeof h.triggerMetadataGeneration).toBe("function");
    expect(typeof h.setOpen).toBe("function");
    expect(typeof h.onClose).toBe("function");

    expect(typeof h.trigger).toBe("function");

    expect(h.open).toBeUndefined();
    expect(typeof h.openModal).toBe("function");

    expect(h.canRequest).toBeUndefined();
    expect(h.isAvailable).toBeUndefined();
    expect(h.pendingRequest).toBeUndefined();
    expect(h.settings).toBeUndefined();
  });

  it("hook 返回值可以当函数调用（dispatch / 回调形状的 hook）", () => {
    expect((inertHook() as unknown as () => unknown)()).toBeUndefined();
  });

  it("剩余解构不会挂死页面", () => {
    const [first, ...rest] = inertHook() as unknown as unknown[];
    expect(first).toBeUndefined();
    expect(rest.length).toBeLessThan(10);
  });

  it("常量替身可以 map / concat / 展开，且只读", () => {
    expect(inertConstant.map((x) => x)).toEqual([]);
    expect((inertConstant as unknown as number[]).concat([1])).toEqual([1]);
    expect({ ...inertConstant }).toEqual({});
    expect(Object.isFrozen(inertConstant)).toBe(true);
  });

  it("组件渲染为 null，函数返回 undefined", () => {
    expect(inertComponent()).toBeNull();
    expect(inertFunction()).toBeUndefined();
  });
});

describe("redux slice 替身", () => {
  it("action creator 返回普通对象，reducer 原样返回 state，slice 对象带 reducer 与 actions", () => {
    expect(inertAction("x")).toEqual({ type: "shuzi-shim/inert", payload: "x" });
    const state = { a: 1 };
    expect(inertReducer(state, { type: "any" })).toBe(state);
    expect(inertSlice.reducer(state, { type: "any" })).toBe(state);
    expect((inertSlice.actions as Record<string, (p?: unknown) => unknown>).setAnything(1)).toEqual(
      {
        type: "shuzi-shim/inert",
        payload: 1,
      },
    );
  });
});
