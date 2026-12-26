/* SHUZI-PATCH



 */
import { createContext, useContext, type ReactNode } from "react";

export type ReportHeaderSlots = { start?: ReactNode; end?: ReactNode };

const Ctx = createContext<ReportHeaderSlots | null>(null);

export function ReportHeaderProvider({
  slots,
  children,
}: {
  slots: ReportHeaderSlots;
  children: ReactNode;
}) {
  return <Ctx.Provider value={slots}>{children}</Ctx.Provider>;
}

export function ReportHeaderStart() {
  return <>{useContext(Ctx)?.start ?? null}</>;
}

export function ReportHeaderEnd() {
  return <>{useContext(Ctx)?.end ?? null}</>;
}


export function useHasReportHeader(): boolean {
  return useContext(Ctx) !== null;
}
