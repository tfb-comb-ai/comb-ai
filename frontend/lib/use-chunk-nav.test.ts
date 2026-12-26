import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";







describe("对比工具条不接收 EditorView", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

  it("DiffBar 的 props 里没有 EditorView，也不再自己 import 它", () => {
    const source = read("components/code/diff-bar.tsx");
    expect(source).not.toMatch(/EditorView/);
    expect(source).toMatch(/nav: ChunkNav \| null/);
  });

  it.each([
    "components/code/file-editor.tsx",
    "components/semantic-model/native-editor.tsx",
    "components/workspace/definition-code-editor.tsx",
    "components/explorers/data-app-editor.tsx",
  ])("%s 用 useChunkNav，不把 view 当 prop 传给 DiffBar", (path) => {
    const source = read(path);
    expect(source).toMatch(/useChunkNav\(\)/);
    expect(source).not.toMatch(/<DiffBar[^>]*\bview=/s);
  });
});
