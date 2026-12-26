







import type { MenuItem } from "@/lib/assistant.gen";
import { t } from "@/lib/assistant/text";

export type MenuEntry = {
  name: string;
  description: string;
  kind: "skill" | "template" | "command" | "style" | "analysis";
  scope: MenuItem["scope"] | "builtin";
  body?: string | null;

  args?: string;

  ref?: string;
};

export const COMMANDS = [
  "new",
  "compact",
  "export",
  "copy",
  "name",
  "fork",
  "model",
  "thinking",
] as const;
export type CommandName = (typeof COMMANDS)[number];

const command = (name: CommandName, description: string, args?: string): MenuEntry => ({
  name,
  description,
  kind: "command",
  scope: "builtin",
  ...(args ? { args } : {}),
});
const template = (name: string, description: string, args: string, body: string): MenuEntry => ({
  name,
  description,
  kind: "template",
  scope: "builtin",
  args,
  body,
});

export function presetEntries(): MenuEntry[] {
  return [
    command("new", t.cmdNew()),
    command("compact", t.cmdCompact(), t.cmdCompactArgs()),
    command("export", t.cmdExport()),
    command("copy", t.cmdCopy()),
    command("name", t.cmdName(), t.cmdNameArgs()),
    command("fork", t.cmdFork()),
    command("model", t.cmdModel(), t.cmdModelArgs()),
    command("thinking", t.cmdThinking(), t.cmdThinkingArgs()),
    template("trend", t.tplTrend(), t.tplTrendArgs(), t.tplTrendBody()),
    template("compare", t.tplCompare(), t.tplCompareArgs(), t.tplCompareBody()),
    template("top", t.tplTop(), t.tplTopArgs(), t.tplTopBody()),
    template("report", t.tplReport(), t.tplReportArgs(), t.tplReportBody()),
    template("explain", t.tplExplain(), t.tplExplainArgs(), t.tplExplainBody()),
    template("definition", t.tplDefinition(), t.tplDefinitionArgs(), t.tplDefinitionBody()),
  ];
}




export function withPresets(
  server: readonly MenuItem[] | undefined,
  styles: readonly { id: string; name: string; description: string }[] = [],
  analyses: readonly { id: string; name: string; description: string }[] = [],
): MenuEntry[] {
  const presets = presetEntries();
  const commands = presets.filter((p) => p.kind === "command");
  const reserved = new Set(commands.map((c) => c.name));
  const mine = (server ?? []).filter((item) => !reserved.has(item.name));
  const taken = new Set(mine.map((item) => item.name));
  const entries: MenuEntry[] = [
    ...commands,
    ...mine,
    ...presets.filter((p) => p.kind === "template" && !taken.has(p.name)),
  ];


  const used = new Set(entries.map((e) => e.name));
  const tags = (
    items: readonly { id: string; name: string; description: string }[],
    kind: "style" | "analysis",
  ): MenuEntry[] =>
    items
      .filter((item) => !used.has(item.name))
      .map((item) => ({
        name: item.name,
        description: item.description,
        kind,
        scope: "builtin",
        ref: item.id,
      }));
  return [...entries, ...tags(styles, "style"), ...tags(analyses, "analysis")];
}


export function commandOf(
  draft: string,
  entries: readonly MenuEntry[],
): { name: CommandName; args: string } | null {
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(draft.trim());
  if (!match) return null;
  const entry = entries.find((e) => e.kind === "command" && e.name === match[1]);
  return entry ? { name: entry.name as CommandName, args: (match[2] ?? "").trim() } : null;
}
