"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { incrementalAllowed } from "@/lib/table-key";
import { useDatasets } from "@/lib/hooks";
import type { LandPreview } from "@/lib/contracts.gen";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ModeRow } from "@/components/flow/transform-steps";

export function LandFields({
  config,
  patch,
  workflowId,
  nodeId,
  inputNodes,
}: {
  config: Record<string, unknown>;
  patch: (part: Record<string, unknown>) => void;
  workflowId: string | null;
  nodeId: string;
  inputNodes: string[];
}) {
  const { locale: uiLocale } = useLocale();

  const datasets = useDatasets();
  const knownDatasets = useDatasets({ allSpaces: true });
  const [result, setResult] = useState<{ key: string; data?: LandPreview; error?: string } | null>(
    null,
  );
  const [checking, setChecking] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const mapping = (config.column_mapping ?? {}) as Record<string, string>;
  const ignored = (config.ignored_columns ?? []) as string[];
  const requestKey = JSON.stringify([config, inputNodes]);

  const source = useQuery({
    queryKey: ["land-source", workflowId, nodeId, inputNodes, config.dataset_id],
    enabled: Boolean(workflowId),
    queryFn: () =>
      api.post<LandPreview>(`/flows/${encodeURIComponent(workflowId!)}/land-preview`, {
        node_id: nodeId,
        input_nodes: inputNodes,
        config: { dataset_id: config.dataset_id || "", mode: config.mode || "full" },
      }),
  });
  const preview = result?.key === requestKey ? result.data : undefined;
  const bound = source.data?.bound ?? false;
  const target =
    source.data?.target ?? knownDatasets.data?.find((item) => item.id === config.dataset_id);

  const columns = target?.columns ?? [];
  const keys = target?.primary_key ?? [];

  const canIncrement = !target || incrementalAllowed(target.primary_key);
  const input = source.data?.input_columns ?? [];
  const extra = input.filter(
    (name) => !columns.some((column) => (mapping[column.column] ?? column.column) === name),
  );
  const visible = columns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => {
      const text = [column.column, column.label, mapping[column.column] ?? column.column]
        .join(" ")
        .toLocaleLowerCase();
      return (
        text.includes(search.trim().toLocaleLowerCase()) &&
        (filter === "all" || (filter === "key" && keys.includes(column.column)))
      );
    });

  async function check() {
    setChecking(true);
    try {
      const data = await api.post<LandPreview>(
        `/flows/${encodeURIComponent(workflowId!)}/land-preview`,
        {
          node_id: nodeId,
          input_nodes: inputNodes,
          config,
        },
      );
      setResult({ key: requestKey, data });
      await source.refetch();
    } catch (error) {
      setResult({
        key: requestKey,
        error: error instanceof Error ? error.message : translate("host:m_b7ae95a50df1"),
      });
    } finally {
      setChecking(false);
    }
  }

  return (
    <FieldGroup>
      {bound && (
        <Alert>
          <AlertDescription>
            {" "}
            {translate("host:m_254fd3c723ec")} {source.data?.dataset_id}{" "}
            {translate("host:m_002e26d44c4c")}{" "}
          </AlertDescription>
        </Alert>
      )}
      <Field>
        <FieldLabel htmlFor="land-target">{translate("host:m_34ae0663bf9f")}</FieldLabel>
        <Select
          value={String(config.dataset_id || "")}
          onValueChange={(id) =>
            patch({
              dataset_id: id,
              new_table: null,
              expected_columns: [],
              expected_primary_key: [],
              add_columns: [],
            })
          }
        >
          <SelectTrigger id="land-target">
            <SelectValue placeholder={translate("host:m_422f0b64e311")} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {(datasets.data ?? []).map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {localizedRecordField(item, "name", uiLocale)}（{item.id}）
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <FieldDescription>{translate("common:codeRepo.workflow.landTarget")}</FieldDescription>
        {datasets.isError && (
          <FieldDescription>{translate("host:m_35a91d31ee2b")}</FieldDescription>
        )}
      </Field>
      <ModeRow
        label={translate("host:m_fb0413772e2f")}
        mode={String(config.mode || "full")}
        options={[
          { value: "full", label: translate("host:m_099b7ada37c2") },
          {
            value: "incremental",
            label: translate("host:m_d918f7061a80"),
            disabled: !canIncrement,
          },
        ]}
        onPick={(mode) => patch({ mode })}
      />

      {!canIncrement ? (
        <FieldDescription
          className={config.mode === "incremental" ? "text-destructive" : undefined}
        >
          {translate("host:m_72ff97c0aba7")}
        </FieldDescription>
      ) : (
        <FieldDescription>
          {config.mode === "incremental"
            ? translate("host:m_68101bbc0141")
            : translate("host:m_2208eaa3752b")}
        </FieldDescription>
      )}
      {!workflowId && (
        <Alert>
          <AlertDescription>{translate("host:m_eb93b6e46ece")}</AlertDescription>
        </Alert>
      )}
      <Button
        variant="outline"
        disabled={!workflowId || source.isFetching}
        onClick={() => void source.refetch()}
      >
        {" "}
        {translate("host:m_d0a24d2f87e0")}{" "}
      </Button>
      <FieldDescription> {translate("host:m_84f8a68d817e")} </FieldDescription>
      {source.isError && (
        <Alert variant="destructive">
          <AlertDescription>{source.error.message}</AlertDescription>
        </Alert>
      )}
      {source.data && (
        <FieldDescription>
          {source.data.sample_rows
            ? translate("host:m_27be10994ebf", {
                v0: source.data.sample_rows,
                v1: source.data.sample_at || translate("host:m_664939a1fa2e"),
              })
            : translate("host:m_ddf41ec5d4f8")}
        </FieldDescription>
      )}
      {Boolean(source.data?.warnings?.length) && (
        <Alert>
          <AlertDescription>{source.data?.warnings?.join("；")}</AlertDescription>
        </Alert>
      )}
      <datalist id={`land-input-${nodeId}`}>
        {input.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {target && (
        <section aria-label={translate("host:m_379b38ac7cd5")} className="flex flex-col gap-3">
          <FieldGroup className="flex-row items-end">
            <Field className="min-w-0 flex-1">
              <FieldLabel htmlFor="land-field-search">
                {translate("host:m_4e385d14328c")}
              </FieldLabel>
              <Input
                id="land-field-search"
                placeholder={translate("host:m_4371cabd2cbf")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Field>
            <Field className="w-32 shrink-0">
              <FieldLabel htmlFor="land-field-filter">
                {translate("host:m_4588a5660a8c")}
              </FieldLabel>
              <Select value={filter} onValueChange={setFilter}>
                <SelectTrigger id="land-field-filter">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">{translate("host:m_d9da07bf0a71")}</SelectItem>
                    <SelectItem value="key">{translate("host:m_756fc0c06cbd")}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </FieldGroup>
          <FieldDescription>
            {visible.length} / {columns.length} {translate("host:m_f26151e58752")}{" "}
          </FieldDescription>
          <div
            aria-label={translate("host:m_ad645a0df729")}
            className="max-h-96 overflow-auto rounded-lg border"
          >
            <table className="w-full min-w-[680px] text-sm">
              <thead className="bg-muted sticky top-0">
                <tr className="text-left">
                  {[
                    "#",
                    translate("host:m_4d78e6b2fc66"),
                    translate("host:m_4155df9fa35c"),
                    translate("host:m_ba40014ff496"),
                    translate("host:m_756fc0c06cbd"),
                    translate("host:m_6f0318cda678"),
                    translate("host:m_ed31fbb483ee"),
                  ].map((label, index) => (
                    <th key={index} scope="col" className="px-2 py-2 font-medium whitespace-nowrap">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map(({ column, index }) => (
                  <tr key={column.column} className="border-t align-top">
                    <td className="text-muted-foreground px-2 py-3">{index + 1}</td>
                    <td className="w-[25%] min-w-40 p-2">
                      <Input
                        id={`land-map-${column.column}`}
                        aria-label={translate("host:m_ac2d591bc906", { v0: column.column })}
                        list={`land-input-${nodeId}`}
                        value={mapping[column.column] ?? column.column}
                        onChange={(e) =>
                          patch({
                            column_mapping: { ...mapping, [column.column]: e.target.value },
                          })
                        }
                      />
                    </td>
                    <td className="w-[25%] min-w-40 px-2 py-3">{column.column}</td>
                    <td className="min-w-32 px-2 py-3">
                      {column.type}
                      {column.type === "decimal" ? `(${column.precision}, ${column.scale})` : ""}
                    </td>
                    <td className="px-2 py-3">
                      <Checkbox
                        aria-label={translate("host:m_63dc056f1b9a", { v0: column.column })}
                        disabled
                        checked={keys.includes(column.column)}
                      />
                    </td>
                    <td className="px-2 py-3">
                      <Checkbox
                        aria-label={translate("host:m_379021b6254d", { v0: column.column })}
                        disabled
                        checked={column.nullable !== false}
                      />
                    </td>
                    <td className="text-muted-foreground px-2 py-3 text-xs">
                      {translate("host:m_e8b1268c1e36")}
                    </td>
                  </tr>
                ))}
                {!visible.length && (
                  <tr>
                    <td colSpan={7} className="text-muted-foreground p-4 text-center">
                      {" "}
                      {translate("host:m_4cc546aa419f")}{" "}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {target && (
        <Button
          variant="outline"
          onClick={() =>
            patch({ expected_columns: target.columns, expected_primary_key: target.primary_key })
          }
        >
          {" "}
          {translate("host:m_ea071c3230ba")}{" "}
        </Button>
      )}
      {target && (
        <FieldDescription>
          {(config.expected_columns as unknown[] | undefined)?.length
            ? translate("host:m_d74c843ea147")
            : translate("host:m_2daff2f9005a")}{" "}
          {translate("host:m_84632cc400ca")}
          {(target.primary_key ?? []).join("、")}
        </FieldDescription>
      )}
      {extra.length > 0 && (
        <FieldSet>
          <FieldLegend variant="label">{translate("host:m_fc3fba21fe80")}</FieldLegend>
          <FieldDescription>{translate("common:codeRepo.workflow.landExtra")}</FieldDescription>
          {extra.map((name) => {
            return (
              <FieldGroup key={name} className="gap-2">
                <Field orientation="horizontal">
                  <Checkbox
                    id={`land-ignore-${name}`}
                    checked={ignored.includes(name)}
                    onCheckedChange={(checked) =>
                      patch({
                        ignored_columns: checked
                          ? [...ignored, name]
                          : ignored.filter((item) => item !== name),
                      })
                    }
                  />
                  <FieldLabel htmlFor={`land-ignore-${name}`}>
                    {translate("host:m_6e90ac940752")} {name}
                  </FieldLabel>
                </Field>
              </FieldGroup>
            );
          })}
        </FieldSet>
      )}
      <Button disabled={!workflowId || checking} onClick={() => void check()}>
        {checking ? translate("host:m_d2cf7dffa621") : translate("host:m_e8ba292712c7")}
      </Button>
      {result?.key !== requestKey && result && (
        <FieldDescription>{translate("host:m_a17b8c5d789c")}</FieldDescription>
      )}
      {result?.key === requestKey && result.error && (
        <Alert variant="destructive">
          <AlertDescription>{result.error}</AlertDescription>
        </Alert>
      )}
      {preview && (
        <Alert variant={preview.issues?.length ? "destructive" : "default"}>
          <AlertDescription>
            {preview.issues?.length ? preview.issues?.join("；") : translate("host:m_e02183e614ed")}
            {Boolean(preview.warnings?.length) && <p>{preview.warnings?.join("；")}</p>}
          </AlertDescription>
        </Alert>
      )}
    </FieldGroup>
  );
}
