"use client";

import { CodeValue } from "@/components/code-value";
import { translate } from "@/i18n/runtime";

import { useSpace } from "@/components/space-provider";
import { X } from "lucide-react";
import { Plus } from "@/components/icons/animated";

import { Checkbox } from "@/components/animate-ui/components/radix/checkbox";
import { STAGGER, useFreshKeys } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectGroup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { DatasetColumn, DatasetSpec } from "@/lib/contracts.gen";
import { toggleKey } from "@/lib/table-key";

import { useSpaceResource } from "@/lib/space-hooks";
import { USER_SEARCH_KEY, searchUsers } from "@/lib/user-hooks";
import { UserPicker } from "@/components/user-picker";

const TYPES: DatasetColumn["type"][] = [
  "string",
  "integer",
  "decimal",
  "boolean",
  "date",
  "timestamp",
];


const PLATFORM = "__platform__";


export function DatasetForm({
  spec,
  isNew,
  section,
  canListUsers = false,
  onChange,
}: {
  spec: DatasetSpec;
  isNew: boolean;
  section: "basic" | "structure";

  canListUsers?: boolean;
  onChange: (next: DatasetSpec) => void;
}) {
  const { current } = useSpace();
  const folderSpace = spec.space_id ?? current?.id;
  const editing = { spec, isNew };
  const patch = (part: Partial<DatasetSpec>) => onChange({ ...spec, ...part });

  const rename = (name: string) => patch(isNew ? { name, id: "" } : { name });

  const freshRow = useFreshKeys(spec.columns.map((_, i) => String(i)));

  const patchColumn = (index: number, part: Partial<DatasetColumn>) => {
    patch({ columns: spec.columns.map((c, i) => (i === index ? { ...c, ...part } : c)) });
  };

  return (
    <FieldGroup>
      {section === "basic" ? (
        <>

          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="d-name">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
              <Input
                id="d-name"
                value={editing.spec.name}
                onChange={(e) => rename(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>{translate("host:m_e66883ffd17e")}</FieldLabel>
              <CodeValue id="d-id" code={editing.spec.id} />

              {editing.spec.id && editing.spec.table && editing.spec.table !== editing.spec.id ? (
                <FieldDescription data-testid="d-table">
                  {translate("host:m_af073797c083")}:{" "}
                  <span className="figure">{editing.spec.table}</span>
                </FieldDescription>
              ) : null}
              <FieldDescription>{translate("host:m_46ad45dd9bd9")}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="d-owner">{translate("host:m_a525346277ed")}</FieldLabel>
              <OwnerField
                value={spec.owner_id ?? null}
                spaceId={folderSpace ?? undefined}
                canList={canListUsers}
                onChange={(owner_id) => patch({ owner_id })}
              />
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="d-tags">{translate("host:m_1d0fd5f9336d")}</FieldLabel>
              <Input
                id="d-tags"
                value={(spec.tags ?? []).join(",")}
                onChange={(e) => patch({ tags: e.target.value.split(/[,，]/) })}
              />
              <FieldDescription>{translate("host:m_4b00d05d3297")}</FieldDescription>
            </Field>
          </div>
          <Field orientation="horizontal">
            <Checkbox
              id="d-uploads"
              checked={!!spec.uploads}
              onCheckedChange={(v) => patch({ uploads: v === true })}
            />
            <FieldLabel htmlFor="d-uploads" className="font-normal">
              {translate("common:codeRepo.table.uploads")}
            </FieldLabel>
          </Field>
        </>
      ) : (
        <>
          <Field>
            <FieldLabel>{translate("host:m_0d7e8fc12129")}</FieldLabel>
            <div className="space-y-1.5">
              <div
                className="text-muted-foreground flex items-center gap-1.5 text-xs"
                data-slot="column-head"
              >
                <span className="w-8 shrink-0 text-center">{translate("host:m_ecfc9d2e0157")}</span>
                <span className="flex-1 px-2.5">{translate("host:m_1782018cbb09")}</span>
                <span className="flex-1 px-2.5">{translate("host:m_4587cc06a981")}</span>
                <span className="flex-1 px-2.5">{translate("host:m_daede9881787")}</span>
                <span className="w-28 shrink-0 px-2.5">{translate("host:m_ba40014ff496")}</span>
                <span className="size-8 shrink-0" />
              </div>
              {editing.spec.columns.map((column, index) => (
                <div
                  key={index}
                  className={freshRow(String(index)) ? `space-y-2 ${STAGGER}` : "space-y-2"}
                >
                  <div className="flex items-center gap-1.5">
                    <span className="flex w-8 shrink-0 justify-center">
                      <Checkbox
                        aria-label={translate("host:m_49c12d0a265a")}
                        checked={(editing.spec.primary_key ?? []).includes(column.column)}


                        onCheckedChange={(v) =>
                          patch(toggleKey(editing.spec, column.column, v === true))
                        }
                      />
                    </span>
                    <Input
                      className="figure h-8 flex-1"
                      placeholder={translate("host:m_1782018cbb09")}
                      value={column.column}
                      onChange={(e) => patchColumn(index, { column: e.target.value })}
                    />
                    <Input
                      className="h-8 flex-1"
                      placeholder={translate("host:m_4587cc06a981")}
                      value={column.label ?? ""}
                      onChange={(e) => patchColumn(index, { label: e.target.value })}
                    />
                    <Input
                      className="h-8 flex-1"
                      placeholder={translate("host:m_96e121fc74d6")}
                      value={column.description ?? ""}
                      onChange={(e) => patchColumn(index, { description: e.target.value })}
                    />
                    <Select
                      value={column.type}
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
                        {TYPES.map((t) => (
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
                          onChange={(e) =>
                            patchColumn(index, { precision: Number(e.target.value) || 38 })
                          }
                        />
                        <Input
                          className="figure h-8 w-12"
                          type="number"
                          value={column.scale ?? 6}
                          onChange={(e) =>
                            patchColumn(index, { scale: Number(e.target.value) || 0 })
                          }
                        />
                      </>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground size-8 shrink-0"
                      aria-label={translate("host:m_e9f365447d8b")}
                      onClick={() =>
                        patch({
                          columns: editing.spec.columns.filter((_, i) => i !== index),
                          primary_key: (editing.spec.primary_key ?? []).filter(
                            (k) => k !== column.column,
                          ),
                        })
                      }
                    >
                      <X />
                    </Button>
                  </div>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  patch({
                    columns: [
                      ...editing.spec.columns,
                      { column: "", label: "", type: "string", nullable: true },
                    ],
                  })
                }
              >
                <Plus /> {translate("host:m_143eb0bfdf5f")}
              </Button>
            </div>
            <FieldDescription>{translate("host:m_065020f7d4ba")}</FieldDescription>
          </Field>

          <Field>
            <FieldLabel>{translate("host:m_8c811318c31d")}</FieldLabel>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">{translate("host:m_03aeb7c768b4")}</span>
              <Input
                className="figure h-8 w-16"
                type="number"
                value={editing.spec.retention?.keep_all_days ?? 7}
                onChange={(e) =>
                  patch({
                    retention: {
                      ...editing.spec.retention!,
                      keep_all_days: Number(e.target.value) || 0,
                    },
                  })
                }
              />
              <span className="text-muted-foreground">{translate("host:m_15a166d80656")}</span>
              <Input
                className="figure h-8 w-16"
                type="number"
                value={editing.spec.retention?.keep_daily_days ?? 90}
                onChange={(e) =>
                  patch({
                    retention: {
                      ...editing.spec.retention!,
                      keep_daily_days: Number(e.target.value) || 0,
                    },
                  })
                }
              />
              <span className="text-muted-foreground">{translate("host:m_c1b89cef8a70")}</span>
              <Input
                className="figure h-8 w-16"
                type="number"
                value={editing.spec.retention?.keep_monthly_months ?? 24}
                onChange={(e) =>
                  patch({
                    retention: {
                      ...editing.spec.retention!,
                      keep_monthly_months: Number(e.target.value) || 0,
                    },
                  })
                }
              />
              <span className="text-muted-foreground">{translate("host:m_e5afd16c6a36")}</span>
            </div>
          </Field>
        </>
      )}
    </FieldGroup>
  );
}






function OwnerField({
  value,
  spaceId,
  canList,
  onChange,
}: {
  value: string | null;
  spaceId: string | undefined;
  canList: boolean;
  onChange: (next: string | null) => void;
}) {
  const members = useSpaceResource(spaceId ?? "", "members", !!spaceId);
  if (!spaceId && !canList) {
    return (
      <Input
        id="d-owner"
        placeholder={translate("host:m_175950486bad")}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
      />
    );
  }

  return (
    <div className="flex min-w-0 gap-2">
      <UserPicker
        id="d-owner"
        className="min-w-0 flex-1"
        value={value ?? ""}
        people={spaceId ? (members.data ?? []) : undefined}
        search={spaceId ? undefined : searchUsers}
        searchKey={USER_SEARCH_KEY}
        placeholder={translate("host:m_484d55613910")}
        onChange={(id) => onChange(id || null)}
      />
      {value ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={translate("host:m_484d55613910")}
          onClick={() => onChange(null)}
        >
          <X />
        </Button>
      ) : null}
    </div>
  );
}
