import { describe, expect, it } from "vitest";
import { INITIAL_SETTLED, isSettledDirty, settle, stableStringify } from "./unsaved";







const enter = (fingerprint: string) =>
  settle(INITIAL_SETTLED, { editing: true, fingerprint, interacted: false });

describe("编辑器自己补全默认值 ≠ 用户的修改", () => {
  it("用户还没操作：编辑器补全默认值把状态改了，基准跟着走，不算有修改", () => {
    let state = enter("saved-config");
    expect(isSettledDirty(state, true, "saved-config")).toBe(false);

    state = settle(state, { editing: true, fingerprint: "with-defaults", interacted: false });
    expect(isSettledDirty(state, true, "with-defaults")).toBe(false);
    state = settle(state, { editing: true, fingerprint: "with-defaults-2", interacted: false });
    expect(isSettledDirty(state, true, "with-defaults-2")).toBe(false);
  });

  it("用户第一次操作之后基准冻结：之后任何改动都是修改；改回基准就不算", () => {
    let state = enter("saved-config");
    state = settle(state, { editing: true, fingerprint: "with-defaults", interacted: false });
    state = settle(state, { editing: true, fingerprint: "with-defaults", interacted: true });
    expect(isSettledDirty(state, true, "with-defaults")).toBe(false);
    state = settle(state, { editing: true, fingerprint: "user-added-a-field", interacted: true });
    expect(isSettledDirty(state, true, "user-added-a-field")).toBe(true);

    expect(state.baseline).toBe("with-defaults");
    state = settle(state, { editing: true, fingerprint: "with-defaults", interacted: true });
    expect(isSettledDirty(state, true, "with-defaults")).toBe(false);
  });

  it("上游本来就说没有修改：一律没有，不能因为指纹变了就说有", () => {
    let state = enter("a");
    state = settle(state, { editing: true, fingerprint: "a", interacted: true });
    expect(isSettledDirty(state, false, "b")).toBe(false);
  });

  it("退出编辑状态就重置；再次进入重新取基准（上一轮的基准不能带进下一轮）", () => {
    let state = enter("a");
    state = settle(state, { editing: true, fingerprint: "a", interacted: true });
    state = settle(state, { editing: true, fingerprint: "b", interacted: true });
    expect(isSettledDirty(state, true, "b")).toBe(true);
    state = settle(state, { editing: false, fingerprint: "b", interacted: true });
    expect(state).toEqual(INITIAL_SETTLED);
    expect(isSettledDirty(state, true, "b")).toBe(false);
    state = settle(state, { editing: true, fingerprint: "b", interacted: false });
    expect(state.baseline).toBe("b");
    expect(state.frozen).toBe(false);
  });

  it("还没取到基准（刚进入的第一帧之前）不判有修改", () => {
    expect(isSettledDirty(INITIAL_SETTLED, true, "x")).toBe(false);
  });
});

describe("指纹：同样的状态得到同样的字符串，和键的顺序无关", () => {
  it("键顺序不同、内容相同 → 相同；内容不同 → 不同；数组顺序有意义", () => {
    expect(stableStringify({ a: 1, b: { c: [1, 2], d: null } })).toBe(
      stableStringify({ b: { d: null, c: [1, 2] }, a: 1 }),
    );
    expect(stableStringify({ a: 1 })).not.toBe(stableStringify({ a: 2 }));
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]));
    expect(stableStringify({ a: undefined, b: 1 })).toBe(stableStringify({ b: 1 }));
  });
});
