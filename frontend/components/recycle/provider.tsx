"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { createContext, useContext, useState } from "react";
import { DeleteDialog, type DeleteTarget } from "./delete-dialog";
type Deletion = DeleteTarget & { onDeleted?: () => void | Promise<void> };
const Context = createContext<(target: Deletion) => void>(() => {
  throw new Error(translate("host:m_e02a2de8061d"));
});
export function DeleteProvider({ children }: { children: React.ReactNode }) {
  const { locale: uiLocale } = useLocale();

  const [target, setTarget] = useState<Deletion | null>(null);
  return (
    <Context.Provider value={setTarget}>
      {children}
      {target && (
        <DeleteDialog
          key={target.path}
          target={target}
          onClose={() => setTarget(null)}
          onDeleted={target.onDeleted}
        />
      )}
    </Context.Provider>
  );
}
export const useDeleteAsset = () => useContext(Context);
