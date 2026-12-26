"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";













const SlotContext = createContext<HTMLElement | null>(null);

export function NodeHeaderSlotProvider({
  target,
  children,
}: {
  target: HTMLElement | null;
  children: ReactNode;
}) {
  return <SlotContext.Provider value={target}>{children}</SlotContext.Provider>;
}


export function useNodeHeaderSlot() {
  return useState<HTMLElement | null>(null);
}

export function NodeHeaderSlot({ children }: { children: ReactNode }) {
  const target = useContext(SlotContext);
  return target ? createPortal(children, target) : null;
}
