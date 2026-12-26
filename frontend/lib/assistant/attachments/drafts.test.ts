import { describe, expect, it, vi } from "vitest";

import { createDrafts, MAX_ATTACHMENTS, MAX_FILE_BYTES, uploadForm, type Draft } from "./drafts";
import type { ParsedAttachment } from "./parse";
import type { AttachmentRef } from "./refs";

const file = (name: string, type = "text/plain", size = 3) =>
  new File([new Uint8Array(size)], name, { type });
const doc = (text = "内容"): ParsedAttachment => ({
  kind: "document",
  mediaType: "text/plain",
  text,
  images: [],
});
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(parse: (f: File) => Promise<ParsedAttachment> = async () => doc()) {
  const dropped = vi.fn();
  const tooBig = vi.fn();
  const drafts = createDrafts({ parse, onDropped: dropped, onTooBig: tooBig });
  return { drafts, dropped, tooBig };
}
const uploaded = (d: Draft): AttachmentRef => ({
  id: `id-${d.name}`,
  name: d.name,
  mediaType: d.parsed!.mediaType,
  size: d.size,
  kind: d.parsed!.kind,
  source: "upload",
});

describe("输入框里的附件", () => {
  it(`一条消息最多 ${MAX_ATTACHMENTS} 个，多出来的不加并告诉调用方几个；超过 50MB 的不收`, () => {
    const { drafts, dropped, tooBig } = setup();
    drafts.add(Array.from({ length: 12 }, (_, i) => file(`f${i}.txt`)));
    expect(drafts.items()).toHaveLength(MAX_ATTACHMENTS);
    expect(dropped).toHaveBeenCalledWith(2);
    drafts.add(
      [new File([], "huge.bin")].map((f) =>
        Object.defineProperty(f, "size", { value: MAX_FILE_BYTES + 1 }),
      ),
    );
    expect(tooBig).toHaveBeenCalledWith(["huge.bin"]);
    expect(drafts.items()).toHaveLength(MAX_ATTACHMENTS);
  });

  it("Excel 里内嵌的图片解析完成为单独的图片附件（名字带上表格文件名），也算在个数里", async () => {
    const images = Array.from({ length: 3 }, (_, i) => ({
      name: `image${i + 1}.png`,
      mediaType: "image/png",
      data: new Blob([new Uint8Array(4)], { type: "image/png" }),
    }));
    const parse = vi.fn(async (f: File) =>
      f.name.endsWith(".xlsx")
        ? { kind: "document" as const, mediaType: f.type, text: "<excel>", images }
        : { kind: "image" as const, mediaType: "image/png", images: [] },
    );
    const { drafts, dropped } = setup(parse);
    drafts.add(Array.from({ length: 7 }, (_, i) => file(`p${i}.txt`)));
    drafts.add([
      file("销售.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    ]);
    await flush();
    await flush();
    const names = drafts.items().map((d) => d.name);
    expect(names).toHaveLength(MAX_ATTACHMENTS);
    expect(names.slice(-3)).toEqual(["销售.xlsx", "销售.xlsx-image1.png", "销售.xlsx-image2.png"]);
    expect(dropped).toHaveBeenCalledWith(1);
    expect(drafts.items().at(-1)?.parsed?.kind).toBe("image");
  });

  it("上传按顺序等解析完；失败的那一个标出错并抛出，已上传的不再传第二次", async () => {
    const { drafts } = setup();
    drafts.add([file("a.txt"), file("b.txt")]);
    let fail = true;
    const upload = vi.fn(async (d: Draft) => {
      if (d.name === "b.txt" && fail) throw new Error("网络断了");
      return uploaded(d);
    });
    await expect(drafts.upload(upload)).rejects.toThrow("网络断了");
    expect(drafts.items().map((d) => d.status)).toEqual(["done", "failed"]);
    expect(drafts.items()[1]?.error).toBe("网络断了");
    fail = false;
    const refs = await drafts.upload(upload);
    expect(refs.map((r) => r.id)).toEqual(["id-a.txt", "id-b.txt"]);
    expect(upload.mock.calls.map(([d]) => d.name)).toEqual(["a.txt", "b.txt", "b.txt"]);
  });

  it("上传中、上传完从排队取回的附件不能被当成没传过；清掉只清这一批", async () => {
    const { drafts } = setup();
    const ref: AttachmentRef = {
      id: "x",
      name: "旧.png",
      mediaType: "image/png",
      size: 1,
      kind: "image",
      source: "upload",
    };
    drafts.restore([ref]);

    expect(drafts.items().map((d) => d.key)).toEqual(["x"]);
    drafts.restore([ref]);
    expect(drafts.items()).toHaveLength(1);
    drafts.add([file("新.txt")]);
    const upload = vi.fn(async (d: Draft) => uploaded(d));
    const refs = await drafts.upload(upload);
    expect(refs.map((r) => r.id)).toEqual(["x", "id-新.txt"]);
    expect(upload).toHaveBeenCalledTimes(1);
    drafts.add([file("后来.txt")]);
    drafts.drop(refs);
    expect(drafts.items().map((d) => d.name)).toEqual(["后来.txt"]);
  });

  it("解析抛错也不卡住：当成读不了的文件照样能传", async () => {
    const { drafts } = setup(async () => {
      throw new Error("坏了");
    });
    drafts.add([file("x.dat", "")]);
    await flush();
    expect(drafts.items()[0]?.parsed).toEqual({
      kind: "binary",
      mediaType: "application/octet-stream",
      images: [],
    });
  });
});

describe("uploadForm：上传的字段", () => {
  const draft = (name: string, f: File, parsed: ParsedAttachment): Draft => ({
    key: "k",
    name,
    size: f.size,
    status: "ready",
    file: f,
    parsed,
  });

  it("文档带解析出的文字和缩略图，类型用解析给的", () => {
    const f = file("说明.md", "");
    const form = uploadForm(
      draft("说明.md", f, {
        kind: "document",
        mediaType: "text/markdown",
        text: "# 标题",
        thumbnail: "data:image/png;base64,AA",
        images: [],
      }),
    );
    expect(form.get("kind")).toBe("document");
    expect(form.get("source")).toBe("upload");
    expect(form.get("text")).toBe("# 标题");
    expect(form.get("thumbnail")).toBe("data:image/png;base64,AA");
    const sent = form.get("file") as File;
    expect(sent.name).toBe("说明.md");
    expect(sent.type).toBe("text/markdown");
  });

  it("图片传转换后的那份（bmp → png，文件名跟着改），没有文字字段", () => {
    const png = new Blob([new Uint8Array(8)], { type: "image/png" });
    const form = uploadForm(
      draft("截图.bmp", file("截图.bmp", "image/bmp", 100), {
        kind: "image",
        mediaType: "image/png",
        normalized: png,
        images: [],
      }),
    );
    const sent = form.get("file") as File;
    expect(sent.name).toBe("截图.png");
    expect(sent.type).toBe("image/png");
    expect(sent.size).toBe(8);
    expect(form.get("kind")).toBe("image");
    expect(form.has("text")).toBe(false);
  });

  it("缩小过但类型没变的图片不改名", () => {
    const form = uploadForm(
      draft("大图.jpeg", file("大图.jpeg", "image/jpeg", 100), {
        kind: "image",
        mediaType: "image/jpeg",
        normalized: new Blob([new Uint8Array(2)], { type: "image/jpeg" }),
        images: [],
      }),
    );
    expect((form.get("file") as File).name).toBe("大图.jpeg");
  });

  it("排队取回的附件不受个数上限限制（已经传过了、排队里那条也没了，丢了就找不回来）；上限只拦再加", () => {
    const { drafts, dropped } = setup();
    drafts.add(Array.from({ length: 8 }, (_, i) => file(`f${i}.txt`)));
    const refs = Array.from({ length: 5 }, (_, i): AttachmentRef => ({
      id: `r${i}`,
      name: `r${i}.txt`,
      mediaType: "text/plain",
      size: 1,
    }));
    drafts.restore(refs);
    expect(
      drafts
        .items()
        .map((d) => d.ref)
        .filter(Boolean),
    ).toEqual(refs);
    expect(dropped).not.toHaveBeenCalled();
    drafts.add([file("more.txt")]);
    expect(drafts.items()).toHaveLength(13);
    expect(dropped).toHaveBeenCalledWith(1);
  });

  it("移除 Excel 时把从它里面拆出来的图片一起移除；单独移除图片不动 Excel", async () => {
    const image = { name: "image1.png", mediaType: "image/png", data: new Blob(["x"]) };
    const { drafts } = setup(async (f) =>
      f.name === "a.xlsx" ? { ...doc(), images: [image, { ...image, name: "image2.png" }] } : doc(),
    );
    drafts.add([file("a.xlsx"), file("b.txt")]);
    await flush();
    await flush();
    const names = () => drafts.items().map((d) => d.name);
    expect(names()).toEqual(["a.xlsx", "a.xlsx-image1.png", "a.xlsx-image2.png", "b.txt"]);
    drafts.remove(drafts.items()[1].key);
    expect(names()).toEqual(["a.xlsx", "a.xlsx-image2.png", "b.txt"]);
    drafts.remove(drafts.items()[0].key);
    expect(names()).toEqual(["b.txt"]);
  });
});
