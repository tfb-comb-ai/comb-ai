"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { DatasetColumn } from "@/lib/contracts.gen";
import {
  assistantProblem,
  selectSql,
  type AssistantColumn,
  type AssistantInput,
} from "@/lib/sql-select-assistant";


export interface AssistantOption {
  key: string;
  label: string;
  group: "entry" | "asset";

  input: AssistantInput;
  columns: DatasetColumn[];

  disabled?: boolean;
  reason?: string;
}

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.datasetEditor.${key}`, params);





export function SqlAssistantDialog({
  open,
  onOpenChange,
  options,
  onInsert,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: AssistantOption[];
  onInsert: (sql: string) => void;
}) {
  useLocale();
  const [key, setKey] = useState("");

  const [picked, setPicked] = useState<Record<string, string>>({});
  const option = options.find((item) => item.key === key);
  const chosen: AssistantColumn[] = (option?.columns ?? [])
    .filter((column) => column.column in picked)
    .map((column) => ({ name: column.column, as: picked[column.column] }));
  const problem = option ? assistantProblem(chosen) : "empty";
  const groups = [
    { group: "entry" as const, title: translate("host:m_a895a53c2e91") },
    { group: "asset" as const, title: translate("host:m_a3a7fd7b4776") },
  ];

  function choose(next: string) {
    setKey(next);
    setPicked({});
  }
  function toggleAll(on: boolean) {
    setPicked(
      on ? Object.fromEntries((option?.columns ?? []).map((c) => [c.column, c.column])) : {},
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("assistant")}</DialogTitle>
          <DialogDescription>{t("assistantHint")}</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="assistant-input">{t("assistantInput")}</FieldLabel>
          <Select value={key || undefined} onValueChange={choose}>
            <SelectTrigger id="assistant-input" className="w-full">
              <SelectValue placeholder={t("assistantPick")} />
            </SelectTrigger>
            <SelectContent>
              {groups.map(({ group, title }) => {
                const items = options.filter((item) => item.group === group);
                return items.length ? (
                  <SelectGroup key={group}>
                    <SelectLabel>{title}</SelectLabel>
                    {items.map((item) => (
                      <SelectItem
                        key={item.key}
                        value={item.key}
                        disabled={item.disabled}
                        title={item.reason}
                      >
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ) : null;
              })}
            </SelectContent>
          </Select>
        </Field>
        {option && option.columns.length === 0 ? (
          <Alert>
            <AlertDescription>{t("assistantNoColumns")}</AlertDescription>
          </Alert>
        ) : null}
        {option && option.columns.length > 0 ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{t("assistantColumns")}</span>
              <span className="flex gap-1">
                <Button size="xs" variant="ghost" onClick={() => toggleAll(true)}>
                  {t("assistantAll")}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => toggleAll(false)}>
                  {t("assistantNone")}
                </Button>
              </span>
            </div>
            <ul className="flex max-h-64 flex-col gap-1 overflow-auto">
              {option.columns.map((column) => {
                const on = column.column in picked;
                return (
                  <li key={column.column} className="flex items-center gap-2">
                    <Checkbox
                      id={`assistant-${column.column}`}
                      checked={on}
                      onCheckedChange={(checked) =>
                        setPicked((previous) => {
                          const { [column.column]: _dropped, ...rest } = previous;
                          return checked === true
                            ? { ...rest, [column.column]: column.column }
                            : rest;
                        })
                      }
                    />
                    <label
                      htmlFor={`assistant-${column.column}`}
                      className="figure w-40 shrink-0 truncate text-sm"
                      title={column.label || column.column}
                    >
                      {column.column}
                    </label>
                    <Input
                      className="h-7"
                      value={on ? picked[column.column] : ""}
                      disabled={!on}
                      aria-label={t("assistantRename", { name: column.column })}
                      placeholder={t("assistantAs")}
                      onChange={(event) =>
                        setPicked((previous) => ({
                          ...previous,
                          [column.column]: event.target.value,
                        }))
                      }
                    />
                  </li>
                );
              })}
            </ul>
            {problem === "blank" || problem === "duplicate" ? (
              <p role="alert" className="text-destructive text-xs">
                {t(problem === "blank" ? "assistantBlank" : "assistantDuplicate")}
              </p>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button
            disabled={!option || problem !== null}
            onClick={() => {
              onInsert(selectSql(option!.input, chosen));
              onOpenChange(false);
            }}
          >
            {t("assistantInsert")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
