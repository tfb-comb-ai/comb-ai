import { describe, expect, it } from "vitest";

import type { PickedElement } from "@/lib/data-app";

import {
  addNotes,
  badgesOf,
  MAX_NOTES,
  notesMessage,
  notesReady,
  removeNote,
  updateNote,
} from "./page-notes";

const el = (selector: string, extra: Partial<PickedElement> = {}): PickedElement => ({
  path: selector,
  selector,
  tag: "div",
  text: "",
  rect: { x: 0, y: 0, width: 10, height: 10 },
  ...extra,
});

describe("批注清单", () => {
  it("三条批注：编号按顺序、删掉一条后面的往前补、同一个元素不重复加", () => {
    let id = 0;
    let { notes } = addNotes([], [el("h1"), el("p.lead", { src: "n3" }), el("#total")], () => ++id);
    expect(addNotes(notes, [el("h1")], () => ++id).added).toBe(0);
    notes = updateNote(notes, 1, "标题改成两行");
    notes = updateNote(notes, 2, "字小一点");
    notes = updateNote(notes, 3, "加千分位");
    expect(notesReady(notes)).toBe(true);
    expect(badgesOf(notes)).toEqual([
      { n: 1, selector: "h1" },
      { n: 2, src: "n3", selector: "p.lead" },
      { n: 3, selector: "#total" },
    ]);
    const text = notesMessage(notes, "页面批注：");
    expect(text.split("\n")).toEqual([
      "页面批注：",
      "1. 〈div〉（h1）：标题改成两行",
      "2. 〈div〉（p.lead）：字小一点",
      "3. 〈div〉（#total）：加千分位",
    ]);
    expect(badgesOf(removeNote(notes, 2)).map((b) => [b.n, b.selector])).toEqual([
      [1, "h1"],
      [2, "#total"],
    ]);
  });
  it("没写意见的不能发；最多 20 条", () => {
    let id = 0;
    const { notes } = addNotes([], [el("a")], () => ++id);
    expect(notesReady(notes)).toBe(false);
    const many = addNotes(
      [],
      Array.from({ length: 25 }, (_, i) => el(`#x${i}`)),
      () => ++id,
    );
    expect(many.notes).toHaveLength(MAX_NOTES);
  });
  it("意见和页面上的文字压成单行（页面文字不能把消息排版撑乱）", () => {
    let id = 0;
    let { notes } = addNotes([], [el("h2", { text: "第一行\n第二行" })], () => ++id);
    notes = updateNote(notes, 1, "改成\n红色");
    expect(notesMessage(notes, "H").split("\n")[1]).toBe(
      "1. 〈div〉「第一行 第二行」（h2）：改成 红色",
    );
  });
});
