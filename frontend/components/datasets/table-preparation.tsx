"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useRef } from "react";
import dynamic from "next/dynamic";
import { Pencil, X } from "lucide-react";
import { Upload as UploadIcon } from "@/components/icons/animated";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/animate-ui/components/radix/checkbox";
import { Field, FieldDescription, FieldLabel, FieldGroup } from "@/components/ui/field";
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
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api";
import type { DatasetSpec, DatasetTableEntry } from "@/lib/contracts.gen";


type EntrySource = DatasetTableEntry["source"];
import {
  SOURCE_KIND_OPTIONS,
  suggestAlias,
  type SqlInputCandidate,
} from "@/lib/dataset-collection-form";
import { storageOptions, storageText, tableMode, type StorageMode } from "@/lib/table-mode";
import { withWideDecimal } from "@/lib/wide-decimals";


const CodeEditor = dynamic(() => import("@/components/code/code-editor"), { ssr: false });
const tp = (key: string) => translate(`common:codeRepo.datasetEditor.python.${key}`);

export function sourceLabel(kind: string | undefined): string {
  return SOURCE_KIND_OPTIONS.find((o) => o.kind === kind)?.label ?? String(kind);
}


export function EntrySourceFields({
  source,
  datasets,
  onChange,
  onUpload,
  uploading,
  uploaded,
  uploadKey,
  onEditSql,
  onGrain,
  inputCandidates = [],
  disabled = false,
}: {
  source: EntrySource;
  datasets: DatasetSpec[];

  inputCandidates?: SqlInputCandidate[];
  onUpload: (file: File) => Promise<void>;
  uploading: boolean;

  uploaded?: { id: string; fileName: string; registered: string | null; failure: string } | null;

  uploadKey: string;
  onChange: (source: EntrySource | ((current: EntrySource) => EntrySource)) => void;

  onEditSql: () => void;

  onGrain?: (grain: "day" | "month" | "quarter" | "year") => void;

  disabled?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const fileRef = useRef<HTMLInputElement>(null);

  if (source.kind === "sql") {
    const inputs = source.inputs ?? [];
    return (
      <FieldGroup>
        <Field>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FieldLabel>{translate("host:m_fb0ed2e1df07")}</FieldLabel>


            <Button size="sm" variant="outline" disabled={disabled} onClick={onEditSql}>
              <Pencil data-icon="inline-start" /> {translate("host:m_ffa31947a85d")}{" "}
            </Button>
          </div>
          <FieldDescription> {translate("host:m_9a296d7670de")} </FieldDescription>
          <pre className="figure bg-muted/50 max-h-56 overflow-auto rounded-md border p-2 text-xs whitespace-pre-wrap">
            {source.sql || translate("host:m_b7dd980b5344")}
          </pre>
        </Field>
        {inputs.length > 0 && (
          <Field>
            <FieldLabel>{translate("host:m_b6aa10fe15fb")}</FieldLabel>
            <FieldDescription>
              {translate("common:codeRepo.datasetEditor.inputsHint")}
            </FieldDescription>
            <ul className="flex flex-col gap-1 text-xs">
              {inputs.map((item) => (
                <li key={item.alias} className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    {item.table_id
                      ? translate("host:m_123291966dc8")
                      : translate("host:m_a3a7fd7b4776")}
                  </Badge>
                  <span className="figure">{item.alias}</span>
                </li>
              ))}
            </ul>
          </Field>
        )}
      </FieldGroup>
    );
  }

  if (source.kind === "python") {
    const inputs = source.inputs ?? [];
    const setInputs = (next: typeof inputs) => onChange({ ...source, inputs: next });
    const budget = (key: "timeout_seconds" | "memory_mb", value: string) =>

      onChange({ ...source, [key]: value === "" ? undefined : Number(value) });
    return (
      <FieldGroup>
        <Field>
          <FieldLabel>{tp("code")}</FieldLabel>
          <FieldDescription>{tp("codeHint")}</FieldDescription>
          <div className="h-80 overflow-hidden rounded-md border">
            <CodeEditor
              path="table.py"
              label={tp("code")}
              value={source.code}
              readOnly={disabled}
              onChange={(code) => onChange({ ...source, code })}
            />
          </div>
        </Field>
        <Field>
          <FieldLabel>{tp("inputs")}</FieldLabel>
          <FieldDescription>{tp("inputsHint")}</FieldDescription>
          <ul className="flex flex-col gap-1">
            {inputs.map((item, index) => (
              <li key={index} className="flex min-w-0 items-center gap-2">
                <Input
                  aria-label={tp("alias")}
                  className="figure h-7 w-40"
                  value={item.alias}
                  disabled={disabled}
                  onChange={(e) =>
                    setInputs(
                      inputs.map((x, i) => (i === index ? { ...x, alias: e.target.value } : x)),
                    )
                  }
                />
                <Badge variant="outline">
                  {item.table_id
                    ? translate("host:m_123291966dc8")
                    : translate("host:m_a3a7fd7b4776")}
                </Badge>
                <span className="text-muted-foreground min-w-0 truncate text-xs">
                  {item.table_id
                    ? (inputCandidates.find((c) => c.table.id === item.table_id)?.table.name ??
                      item.table_id)
                    : localizedRecordField(
                        datasets.find((d) => d.id === item.table_asset_id),
                        "name",
                        uiLocale,
                      ) || item.table_asset_id}
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="ml-auto shrink-0"
                  disabled={disabled}
                  aria-label={tp("removeInput")}
                  onClick={() => setInputs(inputs.filter((_, i) => i !== index))}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>

          <Select
            value=""
            disabled={disabled}
            onValueChange={(value) => {
              const taken = inputs.map((i) => i.alias);
              const table = inputCandidates.find((c) => `entry:${c.table.id}` === value)?.table;
              const asset = datasets.find((d) => `asset:${d.id}` === value);
              if (table)
                setInputs([
                  ...inputs,
                  { alias: suggestAlias(table.name, taken), table_id: table.id },
                ]);
              else if (asset)
                setInputs([
                  ...inputs,
                  { alias: suggestAlias(asset.table ?? asset.id, taken), table_asset_id: asset.id },
                ]);
            }}
          >
            <SelectTrigger aria-label={tp("addInput")} className="w-full">
              <SelectValue placeholder={tp("addInput")} />
            </SelectTrigger>
            <SelectContent>
              {inputCandidates.length > 0 && (
                <SelectGroup>
                  <SelectLabel>{translate("host:m_a895a53c2e91")}</SelectLabel>
                  {inputCandidates.map(({ table, disabled: blocked, reason }) => (
                    <SelectItem
                      key={table.id}
                      value={`entry:${table.id}`}
                      disabled={blocked}
                      title={reason}
                    >
                      {table.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
              <SelectGroup>
                <SelectLabel>{translate("host:m_a3a7fd7b4776")}</SelectLabel>
                {datasets.map((d) => (
                  <SelectItem key={d.id} value={`asset:${d.id}`}>
                    {localizedRecordField(d, "name", uiLocale)}
                    <span className="figure text-muted-foreground ml-1.5 text-xs">{d.id}</span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <details>
          <summary className="cursor-pointer text-sm">{tp("budget")}</summary>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="entry-python-timeout">{tp("timeout")}</FieldLabel>
              <Input
                id="entry-python-timeout"
                type="number"
                min={1}
                max={600}
                placeholder="300"
                value={source.timeout_seconds ?? ""}
                disabled={disabled}
                onChange={(e) => budget("timeout_seconds", e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="entry-python-memory">{tp("memory")}</FieldLabel>
              <Input
                id="entry-python-memory"
                type="number"
                min={64}
                max={4096}
                step={1}
                placeholder="1024"
                value={source.memory_mb ?? ""}
                disabled={disabled}
                onChange={(e) => budget("memory_mb", e.target.value)}
              />
            </Field>
          </div>
        </details>
      </FieldGroup>
    );
  }

  if (source.kind === "table_asset") {
    return (
      <Field>
        <FieldLabel htmlFor="entry-table-asset">{translate("host:m_f618517cd4b3")}</FieldLabel>
        <Select
          value={source.table_asset_id || undefined}
          disabled={disabled}
          onValueChange={(v) => onChange({ kind: "table_asset", table_asset_id: v })}
        >
          <SelectTrigger id="entry-table-asset" className="w-full">
            <SelectValue placeholder={translate("host:m_2f25453ec86d")} />
          </SelectTrigger>
          <SelectContent>
            {datasets.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {localizedRecordField(d, "name", uiLocale)}
                <span className="figure text-muted-foreground ml-1.5 text-xs">{d.id}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {datasets.length === 0 ? (
          <FieldDescription>{translate("host:m_09e790be0942")}</FieldDescription>
        ) : null}
      </Field>
    );
  }

  if (source.kind === "upload") {
    return (
      <Field>
        <FieldLabel>{translate("host:m_bb5caa9c5976")}</FieldLabel>
        <FieldDescription>{translate("host:m_74eaa1e4d052")}</FieldDescription>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={uploading || disabled}
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? <Spinner /> : <UploadIcon />}
            {uploaded ? translate("host:m_11b7c7173da2") : translate("host:m_47073a64552b")}
          </Button>
          <span className="text-muted-foreground truncate text-xs">
            {uploaded?.fileName || translate("host:m_8559296bb706")}
          </span>
        </div>
        {uploaded?.registered ? (
          <Alert>
            <AlertDescription>
              {translate("common:codeRepo.datasetEditor.uploadRegistered", {
                key: uploaded.registered,
              })}
            </AlertDescription>
          </Alert>
        ) : uploaded ? (
          <Alert>
            <AlertDescription className="flex flex-col gap-1">
              <span>
                {uploaded.failure
                  ? translate("common:codeRepo.datasetEditor.uploadRegisterFailed", {
                      reason: uploaded.failure,
                    })
                  : translate("common:codeRepo.datasetEditor.uploadStaged", { id: uploaded.id })}
              </span>
              <code className="figure bg-muted rounded px-1.5 py-0.5 text-xs break-all">
                {uploadKey}: {uploaded.id}
              </code>
            </AlertDescription>
          </Alert>
        ) : (
          <FieldDescription>
            {translate("common:codeRepo.datasetEditor.uploadNotInRepo")}
          </FieldDescription>
        )}
        <input
          ref={fileRef}
          type="file"
          hidden
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            try {
              await onUpload(file);
            } catch (error) {
              toast.error(translate("host:m_219481a6dde7"), {
                description:
                  error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
              });
            }
          }}
        />
        <FieldLabel htmlFor="entry-sheet">{translate("host:m_989ca1bd7c0b")}</FieldLabel>
        <Input
          id="entry-sheet"
          value={source.sheet ?? ""}
          disabled={disabled}
          placeholder={translate("host:m_c431593a76c5")}
          onChange={(e) => onChange({ ...source, sheet: e.target.value })}
        />
      </Field>
    );
  }

  if (source.kind !== "date_table") return null;

  return (
    <div className="flex flex-col gap-3">
      <Field>
        <FieldLabel htmlFor="entry-start">{translate("host:m_760506491eef")}</FieldLabel>
        <Input
          id="entry-start"
          type="date"
          value={source.start}
          disabled={disabled}
          onChange={(e) => onChange({ ...source, start: e.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="entry-end">{translate("host:m_895cd52fbbb6")}</FieldLabel>
        <Input
          id="entry-end"
          type="date"
          value={source.end}
          disabled={disabled}
          onChange={(e) => onChange({ ...source, end: e.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="entry-grain">{translate("host:m_761fc4d6cd1f")}</FieldLabel>
        <Select
          value={source.grain ?? "day"}
          disabled={disabled}
          onValueChange={(v) => {
            const grain = v as "day" | "month" | "quarter" | "year";
            if (onGrain) onGrain(grain);
            else onChange({ ...source, grain });
          }}
        >
          <SelectTrigger id="entry-grain" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="day">{translate("host:m_e12978bbcbcb")}</SelectItem>
            <SelectItem value="month">{translate("host:m_ca3c684d88c7")}</SelectItem>
            <SelectItem value="quarter">{translate("host:m_a4edb5730156")}</SelectItem>
            <SelectItem value="year">{translate("host:m_f569383dcaf2")}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}

export function EntrySettings({
  entry,
  onChange,
  disabled = false,
}: {
  entry: DatasetTableEntry;
  onChange: (entry: DatasetTableEntry) => void;

  disabled?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="entry-name">{translate("host:m_a46f29876a82")}</FieldLabel>
        <Input
          id="entry-name"
          value={entry.name}
          disabled={disabled}
          onChange={(e) => onChange({ ...entry, name: e.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="entry-description">{translate("host:m_4262c45dc797")}</FieldLabel>
        <Textarea
          id="entry-description"
          value={entry.description ?? ""}
          disabled={disabled}
          onChange={(e) => onChange({ ...entry, description: e.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="entry-storage">{translate("host:m_0326a778db0c")}</FieldLabel>
        <StorageField entry={entry} onChange={onChange} disabled={disabled} />
      </Field>
      <Field>
        <FieldLabel>{translate("host:m_4e5083c73b64")}</FieldLabel>
        <FieldDescription> {translate("host:m_4cc7469532a5")} </FieldDescription>
        {(entry.columns ?? []).map((column) => (
          <label key={column.column} className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={entry.grain?.includes(column.column) ?? false}
              disabled={disabled}
              onCheckedChange={(checked) =>
                onChange({
                  ...entry,
                  grain:
                    checked === true
                      ? [...(entry.grain ?? []), column.column]
                      : (entry.grain ?? []).filter((k) => k !== column.column),
                  columns: entry.columns?.map((c) =>
                    c.column === column.column && checked === true ? { ...c, nullable: false } : c,
                  ),
                })
              }
            />
            {column.label || column.column}
          </label>
        ))}
        {entry.storage_mode === "materialized" && !(entry.grain ?? []).length ? (
          <p role="alert" className="text-destructive text-xs">
            {translate("common:codeRepo.datasetEditor.grainHint")}
          </p>
        ) : null}
      </Field>
      {entry.storage_mode === "materialized" && (
        <DataTests entry={entry} onChange={onChange} disabled={disabled} />
      )}
      <WideDecimals entry={entry} onChange={onChange} disabled={disabled} />
      <Field>
        <FieldLabel>{translate("host:m_4cbffcd1475c")}</FieldLabel>
        <p className="text-muted-foreground text-xs break-all">{entry.id}</p>
        <FieldDescription>{translate("host:m_d00637c87100")}</FieldDescription>
      </Field>
    </FieldGroup>
  );
}


function WideDecimals({
  entry,
  onChange,
  disabled,
}: {
  entry: DatasetTableEntry;
  onChange: (entry: DatasetTableEntry) => void;
  disabled: boolean;
}) {
  const chosen = Object.entries((entry.source.kind === "sql" && entry.source.wide_decimals) || {});
  if (!chosen.length) return null;
  return (
    <Field>
      <FieldLabel>{translate("host:m_d1380c692171")}</FieldLabel>
      {chosen.map(([column, choice]) => (
        <div key={column} className="flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 break-all">
            {choice === "text"
              ? translate("host:m_b53192d24446", { v0: column })
              : translate("host:m_2664a7730c8b", { v0: column, v1: String(choice) })}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => onChange(withWideDecimal(entry, column, null))}
          >
            {translate("host:m_ba2e93e73037")}
          </Button>
        </div>
      ))}
      <FieldDescription>{translate("host:m_52debdb0f853")}</FieldDescription>
    </Field>
  );
}





function StorageField({
  entry,
  onChange,
  disabled,
}: {
  entry: DatasetTableEntry;
  onChange: (entry: DatasetTableEntry) => void;
  disabled: boolean;
}) {
  const current = entry.storage_mode ?? "query_ref";
  const options = storageOptions(entry);
  const set = (mode: StorageMode) =>
    onChange({
      ...entry,
      storage_mode: mode,
      readiness: mode === "query_ref" ? "ready" : "never_refreshed",
    });
  const text = storageText(entry, current);
  if (tableMode(entry) === "unstored")
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-muted-foreground text-xs">{text.label}</p>
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => set("materialized")}>
          {translate("host:m_2129f9c0ac63")}
        </Button>
      </div>
    );
  if (options.length < 2)
    return (
      <>
        <p id="entry-storage" className="text-sm">
          {text.label}
        </p>
        {text.hint ? <FieldDescription>{text.hint}</FieldDescription> : null}
      </>
    );
  return (
    <>
      <Select
        value={current}
        disabled={disabled}
        onValueChange={(mode) => set(mode as StorageMode)}
      >
        <SelectTrigger id="entry-storage">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((mode) => (
            <SelectItem key={mode} value={mode}>
              {storageText(entry, mode).label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription>{text.hint}</FieldDescription>
    </>
  );
}


function DataTests({
  entry,
  onChange,
  disabled,
}: {
  entry: DatasetTableEntry;
  onChange: (entry: DatasetTableEntry) => void;
  disabled: boolean;
}) {
  const tests = entry.tests ?? [];
  const set = (next: typeof tests) => onChange({ ...entry, tests: next });
  const tt = (key: string) => translate(`common:codeRepo.datasetEditor.tests.${key}`);
  return (
    <Field>
      <FieldLabel>{tt("title")}</FieldLabel>
      <FieldDescription>{tt("hint")}</FieldDescription>
      {tests.map((test, index) => (
        <div key={index} className="space-y-1.5 rounded-md border p-2">
          <div className="flex items-center gap-2">
            <Input
              aria-label={tt("name")}
              className="h-7"
              value={test.name}
              disabled={disabled}
              placeholder={tt("namePlaceholder")}
              onChange={(e) =>
                set(tests.map((t, i) => (i === index ? { ...t, name: e.target.value } : t)))
              }
            />
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label={tt("remove")}
              onClick={() => set(tests.filter((_, i) => i !== index))}
            >
              <X />
            </Button>
          </div>
          <Textarea
            aria-label={tt("sql")}
            className="font-mono text-xs"
            rows={3}
            value={test.sql}
            disabled={disabled}
            placeholder="select * from this where amount < 0"
            onChange={(e) =>
              set(tests.map((t, i) => (i === index ? { ...t, sql: e.target.value } : t)))
            }
          />
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() =>
          set([...tests, { name: `${tt("defaultName")} ${tests.length + 1}`, sql: "" }])
        }
      >
        {tt("add")}
      </Button>
    </Field>
  );
}
