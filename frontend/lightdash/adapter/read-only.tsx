/* SHUZI-PATCH






 */
import { createContext, useContext } from "react";


type Rule = { action: string | string[]; subject?: unknown };


export function readOnlyRules<T extends Rule>(rules: T[]): T[] {
  return rules.filter(
    (rule) =>
      [rule.action].flat().every((action) => action === "view") || rule.subject === "ExportCsv",
  );
}

export const ReportReadOnlyContext = createContext(false);

export function useReportReadOnly(): boolean {
  return useContext(ReportReadOnlyContext);
}
