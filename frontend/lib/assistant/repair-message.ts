




import { t } from "./edit-text";

export type RepairIssue = { path: string; message: string; severity: string };

const MAX_LISTED = 10;
const MAX_MESSAGE = 200;

const oneLine = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_MESSAGE ? `${flat.slice(0, MAX_MESSAGE)}…` : flat;
};


export function repairMessage(
  kind: "model" | "dataset",
  code: string,
  issues: RepairIssue[],
): string | null {
  const errors = issues.filter((issue) => issue.severity === "error");
  if (errors.length === 0) return null;
  const kindName = kind === "model" ? t.kindModel() : t.kindDataset();
  const lines = errors
    .slice(0, MAX_LISTED)
    .map((e) => `- ${oneLine(e.path)}：${oneLine(e.message)}`);
  const rest = errors.length - MAX_LISTED;
  return [
    t.repairHead(kindName, code),
    t.repairDataNote(),
    ...lines,
    ...(rest > 0 ? [t.repairMore(rest)] : []),
  ].join("\n");
}
