








import { findUnique, insertionFor } from "./fuzzy-text";

export type EditOp =
  | { op: "add"; path: string; value: unknown }
  | { op: "replace"; path: string; value: unknown }
  | { op: "remove"; path: string }
  | { op: "replace_text"; path: string; old: string; new: string };

export type ApplyResult =
  { ok: true; value: unknown } | { ok: false; error: string; index: number };


export type ApplyWithUndo =
  { ok: true; value: unknown; undo: EditOp[] } | { ok: false; error: string; index: number };


const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const INDEX = /^(0|[1-9]\d*)$/;

class OpError extends Error {}

type Container = Record<string, unknown> | unknown[];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isContainer = (value: unknown): value is Container => Array.isArray(value) || isRecord(value);
const has = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

function parsePointer(path: string): { raw: string[]; keys: string[] } {
  if (!path.startsWith("/") || path === "/") {
    throw new OpError(`路径「${path}」不对：要以 / 开头，而且不能是根`);
  }
  const raw = path.slice(1).split("/");
  if (raw.some((segment) => segment === "")) {
    throw new OpError(`路径「${path}」不对：不能有空的一段（连着两个 /）`);
  }
  if (/~(?![01])/.test(path)) {
    throw new OpError(`路径「${path}」不对：~ 只能写成 ~0（表示 ~）或 ~1（表示 /）`);
  }

  return { raw, keys: raw.map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~")) };
}

const prefix = (raw: string[], through: number) => `/${raw.slice(0, through + 1).join("/")}`;
const withLastSegment = (raw: string[], segment: string) =>
  `/${[...raw.slice(0, -1), segment].join("/")}`;


const indexIn = (key: string, limit: number) =>
  INDEX.test(key) && Number(key) < limit ? Number(key) : -1;

function descend(node: unknown, key: string, raw: string[], at: number): unknown {
  if (FORBIDDEN.has(key)) throw new OpError(`路径「${prefix(raw, at)}」里的 ${key} 不允许使用`);
  if (!isContainer(node)) {
    throw new OpError(
      `路径「${prefix(raw, at)}」走不通：「${at === 0 ? "/" : prefix(raw, at - 1)}」不是对象或数组`,
    );
  }
  if (Array.isArray(node)) {
    const index = indexIn(key, node.length);
    if (index < 0) throw new OpError(`路径「${prefix(raw, at)}」不存在`);
    return node[index];
  }
  if (!has(node, key)) throw new OpError(`路径「${prefix(raw, at)}」不存在`);
  return node[key];
}

function replaceText(current: unknown, path: string, op: { old: string; new: string }): string {
  if (typeof current !== "string") {
    throw new OpError(`路径「${path}」的值不是字符串，replace_text 只能改字符串里的文字`);
  }
  const shown = op.old.slice(0, 40);
  const match = findUnique(current, op.old);
  if (match.kind === "none") {
    throw new OpError(
      `路径「${path}」的字符串里找不到「${shown}」（已经忽略行尾空白、换行符、引号和横线的写法差异，仍然不一样：先重新读取，照原文写）`,
    );
  }
  if (match.kind === "many") {
    throw new OpError(
      `路径「${path}」的字符串里「${shown}」出现了多处，不唯一：带上前后的文字使它唯一`,
    );
  }

  return (
    current.slice(0, match.start) + insertionFor(current, match, op.new) + current.slice(match.end)
  );
}

function applyOne(root: unknown, op: EditOp, undo: EditOp[]): void {
  const { raw, keys } = parsePointer(op.path);
  const last = keys.length - 1;
  let parent = root;
  for (let at = 0; at < last; at += 1) parent = descend(parent, keys[at], raw, at);
  const key = keys[last];
  if (FORBIDDEN.has(key)) throw new OpError(`路径「${op.path}」里的 ${key} 不允许使用`);
  if (!isContainer(parent)) {
    throw new OpError(
      `路径「${op.path}」走不通：「${last === 0 ? "/" : prefix(raw, last - 1)}」不是对象或数组`,
    );
  }
  const value = "value" in op ? structuredClone(op.value) : undefined;

  if (Array.isArray(parent)) {
    if (key === "-" && op.op !== "add") {
      throw new OpError(`路径「${op.path}」里的 - 只能用在 add（追加到末尾）上`);
    }
    const at =
      op.op === "add"
        ? key === "-"
          ? parent.length
          : indexIn(key, parent.length + 1)
        : indexIn(key, parent.length);
    if (at < 0) {
      throw new OpError(
        `路径「${op.path}」的下标不对：要是 0 到 ${op.op === "add" ? parent.length : parent.length - 1} 的整数（不带前导零）`,
      );
    }

    const here = withLastSegment(raw, String(at));
    if (op.op === "add") {
      parent.splice(at, 0, value);
      undo.push({ op: "remove", path: here });
    } else if (op.op === "replace") {
      undo.push({ op: "replace", path: here, value: parent[at] });
      parent[at] = value;
    } else if (op.op === "remove") {
      const [removed] = parent.splice(at, 1);
      undo.push({ op: "add", path: here, value: removed });
    } else {
      const before = parent[at];
      parent[at] = replaceText(before, op.path, op);
      undo.push({ op: "replace", path: here, value: before });
    }
    return;
  }

  if (op.op === "add") {
    undo.push(
      has(parent, key)
        ? { op: "replace", path: op.path, value: parent[key] }
        : { op: "remove", path: op.path },
    );
    parent[key] = value;
    return;
  }
  if (!has(parent, key)) throw new OpError(`路径「${op.path}」不存在，${op.op} 只能用在已有的值上`);
  const before = parent[key];
  if (op.op === "replace") {
    parent[key] = value;
    undo.push({ op: "replace", path: op.path, value: before });
  } else if (op.op === "remove") {
    delete parent[key];
    undo.push({ op: "add", path: op.path, value: before });
  } else {
    parent[key] = replaceText(before, op.path, op);
    undo.push({ op: "replace", path: op.path, value: before });
  }
}


export function applyOpsWithUndo(definition: unknown, ops: EditOp[]): ApplyWithUndo {
  if (ops.length === 0) return { ok: false, error: "没有要套用的改动", index: 0 };
  if (!isContainer(definition)) return { ok: false, error: "这份资源的定义不是对象", index: 0 };
  const root = structuredClone(definition);
  const undo: EditOp[] = [];
  for (let index = 0; index < ops.length; index += 1) {
    try {
      applyOne(root, ops[index], undo);
    } catch (error) {
      if (!(error instanceof OpError)) throw error;
      return {
        ok: false,
        error: `第 ${index + 1} 条改动（${ops[index].op}）：${error.message}`,
        index,
      };
    }
  }

  return { ok: true, value: root, undo: structuredClone(undo).reverse() };
}


export function applyOps(definition: unknown, ops: EditOp[]): ApplyResult {
  const applied = applyOpsWithUndo(definition, ops);
  return applied.ok ? { ok: true, value: applied.value } : applied;
}


export function previewOp(definition: unknown, op: EditOp): { before: unknown } {
  try {
    const { raw, keys } = parsePointer(op.path);
    let node: unknown = definition;
    for (let at = 0; at < keys.length; at += 1) node = descend(node, keys[at], raw, at);
    return { before: node };
  } catch (error) {
    if (error instanceof OpError) return { before: undefined };
    throw error;
  }
}

const definedKeys = (object: Record<string, unknown>) =>
  Object.keys(object).filter((key) => object[key] !== undefined);


export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameJson(item, b[i]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = definedKeys(a);
    return (
      keys.length === definedKeys(b).length &&
      keys.every((key) => has(b, key) && sameJson(a[key], b[key]))
    );
  }
  return false;
}
