"use client";


import { useSyncExternalStore } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useLocale } from "@/i18n/provider";
import { t } from "@/lib/draft-text";
import {
  currentSaveConflict,
  settleSaveConflict,
  subscribeSaveConflict,
} from "@/lib/save-conflict";

export function SaveConflictHost() {
  useLocale();
  const state = useSyncExternalStore(subscribeSaveConflict, currentSaveConflict, () => null);
  return (
    <AlertDialog
      open={state !== null}

      onOpenChange={(open) => {
        if (!open) settleSaveConflict("cancel");
      }}
    >
      {state && (
        <AlertDialogContent data-testid="save-conflict">
          <AlertDialogHeader>
            <AlertDialogTitle>{t.conflictTitle()}</AlertDialogTitle>
            <AlertDialogDescription>{t.conflictBody()}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>

            <AlertDialogCancel onClick={() => settleSaveConflict("cancel")}>
              {t.conflictKeep()}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => settleSaveConflict("overwrite")}
            >
              {t.conflictOverwrite()}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
