"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";











import { useDeleteAsset } from "@/components/recycle/provider";
import { useRef, useState } from "react";
import { Braces, Pencil, Search } from "lucide-react";
import { Plus, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { useSpace } from "@/components/space-provider";
import { SpaceScopeBadge } from "@/components/space-scope";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { VariableOut, VariableSave } from "@/lib/contracts.gen";
import { ApiError } from "@/lib/api";
import {
  useSaveVariable,
  useSaveVariableGroup,
  useVariableGroups,
  useVariables,
  useWhoAmI,
} from "@/lib/hooks";


type VarType = NonNullable<VariableSave["type"]>;

const TYPES: { value: VarType; label: string; hint: string }[] = [
  {
    value: "text",
    get label() {
      return translate("host:m_dd81861811e5");
    },
    hint: "",
  },
  {
    value: "number",
    get label() {
      return translate("host:m_c5500a58e0c5");
    },
    get hint() {
      return translate("host:m_aa261c9e9995");
    },
  },
  {
    value: "decimal",
    get label() {
      return translate("host:m_4db33ee938e5");
    },
    get hint() {
      return translate("host:m_a3abc01a528c");
    },
  },
  {
    value: "boolean",
    get label() {
      return translate("host:m_8e607148f445");
    },
    hint: "true / false",
  },
  {
    value: "date",
    get label() {
      return translate("host:m_70d0c1b33626");
    },
    hint: "YYYY-MM-DD",
  },
  {
    value: "datetime",
    get label() {
      return translate("host:m_8b6ff498515b");
    },
    hint: "YYYY-MM-DD HH:MM",
  },
  {
    value: "enum",
    get label() {
      return translate("host:m_74bb506bbf61");
    },
    get hint() {
      return translate("host:m_3da803f387c0");
    },
  },
];

const EMPTY: VariableSave = {
  name: "",
  label_zh: "",
  label_en: "",
  description: "",
  type: "text",
  value: "",
  max_length: null,
  choices: [],
};

export function VariablesSettings({
  scope = "personal",
  spaceId,
}: {
  scope?: "personal" | "system" | "space";
  spaceId?: string;
}) {
  const { locale: uiLocale } = useLocale();

  const { spaces } = useSpace();
  const who = useWhoAmI();
  const canCreateGroup = scope === "personal" || who.data?.role === "admin";
  const current = spaces.find((space) => space.id === spaceId);
  const deleteAsset = useDeleteAsset();
  const groups = useVariableGroups(spaceId);
  const variables = useVariables(spaceId);
  const scopedGroups = (groups.data ?? []).filter(
    (group) => group.scope === scope && (scope !== "space" || group.space_id === spaceId),
  );
  const saveGroup = useSaveVariableGroup();
  const saveVariable = useSaveVariable();

  const [groupOpen, setGroupOpen] = useState(false);
  const [groupForm, setGroupForm] = useState({
    name: "",
    scope,
  });
  const [editing, setEditing] = useState<{ groupId: string; id?: string } | null>(null);
  const [form, setForm] = useState<VariableSave>(EMPTY);
  const [search, setSearch] = useState("");
  const groupTrigger = useRef<HTMLButtonElement | null>(null);
  const variableTrigger = useRef<HTMLButtonElement | null>(null);

  const editable = scopedGroups.filter((g) => g.editable);

  const open = (groupId: string, row?: VariableOut) => {
    setForm(row ? { ...EMPTY, ...row } : EMPTY);
    setEditing({ groupId, id: row?.id });
  };

  const submit = () => {
    if (!editing || !editable.some((group) => group.id === editing.groupId)) return;
    saveVariable.mutate(
      { groupId: editing.groupId, payload: form, variableId: editing.id },
      {
        onSuccess: () => {
          setEditing(null);
          toast.success(translate("host:m_1bd91a7d0c53"));
        },
        onError: (error) =>
          toast.error(translate("host:m_6309a3bb5ba4"), {
            description:
              error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
          }),
      },
    );
  };

  const rows = variables.data ?? [];
  const matches = (row: VariableOut) =>
    [row.name, row.label_zh, row.label_en, row.description, row.value]
      .join(" ")
      .toLocaleLowerCase(uiLocale)
      .includes(search.trim().toLocaleLowerCase(uiLocale));
  const visibleGroups = scopedGroups.filter(
    (group) => !search.trim() || rows.some((row) => row.group_id === group.id && matches(row)),
  );

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader
        title={translate(`common:settings.variableTitle.${scope}`)}
        description={translate("common:settings.variablesDescription")}
        actions={
          canCreateGroup ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={(event) => {
                groupTrigger.current = event.currentTarget;
                setGroupOpen(true);
              }}
            >
              <Plus /> {translate("host:m_002edc0ed1c4")}{" "}
            </Button>
          ) : undefined
        }
      />

      {!canCreateGroup && (
        <Alert>
          <AlertDescription>{translate("common:settings.executionRequiresAdmin")}</AlertDescription>
        </Alert>
      )}
      {(groups.error || variables.error) && (
        <Alert variant="destructive">
          <AlertDescription>{(groups.error || variables.error)?.message}</AlertDescription>
        </Alert>
      )}

      {scopedGroups.length > 0 && (
        <div className="relative w-full sm:max-w-sm">
          <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={translate("common:settings.searchVariables")}
            placeholder={translate("common:settings.searchVariables")}
            className="h-9 pl-9"
          />
        </div>
      )}

      {groups.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : scopedGroups.length === 0 ? (
        <Card>
          <CardContent>
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Braces />
                </EmptyMedia>
                <EmptyTitle>{translate("host:m_19ec2f2d9f9c")}</EmptyTitle>
                <EmptyDescription> {translate("host:m_0f413474da95")} </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>
      ) : (
        visibleGroups.map((group) => {
          const items = rows.filter((r) => r.group_id === group.id && matches(r));
          return (
            <section key={group.id} className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold">
                  {localizedRecordField(group, "name", uiLocale)}
                </h2>
                {group.scope === "space" ? (
                  <SpaceScopeBadge spaceId={group.space_id} />
                ) : (
                  <Badge variant="secondary" className="rounded-sm text-[10px]">
                    {group.scope === "system"
                      ? translate("host:m_63d6b47116de")
                      : translate("host:m_7f1d9dd04cd1")}
                  </Badge>
                )}
                {!group.editable ? (
                  <span className="text-muted-foreground text-xs">
                    {translate("host:m_3b5ec3533b0e")}
                  </span>
                ) : null}
                <div className="flex-1" />
                {group.editable ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={(event) => {
                      variableTrigger.current = event.currentTarget;
                      open(group.id);
                    }}
                  >
                    <Plus /> {translate("host:m_300a3219c4cd")}{" "}
                  </Button>
                ) : null}
              </div>
              {group.description && (
                <p className="text-muted-foreground -mt-2 text-xs leading-relaxed">
                  {group.description}
                </p>
              )}
              <Card className="gap-0 rounded-sm py-0">
                <CardContent className="p-0">
                  {items.length === 0 ? (
                    <p className="text-muted-foreground px-4 py-6 text-center text-xs">
                      {" "}
                      {translate("host:m_bd5995ee1d36")}{" "}
                    </p>
                  ) : (
                    <Table data-variable-table="">
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead>{translate("host:m_f2bde54db6cd")}</TableHead>
                          <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
                          <TableHead>{translate("host:m_ba40014ff496")}</TableHead>
                          <TableHead>{translate("host:m_cda1d55c5231")}</TableHead>
                          <TableHead className="text-right">
                            {translate("host:m_ed31fbb483ee")}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {items.map((row) => (
                          <TableRow key={row.id}>
                            <TableCell className="figure text-xs">{`{{var.${row.name}}}`}</TableCell>
                            <TableCell
                              data-label={translate("host:m_d44e9b3d3b31")}
                              className="text-sm"
                            >
                              {localizedRecordField(row, "label", uiLocale) ||
                                (uiLocale === "zh-CN" ? row.label_zh : row.label_en) ||
                                row.label_zh ||
                                row.label_en ||
                                "—"}
                            </TableCell>
                            <TableCell
                              data-label={translate("host:m_ba40014ff496")}
                              className="text-muted-foreground text-xs"
                            >
                              {TYPES.find((t) => t.value === row.type)?.label ?? row.type}
                            </TableCell>
                            <TableCell
                              data-label={translate("host:m_cda1d55c5231")}
                              className="figure max-w-48 truncate text-xs"
                              title={row.value ?? undefined}
                            >
                              {row.value || "—"}
                            </TableCell>
                            <TableCell className="text-right">
                              {group.editable ? (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="size-8"
                                    aria-label={translate("host:m_051836569928")}
                                    onClick={(event) => {
                                      variableTrigger.current = event.currentTarget;
                                      open(group.id, row);
                                    }}
                                  >
                                    <Pencil />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="text-muted-foreground hover:text-destructive size-8"
                                    aria-label={translate("host:m_2f9daa828907")}
                                    onClick={() =>
                                      deleteAsset({
                                        name: row.name,
                                        path: `/variables/items/${encodeURIComponent(row.id)}`,
                                      })
                                    }
                                  >
                                    <Trash2 />
                                  </Button>
                                </>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </section>
          );
        })
      )}
      {scopedGroups.length > 0 && visibleGroups.length === 0 && (
        <p className="text-muted-foreground rounded-sm border p-8 text-center text-sm">
          {translate("common:settings.noMatchingVariables")}
        </p>
      )}

      <Dialog open={groupOpen} onOpenChange={setGroupOpen}>
        <DialogContent
          className="sm:max-w-lg"
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            groupTrigger.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{translate("host:m_002edc0ed1c4")}</DialogTitle>
            <DialogDescription> {translate("host:m_8751a93472c0")} </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="g-name">{translate("host:m_6773310492a9")}</FieldLabel>
              <Input
                id="g-name"
                placeholder={translate("host:m_4b4ee005b3cf")}
                value={groupForm.name}
                onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="g-scope">{translate("host:m_91d422af707c")}</FieldLabel>
              <p className="text-sm">
                {scope === "space"
                  ? current
                    ? localizedRecordField(current, "name", uiLocale)
                    : spaceId
                  : scope === "system"
                    ? translate("host:m_599e3f4a215f")
                    : translate("host:m_3d3f2ef65f5e")}
              </p>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGroupOpen(false)}>
              {" "}
              {translate("host:m_2cd0f3be8738")}{" "}
            </Button>
            <Button
              disabled={!canCreateGroup || !groupForm.name.trim() || saveGroup.isPending}
              onClick={() => {
                if (!canCreateGroup) return;
                saveGroup.mutate(
                  {
                    name: groupForm.name,
                    description: "",
                    scope,
                    space_id: scope === "space" ? spaceId : undefined,
                  },
                  {
                    onSuccess: () => {
                      setGroupOpen(false);
                      setGroupForm({ name: "", scope });
                      toast.success(translate("host:m_090de59367a9"));
                    },
                    onError: (error) =>
                      toast.error(translate("host:m_7e6a71efbf63"), {
                        description:
                          error instanceof ApiError
                            ? error.message
                            : translate("host:m_4af4331eb2a6"),
                      }),
                  },
                );
              }}
            >
              {" "}
              {translate("host:m_cde2cd071d25")}{" "}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editing !== null} onOpenChange={(v) => !v && setEditing(null)}>
        <DialogContent
          className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            variableTrigger.current?.focus();
          }}
        >
          <DialogHeader className="shrink-0 border-b p-5">
            <DialogTitle>
              {editing?.id ? translate("host:m_53307ee34518") : translate("host:m_300a3219c4cd")}
            </DialogTitle>
            <DialogDescription> {translate("host:m_777efc92015b")} </DialogDescription>
          </DialogHeader>
          <FieldGroup className="min-h-0 flex-1 overflow-y-auto p-5">
            <Field>
              <FieldLabel htmlFor="v-name">{translate("host:m_2a2bcfb787b7")}</FieldLabel>
              <Input
                id="v-name"
                className="figure"
                placeholder="curr_scenario"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              <FieldDescription>
                {" "}
                {translate("host:m_5533f1bdb2be")}{" "}
                <span className="figure">{`{{var.${form.name || translate("host:m_6773310492a9")}}}`}</span>
                。
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="v-label">{translate("host:m_89d3021651a6")}</FieldLabel>
              <Input
                id="v-label"
                placeholder={translate("host:m_60912cb15e30")}
                value={form.label_zh ?? ""}
                onChange={(e) => setForm({ ...form, label_zh: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="v-label-en">{translate("host:m_427fb262e7f5")}</FieldLabel>
              <Input
                id="v-label-en"
                placeholder="Current scenario"
                value={form.label_en ?? ""}
                onChange={(e) => setForm({ ...form, label_en: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="v-type">{translate("host:m_ba40014ff496")}</FieldLabel>
              <Select
                value={form.type ?? "text"}
                onValueChange={(v) => setForm({ ...form, type: v as VarType })}
              >
                <SelectTrigger id="v-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {localizedRecordField(t, "label", uiLocale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>
                {TYPES.find((t) => t.value === form.type)?.hint || translate("host:m_b1b6dc075493")}
              </FieldDescription>
            </Field>
            {form.type === "enum" ? (
              <Field>
                <FieldLabel htmlFor="v-choices">{translate("host:m_23a6f4058e08")}</FieldLabel>
                <Input
                  id="v-choices"
                  placeholder="Plan、Actual、Forecast"
                  value={(form.choices ?? []).join("、")}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      choices: e.target.value
                        .split(/[、,]/)
                        .map((x) => x.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </Field>
            ) : null}
            {form.type === "text" ? (
              <Field>
                <FieldLabel htmlFor="v-len">{translate("host:m_e0db1c657498")}</FieldLabel>
                <Input
                  id="v-len"
                  type="number"
                  placeholder={translate("host:m_ada52c501dcb")}
                  value={form.max_length ?? ""}
                  onChange={(e) =>
                    setForm({ ...form, max_length: e.target.value ? Number(e.target.value) : null })
                  }
                />
              </Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="v-value">{translate("host:m_cda1d55c5231")}</FieldLabel>
              <Input
                id="v-value"
                className="figure"
                value={form.value ?? ""}
                onChange={(e) => setForm({ ...form, value: e.target.value })}
              />
              <FieldDescription> {translate("host:m_fa9b92c69879")} </FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter className="m-0 shrink-0 rounded-none p-5">
            <Button variant="outline" onClick={() => setEditing(null)}>
              {" "}
              {translate("host:m_2cd0f3be8738")}{" "}
            </Button>
            <Button
              disabled={
                !form.name.trim() ||
                saveVariable.isPending ||
                !editable.some((group) => group.id === editing?.groupId)
              }
              onClick={submit}
            >
              {" "}
              {translate("host:m_a3030bf8f16d")}{" "}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
