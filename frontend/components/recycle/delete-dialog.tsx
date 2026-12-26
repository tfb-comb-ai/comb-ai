"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

export interface DeleteTarget {
  name: string;
  path: string;
  body?: unknown;
  permanent?: boolean;
  description?: string;
}

export function DeleteDialog({
  target,
  onClose,
  onDeleted,
}: {
  target: DeleteTarget;
  onClose: () => void;
  onDeleted?: () => void | Promise<void>;
}) {
  const { locale: uiLocale } = useLocale();

  const id = useId();
  const client = useQueryClient();
  const [recycle, setRecycle] = useState(!target.permanent);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    if (text !== "确认删除" || busy) return;
    setBusy(true);
    setError("");
    try {
      const query = new URLSearchParams({ recycle: String(recycle), confirmation: text });
      await api.request(target.path + (target.path.includes("?") ? "&" : "?") + query, {
        method: "DELETE",
        body: target.body,
      });
      await client.invalidateQueries();
      toast.success(recycle ? translate("host:m_ea8007d25b8d") : translate("host:m_449197b56ba0"));
      await onDeleted?.();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : translate("host:m_2026b0d30e91"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {translate("host:m_0ba78097d8ca")}
            {localizedRecordField(target, "name", uiLocale)}”？
          </DialogTitle>
          <DialogDescription>
            {target.description || translate("host:m_dc0fb39857bc")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {!target.permanent && (
            <Field orientation="horizontal">
              <Checkbox
                id={id + "-recycle"}
                checked={recycle}
                disabled={busy}
                onCheckedChange={(value) => setRecycle(value === true)}
              />
              <FieldLabel htmlFor={id + "-recycle"}>{translate("host:m_45e7fd42afe5")}</FieldLabel>
            </Field>
          )}
          <p className="text-muted-foreground text-sm">
            {recycle ? translate("host:m_95a3a1b5d09c") : translate("host:m_56ed3e403019")}
          </p>
          <Field>
            <FieldLabel htmlFor={id + "-confirm"}>{translate("host:m_fe43bc43c294")}</FieldLabel>
            <FieldDescription>{translate("host:m_5bfcba20f7a9")}</FieldDescription>
            <Button
              type="button"
              variant="outline"
              className="w-fit"
              disabled={busy}
              onClick={() => setText("确认删除")}
            >
              确认删除
            </Button>
            <Input
              id={id + "-confirm"}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={translate("host:m_d177729d4909")}
              disabled={busy}
              autoComplete="off"
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
          </Field>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {" "}
            {translate("host:m_2cd0f3be8738")}{" "}
          </Button>
          <Button
            variant="destructive"
            disabled={busy || text !== "确认删除"}
            onClick={() => void submit()}
          >
            {busy
              ? translate("host:m_4fd4f40094d4")
              : recycle
                ? translate("host:m_1fc67b262ac7")
                : translate("host:m_7aa6d0ef5feb")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
