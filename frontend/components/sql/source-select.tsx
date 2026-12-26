"use client";
import { Database, HardDrive } from "lucide-react";

import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useConnectionSchemas } from "@/lib/hooks";
import { sourceKey, type SqlSource } from "@/lib/sql/source";

const label = (source: SqlSource) =>
  source.kind === "platform" ? translate("host:m_a3a7fd7b4776") : source.name;

const DEFAULT = "__default__";








export function SourceSelect({
  sources,
  value,
  onChange,
  schema = "",
  onSchemaChange,
  disabled,
}: {
  sources: SqlSource[];
  value: SqlSource | null;
  onChange: (source: SqlSource) => void;
  schema?: string;
  onSchemaChange?: (schema: string) => void;
  disabled?: boolean;
}) {
  const { locale: uiLocale } = useLocale();
  const connection = value?.kind === "connection" ? value : null;
  const schemas = useConnectionSchemas(onSchemaChange && connection ? connection.id : null);
  const defaultLabel =
    translate("common:datasets.sqlContext.defaultDatabase") +
    (connection?.defaultSchema ? ` (${connection.defaultSchema})` : "");
  return (
    <>
      <Select
        value={value ? sourceKey(value) : ""}
        disabled={disabled}
        onValueChange={(key) => {
          const next = sources.find((s) => sourceKey(s) === key);
          if (next) onChange(next);
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label={translate("host:m_a488e93d69cc")}
          className="max-w-64 min-w-40"
        >
          {value?.kind === "connection" ? (
            <Database className="size-3.5 shrink-0" />
          ) : (
            <HardDrive className="size-3.5 shrink-0" />
          )}
          <SelectValue placeholder={translate("host:m_941a20b40966")} />
        </SelectTrigger>
        <SelectContent>
          {sources.map((source) => (
            <SelectItem key={sourceKey(source)} value={sourceKey(source)}>
              {label(source)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {connection && onSchemaChange && (
        <Select
          value={schema || DEFAULT}
          disabled={disabled}
          onValueChange={(next) => onSchemaChange(next === DEFAULT ? "" : next)}
        >
          <SelectTrigger
            size="sm"
            aria-label={translate("common:datasets.sqlContext.database")}
            className="max-w-56 min-w-32"
          >
            <SelectValue>{schema || defaultLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DEFAULT}>{defaultLabel}</SelectItem>
            {schema && !(schemas.data ?? []).some((item) => item.name === schema) && (
              <SelectItem value={schema}>{schema}</SelectItem>
            )}
            {(schemas.data ?? [])
              .filter((item) => item.name)
              .map((item) => (
                <SelectItem key={item.name} value={item.name}>
                  {item.name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      )}
    </>
  );
}
