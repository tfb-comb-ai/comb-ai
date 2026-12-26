








import TOOL_KINDS from "./tool-kinds.json";

export type UiPart = { type: string; [key: string]: unknown };







const CONTINUE_PART = "tool-continue_writing";
export function joinContinuations(parts: UiPart[]): UiPart[] {
  const out: UiPart[] = [];
  let joinNext = false;
  for (const part of parts) {
    if (part.type === CONTINUE_PART) {
      joinNext = true;
      continue;
    }
    const last = out[out.length - 1];
    if (joinNext && part.type === "text" && last?.type === "text") {
      out[out.length - 1] = { ...last, text: String(last.text ?? "") + String(part.text ?? "") };
    } else {
      out.push(part);
    }
    joinNext = false;
  }
  return out;
}



const INTERRUPTED_PLACEHOLDER =
  /tool execution was interrupted by an error\.?$|^(这一轮中途出错，这次调用没有结果（不是这个工具自己失败）。|这一步被中断了，没有执行完。)$/i;

export function collapseToolErrors(parts: UiPart[]): UiPart[] {
  const concreteTools = new Set(
    parts.flatMap((part) => {
      if (!part.type.startsWith("tool-") || part.state !== "output-error") return [];
      const error = String(part.errorText ?? "").trim();
      return INTERRUPTED_PLACEHOLDER.test(error) ? [] : [part.type.slice("tool-".length)];
    }),
  );
  const seen = new Set<string>();
  return parts.filter((part) => {
    if (!part.type.startsWith("tool-") || part.state !== "output-error") return true;
    const name = part.type.slice("tool-".length);
    const error = String(part.errorText ?? "").trim();
    if (INTERRUPTED_PLACEHOLDER.test(error)) {
      return !concreteTools.has(name);
    }
    const key = `${part.type}\n${JSON.stringify(part.input ?? null)}\n${error}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}


export type ToolKind = "read" | "write" | "interactive" | "visible" | "unknown";
export const toolKind = (name: string): ToolKind =>
  (TOOL_KINDS as Record<string, ToolKind>)[name] ?? "unknown";
const toolOf = (part: UiPart) => (part.type.startsWith("tool-") ? part.type.slice(5) : null);


const CARD_TOOLS = new Set([
  "make_chart",
  "write_artifact",
  "edit_artifact",
  "ask_user",
  "propose_edit",
  "propose_memory",
  "propose_component",
  "office_propose",
]);
const QUERY_TOOLS = new Set(["cube_query", "cube_compare"]);


function outsideTool(part: UiPart) {
  const name = toolOf(part);
  if (!name || part.state === "output-error") return false;
  const kind = toolKind(name);
  return CARD_TOOLS.has(name) || kind === "write" || kind === "interactive" || kind === "visible";
}


export type TodoItem = { id: string; text: string; status: "pending" | "in_progress" | "done" };
const TODO_PART = "tool-todo_write";
const TODO_STATUS = new Set(["pending", "in_progress", "done"]);

export function latestTodos(parts: UiPart[]): TodoItem[] | null {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.type !== TODO_PART || part.state !== "output-available") continue;
    const items = (part.output as { items?: unknown } | null)?.items;
    if (!Array.isArray(items)) continue;
    return items.flatMap((raw) => {
      const item = (raw ?? {}) as Record<string, unknown>;
      return typeof item.id === "string" &&
        typeof item.text === "string" &&
        typeof item.status === "string" &&
        TODO_STATUS.has(item.status)
        ? [{ id: item.id, text: item.text, status: item.status as TodoItem["status"] }]
        : [];
    });
  }
  return null;
}


export const withoutTodos = (parts: UiPart[]): UiPart[] =>
  parts.filter((part) => part.type !== TODO_PART || part.state === "output-error");

const isProcessStep = (part: UiPart) =>
  (part.type === "reasoning" && String(part.text ?? "").trim() !== "") ||
  (part.type.startsWith("tool-") && !outsideTool(part));

const isInvisible = (part: UiPart) =>
  part.type === "step-start" ||
  (part.type === "reasoning" && !isProcessStep(part)) ||
  (part.type.startsWith("data-") && part.type !== "data-steer");

export type ProcessGroup = { kind: "process"; parts: UiPart[] };
export type FoldedGroup = ProcessGroup | { kind: "part"; part: UiPart };






export function foldProcess(parts: UiPart[], streaming = false): FoldedGroup[] {
  const visible = parts.filter((p) => !isInvisible(p));
  let lastText = -1;
  visible.forEach((p, i) => {
    if (p.type === "text") lastText = i;
  });
  const out: FoldedGroup[] = [];
  let open: ProcessGroup | null = null;
  visible.forEach((part, i) => {
    const narration =
      part.type === "text" &&
      i + 1 < visible.length &&
      isProcessStep(visible[i + 1]) &&
      (streaming || i !== lastText);
    if (narration || isProcessStep(part)) {
      if (!open) out.push((open = { kind: "process", parts: [] }));
      open.parts.push(part);
    } else {
      open = null;
      out.push({ kind: "part", part });
    }
  });
  return out;
}


export function processStats(parts: UiPart[]) {
  const tools = parts.filter((p) => p.type.startsWith("tool-"));
  return {
    steps: tools.length,
    queries: tools.filter((p) => QUERY_TOOLS.has(toolOf(p) ?? "")).length,
  };
}
