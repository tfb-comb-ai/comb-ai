import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  request: vi.fn(),
  fetchWithAuth: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  API_BASE: "/api/v1",
  api: { get: calls.get, post: calls.post, put: calls.put, request: calls.request },
  fetchWithAuth: calls.fetchWithAuth,
}));

import {
  convertOffice,
  createOffice,
  deleteFile,
  fileDetail,
  filesKey,
  listFiles,
  markFileVersion,
  officeFile,
  officeKey,
  rollbackFile,
  saveOffice,
} from "./api";

const BYTES = new Uint8Array([80, 75, 3, 4]);
const metaOf = (form: unknown) => JSON.parse((form as FormData).get("meta") as string);

beforeEach(() => {
  for (const fn of Object.values(calls)) fn.mockReset().mockResolvedValue({});
});

describe("Office 文件的接口：归人 + 空间，地址里没有会话", () => {
  it("建文件不需要对话；在对话里建的把会话放进 meta", async () => {
    await createOffice(BYTES, { format: "xlsx", name: "a.xlsx", title: "a", space_id: "sp1" });
    expect(calls.post.mock.calls[0][0]).toBe("/assistant/files");
    expect(metaOf(calls.post.mock.calls[0][1])).toMatchObject({ space_id: "sp1", name: "a.xlsx" });
    await createOffice(BYTES, { format: "xlsx", name: "a.xlsx", title: "a", session_id: "S" });
    expect(metaOf(calls.post.mock.calls[1][1])).toMatchObject({ session_id: "S" });
  });

  it("列表按空间取，没有空间就不带参数", async () => {
    await listFiles("sp 1");
    expect(calls.get.mock.calls[0][0]).toBe("/assistant/files?space_id=sp%201");
    await listFiles(null);
    expect(calls.get.mock.calls[1][0]).toBe("/assistant/files");
  });

  it("详情、保存、回滚、标记、删除都走 /assistant/files/{id}", async () => {
    await fileDetail("F");
    expect(calls.get.mock.calls[0][0]).toBe("/assistant/files/F");
    await saveOffice("F", BYTES, "a.xlsx", { base_version: 2, edit_id: "edit-0001" } as never);
    expect(calls.request.mock.calls[0][0]).toBe("/assistant/files/F");
    expect(calls.request.mock.calls[0][1].method).toBe("PUT");
    expect(metaOf(calls.request.mock.calls[0][1].body)).toMatchObject({ base_version: 2 });
    await rollbackFile("F", 1);
    expect(calls.post.mock.calls[0]).toEqual(["/assistant/files/F/rollback", { version: 1 }]);
    await markFileVersion("F", 2, true);
    expect(calls.put.mock.calls[0]).toEqual([
      "/assistant/files/F/versions/2/mark",
      { marked: true },
    ]);
    await deleteFile("F");
    expect(calls.request.mock.calls[1]).toEqual(["/assistant/files/F", { method: "DELETE" }]);
  });

  it("取字节带登录信息，不成功就抛", async () => {
    calls.fetchWithAuth.mockResolvedValue(new Response(BYTES, { status: 200 }));
    expect(Array.from(await officeFile("F", 3))).toEqual([80, 75, 3, 4]);
    expect(calls.fetchWithAuth.mock.calls[0][0]).toBe("/api/v1/assistant/files/F/versions/3/file");
    calls.fetchWithAuth.mockResolvedValue(new Response("", { status: 404 }));
    await expect(officeFile("F", 9)).rejects.toThrow("404");
  });

  it("导入老格式由服务端官方命令行转换：GBK 的 CSV 先转成 UTF-8 再交上去，回字节和提示", async () => {
    const gbk = new Uint8Array([0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0x31, 0x0a]);
    calls.fetchWithAuth.mockResolvedValue(
      new Response(BYTES, {
        status: 200,
        headers: { "x-shuzi-convert-notes": encodeURIComponent('["ODS data-only import"]') },
      }),
    );
    const out = await convertOffice(gbk, "csv");
    expect(Array.from(out.bytes)).toEqual([80, 75, 3, 4]);
    expect(out.notes).toEqual(["ODS data-only import"]);
    const [url, init] = calls.fetchWithAuth.mock.calls[0];
    expect(url).toBe("/api/v1/assistant/files/convert");
    const body = init.body as FormData;
    expect(body.get("from")).toBe("csv");
    expect(await (body.get("file") as Blob).text()).toBe("名称,1\n");
    calls.fetchWithAuth.mockResolvedValue(
      Response.json({ error: { message: "服务端执行器不可用" } }, { status: 503 }),
    );
    await expect(convertOffice(BYTES, "xls")).rejects.toThrow("服务端执行器不可用");
  });

  it("缓存键按文件，不按会话", () => {
    expect(officeKey("F")).toEqual(["assistant", "file", "F"]);
    expect(filesKey("sp1")).toEqual(["assistant", "files", "sp1"]);
  });
});
