import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../api";
import { applyProposal, undoApplied, type ProposedEdit, type UndoEntry } from "./apply-proposal";


const files = vi.hoisted(() => ({
  content: new Map<string, string>(),
  version: 0,
  puts: [] as { url: string; body: Record<string, unknown>; headers: Record<string, string> }[],
  deletes: [] as string[],
}));
const blobOf = (path: string) => `${String(files.version % 10).repeat(39)}${path.length % 10}`;
const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), request: vi.fn() }));
vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: { ...actual.api, get: mocks.get, post: mocks.post, request: mocks.request },
  };
});

const SESSION = "11111111-1111-4111-8111-111111111111";
const notFound = () => new ApiError("NOT_FOUND", "文件不存在", 404, null);
const run = (edits: ProposedEdit[]) => applyProposal({ spaceId: "sp", sessionId: SESSION, edits });

beforeEach(() => {
  files.content = new Map([["模型/AGENTS.md", "毛利含税"]]);
  files.version = 1;
  files.puts = [];
  files.deletes = [];
  mocks.post.mockImplementation(async () => ({ id: "d1" }));
  mocks.get.mockImplementation(async (url: string) => {
    if (url.endsWith("/draft")) return { id: "d1" };
    const params = new URL(`http://x${url}`).searchParams;
    const path = params.get("path")!;
    if (!files.content.has(path)) throw notFound();
    return { path, blob: blobOf(path), content: files.content.get(path), uncommitted: true };
  });
  mocks.request.mockImplementation(
    async (
      url: string,
      init: { method: string; body?: Record<string, unknown>; headers: Record<string, string> },
    ) => {
      if (init.method === "DELETE") {
        files.deletes.push(url);
        files.content.delete(new URL(`http://x${url}`).searchParams.get("path")!);
        return undefined;
      }
      const body = init.body!;
      const path = String(body.path);
      const current = files.content.has(path) ? blobOf(path) : null;
      if ((body.expected_blob ?? null) !== current) {
        throw new ApiError("EDIT_CONFLICT", "文件已被其他人修改", 409, null);
      }
      files.puts.push({ url, body, headers: init.headers });
      files.version += 1;
      files.content.set(path, String(body.content));
      return { path, blob: blobOf(path), content: body.content, uncommitted: true };
    },
  );
});

const edit = (over: Partial<Record<string, unknown>> = {}): ProposedEdit =>
  ({
    kind: "doc",
    code: "模型/AGENTS.md",
    base: { "模型/AGENTS.md": blobOf("模型/AGENTS.md") },
    ops: [{ op: "replace_text", path: "/text", old: "含税", new: "不含税" }],
    ...over,
  }) as ProposedEdit;

describe("项目说明（doc）提议的执行", () => {
  it("改已有的：按读到时的 blob 写回草稿，带“经 AI 助手”的头", async () => {
    const outcome = await run([edit()]);
    expect(outcome.items).toEqual([
      expect.objectContaining({ kind: "doc", code: "模型/AGENTS.md", status: "applied" }),
    ]);
    expect(files.content.get("模型/AGENTS.md")).toBe("毛利不含税");
    const [put] = files.puts;
    expect(put!.url).toBe("/spaces/sp/code/changes/d1/files");
    expect(put!.body).toMatchObject({ path: "模型/AGENTS.md", content: "毛利不含税" });
    expect(put!.headers["X-Shuzi-Via"]).toBe("assistant");
  });

  it("读完之后改过（blob 对不上）：conflict，不写", async () => {
    const proposal = edit();
    files.version = 7;
    const outcome = await run([proposal]);
    expect(outcome.items[0]!.status).toBe("conflict");
    expect(files.puts).toEqual([]);
  });

  it("套完和现状一样：already，不写", async () => {
    files.content.set("模型/AGENTS.md", "毛利不含税");
    const outcome = await run([
      edit({ ops: [{ op: "replace_text", path: "/text", old: "不含税", new: "不含税" }] }),
    ]);
    expect(outcome.items[0]!.status).toBe("already");
    expect(files.puts).toEqual([]);
  });

  it("新建：文件不存在才写（空基线）；已经有了是 conflict", async () => {
    const created = await run([
      { kind: "doc", code: "AGENTS.md", create: { text: "全局口径" } } as ProposedEdit,
    ]);
    expect(created.items[0]).toMatchObject({ status: "applied", created: true });
    expect(files.puts[0]!.body).toMatchObject({ path: "AGENTS.md", expected_blob: null });
    const again = await run([
      { kind: "doc", code: "AGENTS.md", create: { text: "又一份" } } as ProposedEdit,
    ]);
    expect(again.items[0]!.status).toBe("conflict");
    expect(files.content.get("AGENTS.md")).toBe("全局口径");
  });

  it("撤回：改动写回原文；新建的删掉；写入之后又被改过就不撤", async () => {
    const outcome = await run([edit()]);
    const entry = outcome.undo["doc/模型/AGENTS.md"] as UndoEntry;
    const undone = await undoApplied({
      spaceId: "sp",
      sessionId: SESSION,
      kind: "doc",
      code: "模型/AGENTS.md",
      entry,
    });
    expect(undone.status).toBe("undone");
    expect(files.content.get("模型/AGENTS.md")).toBe("毛利含税");

    const created = await run([
      { kind: "doc", code: "AGENTS.md", create: { text: "全局口径" } } as ProposedEdit,
    ]);
    files.version += 5;
    const kept = await undoApplied({
      spaceId: "sp",
      sessionId: SESSION,
      kind: "doc",
      code: "AGENTS.md",
      entry: created.undo["doc/AGENTS.md"] as UndoEntry,
    });
    expect(kept.status).toBe("conflict");
    expect(files.deletes).toEqual([]);
  });
});
