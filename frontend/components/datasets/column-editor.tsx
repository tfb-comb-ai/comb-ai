"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { AlertTriangle, X } from "lucide-react";
import { Plus } from "@/components/icons/animated";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/animate-ui/components/radix/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { DatasetColumn } from "@/lib/contracts.gen";
import { cn } from "@/lib/utils";

export const COLUMN_TYPES: DatasetColumn["type"][] = [
  "string",
  "integer",
  "decimal",
  "boolean",
  "date",
  "timestamp",
];

interface ColumnEditorProps {
  columns: DatasetColumn[];
  primaryKey: string[];
  onColumnsChange: (columns: DatasetColumn[]) => void;
  onPrimaryKeyChange: (keys: string[]) => void;










  sheetHeaders?: string[];
}









export function ColumnEditor({
  columns,
  primaryKey,
  onColumnsChange,
  onPrimaryKeyChange,
  sheetHeaders,
}: ColumnEditorProps) {
  const { locale: uiLocale } = useLocale();

  const mapping = sheetHeaders !== undefined;

  const patchColumn = (index: number, part: Partial<DatasetColumn>) => {
    onColumnsChange(columns.map((c, i) => (i === index ? { ...c, ...part } : c)));
  };

  return (
    <Field>
      <FieldLabel>
        {mapping ? translate("host:m_379b38ac7cd5") : translate("host:m_0d7e8fc12129")}
      </FieldLabel>
      <div className="space-y-1.5">
        {columns.map((column, index) => {
          const matched = !mapping || (column.label ? sheetHeaders.includes(column.label) : false);
          return (
            <div key={index} className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Checkbox
                  aria-label={translate("host:m_49c12d0a265a")}
                  checked={primaryKey.includes(column.column)}
                  disabled={mapping}
                  onCheckedChange={(v) =>
                    onPrimaryKeyChange(
                      v
                        ? [...primaryKey, column.column]
                        : primaryKey.filter((k) => k !== column.column),
                    )
                  }
                />
                <Input
                  className="figure h-8 flex-1"
                  placeholder={translate("host:m_1782018cbb09")}
                  value={column.column}
                  disabled={mapping}
                  onChange={(e) => {
                    const before = column.column;
                    const next = e.target.value;
                    patchColumn(index, { column: next });
                    if (primaryKey.includes(before)) {
                      onPrimaryKeyChange(primaryKey.map((k) => (k === before ? next : k)));
                    }
                  }}
                />
                {mapping ? (
                  <Select
                    value={matched && column.label ? column.label : undefined}
                    onValueChange={(v) => patchColumn(index, { label: v })}
                  >
                    <SelectTrigger
                      size="sm"
                      className={cn(
                        "h-8 flex-1",
                        !matched && "border-destructive text-destructive",
                      )}
                    >
                      {!matched ? <AlertTriangle className="size-3.5 shrink-0" /> : null}
                      <SelectValue placeholder={translate("host:m_652fc4861765")} />
                    </SelectTrigger>
                    <SelectContent>
                      {sheetHeaders.map((header) => (
                        <SelectItem key={header} value={header}>
                          {header}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    className="h-8 flex-1"
                    placeholder={translate("host:m_4587cc06a981")}
                    value={column.label ?? ""}
                    onChange={(e) => patchColumn(index, { label: e.target.value })}
                  />
                )}
                <Select
                  value={column.type}
                  disabled={mapping}
                  onValueChange={(v) =>
                    patchColumn(index, {
                      type: v as DatasetColumn["type"],
                      precision: v === "decimal" ? 38 : null,
                      scale: v === "decimal" ? 6 : null,
                    })
                  }
                >
                  <SelectTrigger size="sm" className="h-8 w-28">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {COLUMN_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {column.type === "decimal" ? (
                  <>
                    <Input
                      className="figure h-8 w-14"
                      type="number"
                      value={column.precision ?? 38}
                      disabled={mapping}
                      onChange={(e) =>
                        patchColumn(index, { precision: Number(e.target.value) || 38 })
                      }
                    />
                    <Input
                      className="figure h-8 w-12"
                      type="number"
                      value={column.scale ?? 6}
                      disabled={mapping}
                      onChange={(e) => patchColumn(index, { scale: Number(e.target.value) || 0 })}
                    />
                  </>
                ) : null}
                {mapping ? null : (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground size-8 shrink-0"
                    aria-label={translate("host:m_e9f365447d8b")}
                    onClick={() => {
                      onColumnsChange(columns.filter((_, i) => i !== index));
                      onPrimaryKeyChange(primaryKey.filter((k) => k !== column.column));
                    }}
                  >
                    <X />
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {mapping ? null : (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              onColumnsChange([
                ...columns,
                { column: "", label: "", type: "string", nullable: true },
              ])
            }
          >
            <Plus /> {translate("host:m_143eb0bfdf5f")}{" "}
          </Button>
        )}
      </div>
      <FieldDescription>
        {mapping
          ? translate("host:m_bf1440df2487") + translate("host:m_a0ce4233e838")
          : translate("host:m_7ef7e5cf576a") + translate("host:m_623effe44131")}
      </FieldDescription>
    </Field>
  );
}
