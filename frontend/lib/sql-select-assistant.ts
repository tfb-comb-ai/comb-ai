








import { qualifiedName } from "./sql/source";

export interface AssistantColumn {

  name: string;

  as: string;
}


export interface AssistantInput {
  database?: string | null;
  table: string;
}

export type AssistantProblem = "empty" | "blank" | "duplicate";


export function assistantProblem(columns: AssistantColumn[]): AssistantProblem | null {
  if (!columns.length) return "empty";
  if (columns.some((column) => !column.as.trim())) return "blank";
  const seen = new Set<string>();
  for (const column of columns) {
    const key = column.as.trim().toLowerCase();
    if (seen.has(key)) return "duplicate";
    seen.add(key);
  }
  return null;
}

const ident = (name: string) => qualifiedName("duckdb", null, name);

export function selectSql(input: AssistantInput, columns: AssistantColumn[]): string {
  const list = columns
    .map((column) => {
      const as = column.as.trim();
      return as === column.name ? ident(column.name) : `${ident(column.name)} AS ${ident(as)}`;
    })
    .join(",\n  ");
  return `SELECT\n  ${list}\nFROM ${qualifiedName("duckdb", input.database ?? null, input.table)}`;
}
