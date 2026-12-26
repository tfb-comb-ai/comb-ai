"use client";

import { useSyncExternalStore } from "react";
import { TriangleAlert } from "lucide-react";
import { translate } from "@/i18n/runtime";
import { currentConfirm, settleConfirm, subscribeConfirm } from "@/lib/confirm";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export function ConfirmHost() {
  const state = useSyncExternalStore(subscribeConfirm, currentConfirm, () => null);
  return (
    <AlertDialog
      open={state !== null}

      onOpenChange={(open) => {
        if (!open) settleConfirm(false);
      }}
    >
      {state && (
        <AlertDialogContent>
          <AlertDialogHeader>
            {state.destructive && (
              <AlertDialogMedia className="bg-destructive/10 text-destructive">
                <TriangleAlert />
              </AlertDialogMedia>
            )}
            <AlertDialogTitle>{state.title}</AlertDialogTitle>
            {state.description && (
              <AlertDialogDescription>{state.description}</AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>

            <AlertDialogCancel onClick={() => settleConfirm(false)}>
              {state.cancelLabel ?? translate("common:cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant={state.destructive ? "destructive" : "default"}
              onClick={() => settleConfirm(true)}
            >
              {state.confirmLabel ?? translate("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
