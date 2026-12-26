import { describe, expect, it } from "vitest";

import { batchPeople, directoryPickId, splitDirectoryPicks } from "./member-batch";

describe("batchPeople", () => {
  it("选中的和粘贴的合在一起、去重，粘贴的按换行 / 逗号 / 分号 / 空白拆开", () => {
    expect(batchPeople(["u1"], "a@x.com\nzhang, li；wang  u1\r\n\n、zhao")).toEqual([
      "u1",
      "a@x.com",
      "zhang",
      "li",
      "wang",
      "zhao",
    ]);
  });

  it("什么都没有就是空的", () => {
    expect(batchPeople([], "  \n , ")).toEqual([]);
  });
});

describe("splitDirectoryPicks", () => {
  it("目录中的人拆成 directory_people，只带编号；账号编号原样", () => {
    expect(
      splitDirectoryPicks([
        "u1",
        directoryPickId("entra-1", "oid-a"),
        directoryPickId("a:b", "on_x"),
      ]),
    ).toEqual({
      accounts: ["u1"],
      directory: [
        { provider_id: "entra-1", id: "oid-a" },
        { provider_id: "a:b", id: "on_x" },
      ],
    });
  });

  it("形状不对的 dir: 当普通账号编号交给服务端去认", () => {
    expect(splitDirectoryPicks(["dir:", "dir:x:"]).accounts).toEqual(["dir:", "dir:x:"]);
  });
});
