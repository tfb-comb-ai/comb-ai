"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useSpace } from "@/components/space-provider";
import { inSpace } from "@/lib/space-scope";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Database } from "lucide-react";
import { api } from "@/lib/api";
import type { DatasetOption, PublishedSemanticModel } from "@/lib/contracts.gen";
import type { ExplorerTool } from "@/lib/explorer-data";
import { sourceLabel, type ExplorerBinding } from "@/lib/explorer-source";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";






export function sourceKindsFor(tool: ExplorerTool): ("dataset" | "cube")[] {
  return tool === "graphic" ? ["dataset"] : ["dataset", "cube"];
}



export function SourcePicker({
  tool,
  onChange,
}: {
  tool: ExplorerTool;
  onChange: (binding: ExplorerBinding | null) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const kinds = sourceKindsFor(tool);
  const [sourceKind, setSourceKind] = useState<"dataset" | "cube">(kinds[0]);
  const [modelKey, setModelKey] = useState("");
  const [datasetId, setDatasetId] = useState("");
  const current = useSpace().current?.id;
  const models = useQuery({
    queryKey: ["published-workbench-models"],
    queryFn: () => api.request<PublishedSemanticModel[]>("/semantic-models/published"),
    select: (list) => list.filter((m) => inSpace(m.space_id, current)),
    enabled: sourceKind === "cube",
  });
  const datasets = useQuery({
    queryKey: ["table-data-datasets"],
    queryFn: () => api.request<DatasetOption[]>("/table-data/datasets"),
    select: (list) => list.filter((d) => inSpace(d.space_id, current)),
    enabled: sourceKind === "dataset",
  });
  const choices = (models.data || []).flatMap((m) =>
    m.members.map((v) => ({ key: m.id + "/" + v.name, model: m, view: v.name })),
  );

  function pickDataset(id: string) {
    setDatasetId(id);
    const found = (datasets.data || []).find((d) => d.id === id);
    onChange(found ? { kind: "dataset", dataset_id: found.id, version: null } : null);
  }

  function pickModel(key: string) {
    setModelKey(key);
    const found = choices.find((c) => c.key === key);
    onChange(found ? { kind: "cube", model: found.model, view_name: found.view } : null);
  }

  return (
    <div className="flex flex-col gap-4">
      {kinds.length > 1 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{translate("host:m_6e89737a00e1")}</legend>
          <RadioGroup
            value={sourceKind}
            onValueChange={(value: "dataset" | "cube") => {
              setSourceKind(value);


              setModelKey("");
              setDatasetId("");
              onChange(null);
            }}
            className="flex gap-4"
          >
            <Label htmlFor="pick-source-dataset" className="flex cursor-pointer items-center gap-2">
              <RadioGroupItem id="pick-source-dataset" value="dataset" />{" "}
              {translate("host:m_279b39ba562a")}{" "}
            </Label>
            <Label htmlFor="pick-source-cube" className="flex cursor-pointer items-center gap-2">
              <RadioGroupItem id="pick-source-cube" value="cube" />{" "}
              {translate("host:m_0dcd014156b8")}{" "}
            </Label>
          </RadioGroup>
        </fieldset>
      )}
      {sourceKind === "dataset" ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="pick-dataset">{translate("host:m_187288e87023")}</Label>
          <Select value={datasetId} onValueChange={pickDataset}>
            <SelectTrigger id="pick-dataset" className="w-full">
              <SelectValue
                placeholder={
                  datasets.isLoading
                    ? translate("host:m_21bd738e0d71")
                    : translate("host:m_5f91ed3b11a0")
                }
              />
            </SelectTrigger>
            <SelectContent>
              {(datasets.data || []).map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {localizedRecordField(d, "name", uiLocale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {datasets.error && <p role="alert">{datasets.error.message}</p>}
          {!datasets.isLoading && !datasets.data?.length && (
            <p className="text-muted-foreground text-xs">{translate("host:m_059021f09949")}</p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Label htmlFor="pick-model">{translate("host:m_25813f5afad2")}</Label>
          <Select value={modelKey} onValueChange={pickModel}>
            <SelectTrigger id="pick-model" className="w-full">
              <SelectValue
                placeholder={
                  models.isLoading
                    ? translate("host:m_21bd738e0d71")
                    : translate("host:m_dc7c0ac8396c")
                }
              />
            </SelectTrigger>
            <SelectContent>
              {choices.map((c) => (
                <SelectItem key={c.key} value={c.key}>
                  {localizedRecordField(c.model, "name", uiLocale)} / {c.view}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {models.error && <p role="alert">{models.error.message}</p>}
          {!models.isLoading && !choices.length && (
            <p className="text-muted-foreground text-xs">{translate("host:m_d679c8125b65")}</p>
          )}
        </div>
      )}
    </div>
  );
}






export function SourceSwitcher({
  tool,
  current,
  disabled,
  onPick,
}: {
  tool: ExplorerTool;
  current: ExplorerBinding | null;
  disabled?: boolean;
  onPick: (binding: ExplorerBinding) => Promise<void> | void;
}) {
  const { locale: uiLocale } = useLocale();

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ExplorerBinding | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setDraft(null);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" disabled={disabled} className="gap-1">
          <Database className="size-4" />
          <span className="max-w-60 truncate">
            {current ? sourceLabel(current) : translate("host:m_12426e921979")}
          </span>
          <ChevronDown className="size-3.5 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-3">
        <p className="text-sm font-medium">{translate("host:m_186be2232e2c")}</p>
        <SourcePicker tool={tool} onChange={setDraft} />
        {current && (
          <Alert>
            <AlertDescription className="text-xs">
              {" "}
              {translate("host:m_124ab4e10689")}{" "}
            </AlertDescription>
          </Alert>
        )}
        <Button
          size="sm"
          disabled={!draft || busy}
          onClick={() => {
            if (!draft) return;
            setBusy(true);
            void Promise.resolve(onPick(draft))
              .then(() => {
                setOpen(false);
                setDraft(null);
              })
              .finally(() => setBusy(false));
          }}
        >
          {current ? translate("host:m_e4aeea0c9011") : translate("host:m_0acc4ac2e0c3")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
