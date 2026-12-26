









import MagicString from "magic-string";
import { parse, type DefaultTreeAdapterMap } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

export const SOURCE_MARK = "data-sz-src";


export type SourceTag = {
  src: string;
  name: string;

  start: number;
  end: number;

  attrs: Record<string, string>;
  ranges: Record<string, [number, number]>;

  inner: [number, number] | null;

  outerEnd: number;

  text: string | null;
};


const SKIP = new Set(["script", "style", "template", "noscript", "link", "meta", "title", "base"]);

const isElement = (node: Node): node is Element => "tagName" in node;

function walk(node: Node, inBody: boolean, out: Element[]) {
  if (!("childNodes" in node)) return;
  for (const child of node.childNodes) {
    if (!isElement(child)) continue;
    const name = child.tagName;
    if (SKIP.has(name)) continue;
    const body = inBody || name === "body";

    if (body && name !== "body" && child.sourceCodeLocation?.startTag) out.push(child);
    walk(child, body, out);
  }
}

function elements(html: string): Element[] {
  const tree = parse(html, { sourceCodeLocationInfo: true });
  const out: Element[] = [];
  walk(tree, false, out);
  return out.sort(
    (a, b) =>
      a.sourceCodeLocation!.startTag!.startOffset - b.sourceCodeLocation!.startTag!.startOffset,
  );
}

function toTag(element: Element, index: number): SourceTag {
  const location = element.sourceCodeLocation!;
  const start = location.startTag!;
  const attrs: Record<string, string> = {};
  const ranges: Record<string, [number, number]> = {};
  for (const attr of element.attrs) {
    if (attr.name in attrs) continue;
    attrs[attr.name] = attr.value;

    const at = (start as { attrs?: Record<string, { startOffset: number; endOffset: number }> })
      .attrs?.[attr.name];
    if (at) ranges[attr.name] = [at.startOffset, at.endOffset];
  }
  const textOnly =
    element.childNodes.length > 0 &&
    element.childNodes.every((child) => child.nodeName === "#text");
  return {
    src: `n${index + 1}`,
    name: element.tagName,
    start: start.startOffset,
    end: start.endOffset,
    attrs,
    ranges,
    inner: location.endTag ? [start.endOffset, location.endTag.startOffset] : null,
    outerEnd: location.endOffset,
    text: textOnly
      ? element.childNodes
          .map((child) => (child as DefaultTreeAdapterMap["textNode"]).value)
          .join("")
      : null,
  };
}






export const indexTags = (html: string): SourceTag[] =>
  elements(html).map((element, index) => {
    const tag = toTag(element, index);
    const own = tag.attrs[SOURCE_MARK];
    return own && /^n\d+$/.test(own) ? { ...tag, src: own } : tag;
  });

export const tagAt = (html: string, src: string): SourceTag | null =>
  indexTags(html).find((tag) => tag.src === src) ?? null;


export function ancestorsOf(html: string, src: string): SourceTag[] {
  const tags = indexTags(html);
  const self = tags.find((tag) => tag.src === src);
  if (!self) return [];
  return tags.filter(
    (tag) => tag !== self && tag.start < self.start && tag.inner && tag.outerEnd >= self.outerEnd,
  );
}


function attrSpan(html: string, range: [number, number]): [number, number] {
  let from = range[0];
  while (from > 0 && /\s/.test(html[from - 1]!)) from -= 1;
  return [from, range[1]];
}


const insertAt = (html: string, tag: SourceTag) =>
  html[tag.end - 2] === "/" ? tag.end - 2 : tag.end - 1;


export function stripMarks(html: string): string {
  if (!html.includes(SOURCE_MARK)) return html;
  const text = new MagicString(html);
  for (const tag of indexTags(html)) {
    const range = tag.ranges[SOURCE_MARK];
    if (range) text.remove(...attrSpan(html, range));
  }
  return text.toString();
}


export function annotate(html: string): string {
  const clean = stripMarks(html);
  const text = new MagicString(clean);
  for (const tag of indexTags(clean))
    text.appendLeft(insertAt(clean, tag), ` ${SOURCE_MARK}="${tag.src}"`);
  return text.toString();
}

export const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const escapeText = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");


export function parseStyle(style: string): [string, string][] {
  const out: [string, string][] = [];
  let depth = 0;
  let quote = "";
  let piece = "";
  const flush = () => {
    const at = piece.indexOf(":");
    if (at > 0) {
      const name = piece.slice(0, at).trim().toLowerCase();
      const value = piece.slice(at + 1).trim();
      if (name && value) out.push([name, value]);
    }
    piece = "";
  };
  for (const char of style) {
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === ";" && depth === 0) {
      flush();
      continue;
    }
    piece += char;
  }
  flush();
  return out;
}


export function mergeStyle(style: string, changes: Record<string, string | null>): string {
  const list = parseStyle(style);
  for (const [name, value] of Object.entries(changes)) {
    const at = list.findIndex(([key]) => key === name);
    if (value === null || value.trim() === "") {
      if (at >= 0) list.splice(at, 1);
    } else if (at >= 0) list[at] = [name, value.trim()];
    else list.push([name, value.trim()]);
  }
  return list.map(([name, value]) => `${name}: ${value}`).join("; ");
}


export type ElementChange = {
  attrs?: Record<string, string | null>;
  style?: Record<string, string | null>;
  text?: string;
  remove?: boolean;

  move?: { where: "before" | "after"; target: string };
};

const ATTR_NAME = /^[a-z][a-z0-9-]*$/;





export function applyChange(html: string, src: string, change: ElementChange): string {
  const tag = tagAt(html, src);
  if (!tag) throw new Error(`页面里找不到这个元素（${src}），可能已经被别处改过`);
  const text = new MagicString(html);
  if (change.remove) {
    text.remove(tag.start, tag.outerEnd);
    return text.toString();
  }
  if (change.move) return moveTag(html, tag, change.move);
  const attrs: Record<string, string | null> = { ...change.attrs };
  if (change.style) {
    const merged = mergeStyle(
      attrs.style !== undefined ? (attrs.style ?? "") : (tag.attrs.style ?? ""),
      change.style,
    );
    attrs.style = merged || null;
  }
  for (const [name, value] of Object.entries(attrs)) {
    if (!ATTR_NAME.test(name) || name.startsWith("on") || name === SOURCE_MARK)
      throw new Error(`不能在编辑模式里改 ${name} 这个属性`);
    const range = tag.ranges[name];
    if (value === null) {
      if (range) text.remove(...attrSpan(html, range));
      continue;
    }
    const written = `${name}="${escapeAttr(value)}"`;
    if (range) text.overwrite(range[0], range[1], written);

    else text.appendRight(insertAt(html, tag), ` ${written}`);
  }
  if (change.text !== undefined) {
    if (tag.text === null || !tag.inner) throw new Error("这个元素里面不只是文字，不能就地改文字");
    if (tag.inner[0] === tag.inner[1]) text.appendLeft(tag.inner[0], escapeText(change.text));
    else text.overwrite(tag.inner[0], tag.inner[1], escapeText(change.text));
  }
  return text.toString();
}


function moveTag(html: string, tag: SourceTag, to: { where: "before" | "after"; target: string }) {
  const target = tagAt(html, to.target);
  if (!target) throw new Error(`页面里找不到要挪到哪个元素旁边（${to.target}）`);
  if (target.start >= tag.start && target.outerEnd <= tag.outerEnd)
    throw new Error("不能把元素挪进它自己里面");
  const at = to.where === "before" ? target.start : target.outerEnd;
  if (at === tag.start || at === tag.outerEnd) return html;
  const text = new MagicString(html);
  text.move(tag.start, tag.outerEnd, at);
  return text.toString();
}
