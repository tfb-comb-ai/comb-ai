import { beforeEach, describe, expect, it, vi } from "vitest";


const invalidateQueries = vi.fn();
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({ invalidateQueries }),
  useMutation: (options: unknown) => options,
}));

import {
  useCreateCredential,
  useDeleteConnection,
  useDeleteCredential,
  useSaveConnection,
  useUpdateCredential,
} from "./hooks";




describe("连接、凭证存 / 删之后，空间的资源目录也重取", () => {
  beforeEach(() => invalidateQueries.mockClear());

  it.each([
    ["保存连接", useSaveConnection, "connections"],
    ["删除连接", useDeleteConnection, "connections"],
    ["新建凭证", useCreateCredential, "credentials"],
    ["修改凭证", useUpdateCredential, "credentials"],
    ["删除凭证", useDeleteCredential, "credentials"],
  ] as const)("%s", (_name, hook, own) => {
    (hook() as unknown as { onSuccess: () => void }).onSuccess();
    const keys = invalidateQueries.mock.calls.map(([arg]) => arg.queryKey);
    expect(keys).toContainEqual([own]);
    expect(keys).toContainEqual(["spaces"]);
  });
});
