"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

const CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  code: string;
  name: string;

  takenCodes: string[];

  takenNames: string[];
  onSubmit: (next: { code: string; name: string }) => void;
}








export function NodeRenameDialog({
  open,
  onOpenChange,
  code,
  name,
  takenCodes,
  takenNames,
  onSubmit,
}: Props) {
  const { locale: uiLocale } = useLocale();

  const [draftCode, setDraftCode] = useState(code);
  const [draftName, setDraftName] = useState(name);

  useEffect(() => {
    if (!open) return;
    setDraftCode(code);
    setDraftName(name);
  }, [open, code, name]);

  const codeTaken = draftCode !== code && takenCodes.includes(draftCode);
  const codeBad = !CODE_PATTERN.test(draftCode);
  const nameDuplicated = draftName !== name && takenNames.includes(draftName);
  const blocked = codeTaken || codeBad || !draftName.trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate("host:m_eca9fae87092")}</DialogTitle>
          <DialogDescription>{translate("host:m_4db9b64b5eef")}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="node-code">{translate("host:m_e66883ffd17e")}</FieldLabel>
            <Input
              id="node-code"
              className="figure"
              value={draftCode}
              onChange={(e) => setDraftCode(e.target.value.trim())}
            />
            <FieldDescription> {translate("host:m_ba969f69f8b3")} </FieldDescription>
            {codeBad ? (
              <p className="text-destructive text-xs"> {translate("host:m_0f7355a84118")} </p>
            ) : null}
            {codeTaken ? (
              <p className="text-destructive text-xs">{translate("host:m_3e024e4d1b21")}</p>
            ) : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="node-name">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
            <Input
              id="node-name"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
            />
            <FieldDescription>
              {" "}
              {translate("host:m_710f555f7ef8")}{" "}
              <span className="figure">{translate("host:m_f8097aab692e")}</span>{" "}
              {translate("host:m_ed69bdd8dd10")}{" "}
            </FieldDescription>
            {nameDuplicated ? (
              <p className="text-warning-foreground text-xs">
                {" "}
                {translate("host:m_df8216593fac")} <span className="figure">{"{{}}"}</span>{" "}
                {translate("host:m_ba8ac300564e")}{" "}
              </p>
            ) : null}
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {" "}
            {translate("host:m_2cd0f3be8738")}{" "}
          </Button>
          <Button
            disabled={blocked}
            onClick={() => onSubmit({ code: draftCode, name: draftName.trim() })}
          >
            {" "}
            {translate("host:m_a3030bf8f16d")}{" "}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
