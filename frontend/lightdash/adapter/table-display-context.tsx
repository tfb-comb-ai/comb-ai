"use client";

import { createContext, useContext, useMemo, type PropsWithChildren } from "react";
import { getTableDisplay } from "./table-display";
import classes from "./table-display.module.css";

const TableDisplayContext = createContext(getTableDisplay());
export const tableDisplayClassName = classes.scope;
export const useTableDisplay = () => useContext(TableDisplayContext);

export function TableDisplayProvider({
  fontSize,
  children,
}: PropsWithChildren<{ fontSize?: unknown }>) {
  const display = useMemo(() => getTableDisplay(fontSize), [fontSize]);
  return <TableDisplayContext.Provider value={display}>{children}</TableDisplayContext.Provider>;
}
