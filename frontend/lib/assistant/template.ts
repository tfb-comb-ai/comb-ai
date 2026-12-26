



import type { MenuItem } from "@/lib/assistant.gen";


export function parseCommandArgs(argsString: string): string[] {
  const args: string[] = [];
  let current = "";
  let hasToken = false;
  let inQuote: string | null = null;
  for (const char of argsString) {
    if (inQuote) {
      if (char === inQuote) inQuote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      inQuote = char;
      hasToken = true;
    } else if (/\s/.test(char)) {
      if (hasToken) {
        args.push(current);
        current = "";
        hasToken = false;
      }
    } else {
      current += char;
      hasToken = true;
    }
  }
  if (hasToken) args.push(current);
  return args;
}


export function substituteArgs(content: string, args: string[]): string {
  const all = args.join(" ");
  return content.replace(
    /\$\{(\d+|@):-([^}]*)\}|\$(@|\d+)/g,
    (_match, defaultTarget?: string, defaultValue?: string, simple?: string) => {
      if (defaultTarget) {
        const value = defaultTarget === "@" ? all : args[Number(defaultTarget) - 1];
        return value ? value : (defaultValue ?? "");
      }
      if (simple === "@") return all;
      return args[Number(simple) - 1] ?? "";
    },
  );
}


export function slashQuery(draft: string): string | null {
  const match = /^\/(\S*)$/.exec(draft);
  return match ? match[1]! : null;
}


export function expandSlash(
  draft: string,
  menu: readonly { name: string; kind: string; body?: string | null }[],
): { text: string; template: string } | null {
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(draft.trim());
  if (!match) return null;
  const item = menu.find((m) => m.kind === "template" && m.name === match[1]);
  if (!item?.body) return null;
  return { text: substituteArgs(item.body, parseCommandArgs(match[2] ?? "")), template: item.name };
}


export function filterMenu<T extends Pick<MenuItem, "name" | "description">>(
  items: readonly T[],
  query: string,
): T[] {
  const q = query.toLowerCase();
  const starts = items.filter((i) => i.name.toLowerCase().startsWith(q));
  const contains = items.filter(
    (i) =>
      !starts.includes(i) &&
      (i.name.toLowerCase().includes(q) || i.description.toLowerCase().includes(q)),
  );
  return [...starts, ...contains];
}





export function slashView<T extends Pick<MenuItem, "name" | "description">>(
  draft: string,
  menu: readonly T[] | undefined,
  closed: string | null,
): { items: T[]; empty: "none" | "no-match" | null } | null {
  const query = slashQuery(draft);
  if (query === null || closed === draft || menu === undefined) return null;
  const items = filterMenu(menu, query);
  return { items, empty: menu.length === 0 ? "none" : items.length === 0 ? "no-match" : null };
}
