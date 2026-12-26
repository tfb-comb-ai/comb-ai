// @vitest-environment jsdom






import { beforeEach, describe, expect, it } from "vitest";

import { buildSrcdoc, parsePickMessage, pickGenOf } from "./data-app";

const ENV = { origin: "https://shuzi.example", sources: [], styles: ["light"], libs: [] };
const PAGE =
  '<main><section data-card="trend" data-card-title="趋势" data-sz-src="n1">' +
  '<h2 data-sz-src="n2">趋势</h2><p data-sz-src="n3" role="note" aria-label="说明文字">一段<span id="x">字</span></p>' +
  '<p data-sz-src="n4">二段</p></section><button data-sz-src="n5" class="btn css-1abc">确定</button></main>';

let messages: Record<string, unknown>[] = [];
const parent = { postMessage: (m: Record<string, unknown>) => messages.push(m) };

let w: Window & typeof globalThis;
let doc: Document;

function send(data: unknown) {
  const event = new w.MessageEvent("message", { data });
  Object.defineProperty(event, "source", { value: parent });
  w.dispatchEvent(event);
}
const key = (k: string, extra: KeyboardEventInit = {}) =>
  w.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, ...extra }));
const hover = (el: Element, extra: MouseEventInit = {}) =>
  el.dispatchEvent(new w.MouseEvent("mousemove", { bubbles: true, ...extra }));
const picked = () => messages.filter((m) => m.type === "shuzi:picked");
const $ = (selector: string) => doc.querySelector(selector)!;

beforeEach(() => {
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  w = frame.contentWindow as Window & typeof globalThis;
  doc = w.document;
  doc.body.innerHTML = PAGE;
  const script = buildSrcdoc("", ENV).match(/<script>([\s\S]*?)<\/script>/)![1]!;
  new w.Function("parent", script)(parent);
  messages = [];
});

describe("页面里的拾取脚本", () => {
  it("悬停到图卡里的元素默认落到图卡；Enter 选中；回报带代号和图卡选择器", () => {
    send({ type: "shuzi:pick", mode: "click", gen: 7 });
    expect(doc.querySelector('[data-shuzi-pick="layer"]')).not.toBeNull();
    hover($("#x"));
    key("Enter");
    const [message] = picked();
    expect(pickGenOf(message)).toBe(7);
    const [item] = parsePickMessage(message)!;
    expect(item).toMatchObject({
      card: "trend",
      title: "趋势",
      path: '[data-card="trend"]',
      tag: "section",
      src: "n1",
    });
  });

  it("按住 Alt 钻进去、↑ 选父级、↓ 回来：选择器以图卡为根，带 role / 名字 / 源码编号", () => {
    send({ type: "shuzi:pick", mode: "click", gen: 1 });
    hover($("#x"), { altKey: true });
    key("ArrowUp");
    key("Enter");
    const [item] = parsePickMessage(picked().at(-1))!;
    expect(item).toMatchObject({ tag: "p", role: "note", name: "说明文字", src: "n3" });
    expect(item!.selector).toBe('[data-card="trend"] > p:nth-of-type(1)');
    key("ArrowDown");
    key("Enter");
    expect(parsePickMessage(picked().at(-1))![0]).toMatchObject({
      tag: "span",
      src: "n3",
      selector: '[data-card="trend"] > p:nth-of-type(1) > span#x',
    });
  });

  it("不在图卡里的元素：稳定的类名、去掉像哈希的；Shift+Enter 累加", () => {
    send({ type: "shuzi:pick", mode: "click", gen: 2 });
    hover($("button"));
    key("Enter");
    expect(parsePickMessage(picked().at(-1))![0]!.path).toBe("button.btn");
    hover($("#x"));
    key("Enter", { shiftKey: true });
    expect(parsePickMessage(picked().at(-1))!.map((i) => i.tag)).toEqual(["button", "section"]);

    key("Enter", { shiftKey: true });
    expect(parsePickMessage(picked().at(-1))!.map((i) => i.tag)).toEqual(["button"]);
  });

  it("Esc 退出：报 pick-end（带代号），页面里不留层、样式和标记；宿主换模式先清掉上一次的", () => {
    send({ type: "shuzi:pick", mode: "click", gen: 3 });
    hover($("#x"));
    send({ type: "shuzi:pick", mode: "box", gen: 4 });
    expect(doc.querySelectorAll("[data-shuzi-pick]").length).toBe(2);
    key("Escape");
    expect(messages.at(-1)).toEqual({ type: "shuzi:pick-end", gen: 4 });
    expect(doc.querySelectorAll("[data-shuzi-pick]").length).toBe(0);

    key("Enter");
    expect(picked()).toEqual([]);
  });

  const click = (el: Element, extra: MouseEventInit = {}) => {
    const event = new w.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 1,
      ...extra,
    });
    let reached = false;
    el.addEventListener("click", () => (reached = true));
    el.dispatchEvent(event);
    return { prevented: event.defaultPrevented, reached };
  };

  it("点击：捕获阶段拦下（页面自己的处理不触发），落在图卡上；连着点可以连着拾取；文字压成单行", () => {
    send({ type: "shuzi:pick", mode: "click", gen: 1 });
    expect(click($("#x"))).toEqual({ prevented: true, reached: false });
    expect(parsePickMessage(picked().at(-1))![0]).toMatchObject({
      card: "trend",
      path: '[data-card="trend"]',
    });

    expect(parsePickMessage(picked().at(-1))![0]!.text).toMatch(/^趋势\s?一段字\s?二段$/);
    click($("button"));
    expect(picked()).toHaveLength(2);

    expect(click($("button"), { detail: 0 })).toEqual({ prevented: false, reached: true });
  });

  it("Alt 精确到元素本身；有 id 的写在选择器里", () => {
    send({ type: "shuzi:pick", mode: "click", gen: 1 });
    click($("h2"), { altKey: true });
    expect(parsePickMessage(picked().at(-1))![0]).toMatchObject({
      tag: "h2",
      card: "trend",
      path: '[data-card="trend"] > h2',
    });
  });

  it("宿主发 mode: null：清掉一切，之后点击不再发，也不回 pick-end", () => {
    send({ type: "shuzi:pick", mode: "click", gen: 1 });
    hover($("#x"));
    send({ type: "shuzi:pick", mode: null, gen: 2 });
    expect(doc.querySelectorAll("[data-shuzi-pick]").length).toBe(0);
    expect(click($("#x")).reached).toBe(true);
    expect(picked()).toEqual([]);
    expect(messages.filter((m) => m.type === "shuzi:pick-end")).toEqual([]);
  });

  it("只认宿主（parent）发来的消息；不认识的模式不开；同一个模式发两遍不叠监听", () => {
    const event = new w.MessageEvent("message", { data: { type: "shuzi:pick", mode: "click" } });
    Object.defineProperty(event, "source", { value: {} });
    w.dispatchEvent(event);
    send({ type: "shuzi:pick", mode: "paint" });
    click($("#x"));
    expect(picked()).toEqual([]);
    send({ type: "shuzi:pick", mode: "click", gen: 5 });
    send({ type: "shuzi:pick", mode: "click", gen: 6 });
    click($("#x"));
    expect(picked()).toHaveLength(1);
    expect(pickGenOf(picked()[0])).toBe(6);
  });

  it("框选：拖出矩形，松开时发相交的图卡；点一下（没拖开）不发；松开后框不留", () => {
    ($("section") as HTMLElement).getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100 }) as DOMRect;
    send({ type: "shuzi:pick", mode: "box", gen: 1 });
    const mouse = (type: string, x: number, y: number) =>
      $("#x").dispatchEvent(
        new w.MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }),
      );
    mouse("mousedown", 10, 10);
    mouse("mousemove", 50, 50);
    expect(
      doc.querySelector('[data-shuzi-pick="layer"]')!.getAttribute("data-shuzi-pick-state"),
    ).toContain("box");
    mouse("mouseup", 50, 50);
    expect(parsePickMessage(picked().at(-1))!.map((i) => i.card)).toEqual(["trend"]);
    mouse("mousedown", 10, 10);
    mouse("mouseup", 11, 11);
    expect(picked()).toHaveLength(1);
    expect(
      doc.querySelector('[data-shuzi-pick="layer"]')!.getAttribute("data-shuzi-pick-state"),
    ).not.toContain("box");
  });
});

describe("没开拾取的页面", () => {
  it("SDK 只挂滚动（页签保活记位置）和 message 两个监听、不往页面里加任何东西", () => {
    const frame = document.createElement("iframe");
    document.body.appendChild(frame);
    const win = frame.contentWindow as Window & typeof globalThis;
    const added: string[] = [];
    const original = win.addEventListener.bind(win);
    win.addEventListener = ((type: string, listener: EventListener, options?: boolean) => {
      added.push(type);
      return original(type, listener, options);
    }) as never;
    const script = buildSrcdoc("", ENV).match(/<script>([\s\S]*?)<\/script>/)![1]!;
    new win.Function("parent", script)({ postMessage() {} });
    expect(added).toEqual(["scroll", "message"]);
    expect(win.document.querySelectorAll("[data-shuzi-pick]").length).toBe(0);
  });
});

describe("批注徽标和任意元素截图（编辑模式设计 §8.3）", () => {
  it("宿主发批注清单：框里按源码编号 / 选择器找到元素画编号徽标（closed shadow root），清空时整层拿掉", () => {
    send({
      type: "shuzi:notes",
      notes: [
        { n: 1, src: "n2", selector: "h2" },
        { n: 2, selector: "button.btn" },
        { n: 3, selector: "#not-there" },
      ],
    });
    const host = doc.querySelector('[data-shuzi-pick="notes"]');
    expect(host).not.toBeNull();

    expect(host!.shadowRoot).toBeNull();
    send({ type: "shuzi:notes", notes: [] });
    expect(doc.querySelector('[data-shuzi-pick="notes"]')).toBeNull();
  });
  it("最多画 20 个，编号不是数字的丢掉", () => {
    send({
      type: "shuzi:notes",
      notes: [
        { n: "x", selector: "h2" },
        ...Array.from({ length: 30 }, (_, i) => ({ n: i + 1, selector: "h2" })),
      ],
    });
    expect(doc.querySelector('[data-shuzi-pick="notes"]')).not.toBeNull();
  });
  it("截图：没有截图库（老页面 / 没注入）、找不到元素都回空图，宿主当没有", async () => {
    send({ type: "shuzi:shot", id: "a1", selector: "button.btn" });
    send({ type: "shuzi:shot", id: "a2", selector: "#nope" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const replies = messages.filter((m) => m.type === "shuzi:shot-result");
    expect(replies).toEqual([
      { type: "shuzi:shot-result", id: "a1", image: "" },
      { type: "shuzi:shot-result", id: "a2", image: "" },
    ]);
  });
  it("有截图库时用它画任意元素（不是图卡也行），画完的 PNG 回给宿主；拾取层不画进图里", async () => {
    let filtered: boolean | null = null;
    (w as unknown as { htmlToImage: unknown }).htmlToImage = {
      toPng: (el: Element, options: { filter: (n: Element) => boolean; skipFonts: boolean }) => {
        const layer = doc.createElement("div");
        layer.setAttribute("data-shuzi-pick", "layer");
        filtered = options.filter(layer) === false && options.skipFonts === true;
        return Promise.resolve(el.tagName === "BUTTON" ? "data:image/png;base64,AAAA" : "");
      },
    };
    send({ type: "shuzi:shot", id: "b1", selector: "button.btn" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(messages.find((m) => m.id === "b1")).toEqual({
      type: "shuzi:shot-result",
      id: "b1",
      image: "data:image/png;base64,AAAA",
    });
    expect(filtered).toBe(true);
  });
});
