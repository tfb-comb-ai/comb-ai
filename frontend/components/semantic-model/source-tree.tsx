"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { ChevronRight, Database, Table2, X } from "lucide-react";
import { Plus } from "@/components/icons/animated";
import { Reveal } from "@/components/motion";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { HelpTip } from "@/components/help-tip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CollectionTableCandidate, SemanticModelDraft } from "@/lib/contracts.gen";

type Collection = {
  name: string;
  latest: number;

  tables: CollectionTableCandidate[];
};


function groupByCollection(items: CollectionTableCandidate[]) {
  const collections = new Map<string, Collection>();
  for (const c of items) {
    const entry = collections.get(c.collection_id);
    if (!entry || c.definition_revision > entry.latest)
      collections.set(c.collection_id, {
        name: c.collection_name,
        latest: c.definition_revision,
        tables: [c],
      });
    else if (c.definition_revision === entry.latest) entry.tables.push(c);
  }
  return collections;
}

function CandidateRow({
  candidate,
  bound,
  disabled,
  onAdd,
}: {
  candidate: CollectionTableCandidate;
  bound: string[];
  disabled: boolean;
  onAdd: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const columns = (candidate.dataset?.columns ?? candidate.columns).length;
  const add = (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={translate("host:m_6446f58f32f9", { v0: candidate.name })}
      disabled={disabled || !candidate.available}
      onClick={onAdd}
    >
      <Plus />
    </Button>
  );
  return (
    <div className="hover:bg-accent/50 flex min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-xs">
      <Table2 className="text-muted-foreground size-3 shrink-0" />
      <span
        className={"min-w-0 truncate " + (candidate.available ? "" : "text-muted-foreground")}
        title={candidate.name}
      >
        {localizedRecordField(candidate, "name", uiLocale)}
      </span>
      <span className="text-muted-foreground min-w-0 shrink-[2] truncate text-[11px]">

        {candidate.direct
          ? translate("host:m_1c5354da9bf0")
          : candidate.unstored
            ? translate("host:m_27ed8c7a267a")
            : translate("host:m_f17ca70722df")}{" "}
        · {columns} {translate("host:m_c06d21404eee")}{" "}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {bound.length > 0 && (
          <Badge
            variant="secondary"
            className="h-4 px-1 text-[10px]"
            title={translate("host:m_1afa5cb50bbd", { v0: bound.join("、") })}
          >
            ✓×{bound.length}
          </Badge>
        )}
        {candidate.available ? (
          add
        ) : (

          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="rounded-md">
                {add}
              </span>
            </TooltipTrigger>
            <TooltipContent side="right">
              {candidate.reason || translate("host:m_f36cac96220b")}
            </TooltipContent>
          </Tooltip>
        )}
      </span>
    </div>
  );
}


function CollectionGroup({
  title,
  used,
  disabled,
  onRemove,
  children,
}: {
  title: string;
  used: string[];
  disabled: boolean;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  const { locale: uiLocale } = useLocale();

  const [open, setOpen] = useState(true);
  const remove = (
    <Button
      variant="ghost"
      size="icon-xs"
      className="text-muted-foreground"
      aria-label={translate("host:m_bec6c5a1c1e3", { v0: title })}
      disabled={disabled || used.length > 0}
      onClick={onRemove}
    >
      <X />
    </Button>
  );
  return (
    <div className="flex flex-col">
      <div className="hover:bg-accent flex min-w-0 items-center rounded pr-0.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 py-1.5 text-left text-sm font-medium"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronRight
            className={"size-3.5 shrink-0 transition-transform " + (open ? "rotate-90" : "")}
          />
          <Database className="text-muted-foreground size-3.5 shrink-0" />
          <span className="min-w-0 truncate" title={title}>
            {title}
          </span>
        </button>
        {used.length ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="rounded-md">
                {remove}
              </span>
            </TooltipTrigger>
            <TooltipContent side="right">
              {" "}
              {translate("host:m_83eec76b3911")} {used.length} {translate("host:m_406bf2e77195")}
              {used.join("、")}
              {translate("host:m_aab9ac8a2a95")}{" "}
            </TooltipContent>
          </Tooltip>
        ) : (
          remove
        )}
      </div>
      <Reveal open={open} className="flex flex-col gap-0.5 pb-1 pl-6">
        {children}
      </Reveal>
    </div>
  );
}








export function SourceTree({
  draft,
  candidates,
  loading,
  error,
  disabled,
  onAdd,
  onCollectionsChange,
}: {
  draft: SemanticModelDraft;
  candidates: CollectionTableCandidate[] | undefined;
  loading: boolean;
  error?: string;
  disabled: boolean;
  onAdd: (candidate: CollectionTableCandidate) => void;
  onCollectionsChange: (collections: string[]) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [search, setSearch] = useState("");
  const [picking, setPicking] = useState(false);
  const [pending, setPending] = useState<{
    candidate: CollectionTableCandidate;
    bound: string[];
  } | null>(null);

  if (loading)
    return (
      <div className="flex shrink-0 flex-col gap-2">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  if (error)
    return (
      <div className="flex shrink-0 flex-col gap-2">
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      </div>
    );

  const all = candidates ?? [];
  const catalog = groupByCollection(all);

  const usedBy = new Map<string, string[]>();
  for (const [name, b] of Object.entries(draft.bindings ?? {}))
    if (b.collection_id)
      usedBy.set(b.collection_id, [...(usedBy.get(b.collection_id) ?? []), name]);
  const chosen = draft.collections ?? [];

  const legacy = Object.values(draft.bindings ?? {}).filter((b) => b.dataset_id).length;
  const mounted = [...new Set([...chosen, ...usedBy.keys()])];
  const q = search.trim().toLowerCase();
  const matches = (c: CollectionTableCandidate) =>
    !q || `${c.collection_name} ${c.name}`.toLowerCase().includes(q);


  const boundTo = (c: CollectionTableCandidate) =>
    Object.entries(draft.bindings ?? {})
      .filter(([, b]) => b.collection_id === c.collection_id && b.table_id === c.table_id)
      .map(([name]) => name);
  const add = (candidate: CollectionTableCandidate) => {
    const bound = boundTo(candidate);
    if (bound.length) setPending({ candidate, bound });
    else onAdd(candidate);
  };
  const rows = (items: CollectionTableCandidate[]) =>
    items
      .filter(matches)
      .map((c) => (
        <CandidateRow
          key={c.table_id}
          candidate={c}
          bound={boundTo(c)}
          disabled={disabled}
          onAdd={() => add(c)}
        />
      ));
  const addable = [...catalog].filter(([id]) => !mounted.includes(id));

  return (

    <div className="flex shrink-0 flex-col gap-2">
      <div className="flex items-center gap-1">
        <h3 className="text-muted-foreground pl-1.5 text-xs font-medium whitespace-nowrap">
          {" "}
          {translate("host:m_675c38e5f9b8")}
          {mounted.length}）
        </h3>

        {mounted.length === 0 ? (
          <HelpTip side="right">
            {legacy
              ? translate("host:m_33d8d47845a9", { v0: legacy })
              : translate("host:m_1735c3978ff4")}
          </HelpTip>
        ) : null}
        <Button
          variant="ghost"
          size="xs"
          className="ml-auto shrink-0 px-1.5"
          disabled={disabled}
          onClick={() => setPicking(true)}
        >
          <Plus /> {translate("host:m_68c51114a0c3")}{" "}
        </Button>
      </div>
      {mounted.length > 0 ? (
        <Input
          aria-label={translate("host:m_10accfeb8a8f")}
          placeholder={translate("host:m_3f8d0274c986")}
          className="h-8"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      ) : null}
      <div className="flex flex-col">
        {mounted.map((id) => {
          const collection = catalog.get(id);
          const used = usedBy.get(id) ?? [];
          const remove = () => onCollectionsChange(chosen.filter((item) => item !== id));
          if (!collection)
            return (
              <CollectionGroup
                key={id}
                title={id}
                used={used}
                disabled={disabled}
                onRemove={remove}
              >
                <p className="text-muted-foreground px-1.5 py-1 text-xs">
                  {" "}
                  {translate("host:m_87005c9d8415")}{" "}
                </p>
              </CollectionGroup>
            );
          if (q && !collection.tables.some(matches)) return null;
          return (
            <CollectionGroup
              key={id}
              title={`${collection.name} r${collection.latest}`}
              used={used}
              disabled={disabled}
              onRemove={remove}
            >
              {rows(collection.tables)}
            </CollectionGroup>
          );
        })}
      </div>
      <CommandDialog
        open={picking}
        onOpenChange={setPicking}
        title={translate("host:m_68c51114a0c3")}
        description={translate("host:m_9f886388a8db")}
      >

        <Command>
          <CommandInput placeholder={translate("host:m_ff84148030b1")} />
          <CommandList>
            <CommandEmpty>
              {!all.length
                ? translate("host:m_144404969708")
                : addable.length
                  ? translate("host:m_8e7e92cb0364")
                  : translate("host:m_efa298deb934")}
            </CommandEmpty>
            {addable.map(([id, collection]) => {
              const tables = collection.tables;
              const unavailable = tables.filter((t) => !t.available).length;
              return (
                <CommandItem
                  key={id}
                  value={`${collection.name} ${id}`}
                  onSelect={() => {
                    onCollectionsChange([...chosen, id]);
                    setPicking(false);
                  }}
                >
                  <Database className="text-muted-foreground" />
                  <span className="min-w-0 truncate">
                    {localizedRecordField(collection, "name", uiLocale)}
                  </span>
                  <span className="text-muted-foreground ml-auto shrink-0 text-xs">
                    r{collection.latest} · {tables.length} {translate("host:m_a2b22d3a5ca3")}{" "}
                    {unavailable ? translate("host:m_d6dcf319b9b7", { v0: unavailable }) : ""}
                  </span>
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </CommandDialog>
      <AlertDialog open={!!pending} onOpenChange={(open) => !open && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              「{localizedRecordField(pending?.candidate, "name", uiLocale)}
              {translate("host:m_7aab9eb314e1")}
              {pending?.bound.join("、")}）
            </AlertDialogTitle>
            <AlertDialogDescription> {translate("host:m_def0f8619a9a")} </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate("host:m_2cd0f3be8738")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => pending && onAdd(pending.candidate)}>
              {" "}
              {translate("host:m_a803cfd4974f")}{" "}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
