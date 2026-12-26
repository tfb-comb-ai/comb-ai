"use client";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useState } from "react";
import { Plus } from "@/components/icons/animated";

import { issuesAt } from "@/components/semantic-model/issues-badge";
import { SeverityDot } from "@/components/semantic-model/member-fields";
import { MemberTable } from "@/components/semantic-model/member-table";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  SelectGroup,
} from "@/components/ui/select";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/animate-ui/components/radix/tabs";
import type { DatasetSpec, SemanticModelDraft, SemanticModelIssue } from "@/lib/contracts.gen";
import {
  cubes,
  objects,
  parseJoinKeys,
  upsertJoin,
  type NativeObject,
  type Selection,
} from "@/lib/semantic-model";
import { cn } from "@/lib/utils";

export function Choice({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (s: string) => void;
  options: string[];
  label: string;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.filter(Boolean).map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

const RELATIONSHIP: Record<string, string> = {
  get many_to_one() {
    return translate("host:m_90e4a2a6f194");
  },
  get one_to_many() {
    return translate("host:m_e019a8f8bfc7");
  },
  get one_to_one() {
    return translate("host:m_0cc998eed7dd");
  },
};
type JoinRow = { source: string; target: string; join: NativeObject };





export function CubeInspector({
  draft,
  name,
  dataset,
  issues,
  disabled,
  onChange,
  onSelect,
  onDuplicateAsRole,
  onFocusMember,
  locateRequest,
  onLocated,
}: {
  draft: SemanticModelDraft;
  name: string;
  dataset: DatasetSpec | undefined;
  issues: SemanticModelIssue[];
  disabled: boolean;
  onChange: (d: SemanticModelDraft) => void;
  onSelect: (s: Selection) => void;
  onDuplicateAsRole: (name: string) => void;

  onFocusMember?: (kind: "dimensions" | "measures", member: string | null) => void;

  locateRequest?: string[] | null;
  onLocated?: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [tab, setTab] = useState("dimensions");
  const [focus, setFocus] = useState<{ kind: string; member: string } | null>(null);
  const all = cubes(draft);
  const cube = all.find((c) => c.name === name);
  if (!cube) return null;

  const outgoing: JoinRow[] = objects(cube.joins).map((join) => ({
    source: name,
    target: String(join.name),
    join,
  }));
  const incoming: JoinRow[] = all.flatMap((c) =>
    c.name === name
      ? []
      : objects(c.joins)
          .filter((join) => join.name === name)
          .map((join) => ({ source: String(c.name), target: name, join })),
  );
  useEffect(() => {
    const [, cube, section, target] = locateRequest ?? [];
    if (cube !== name || !target || (section !== "dimensions" && section !== "measures")) return;
    setTab(section);
    setFocus({ kind: section, member: target });
    onLocated?.();
  }, [locateRequest, name, onLocated]);
  const count = (kind: "dimensions" | "measures") => {
    const all = objects(cube[kind]);
    const hidden = all.filter((m) => m.public === false).length;
    return hidden ? `${all.length - hidden}+${hidden}` : `${all.length}`;
  };
  const countTitle = (kind: "dimensions" | "measures") => {
    const hidden = objects(cube[kind]).filter((m) => m.public === false).length;
    return hidden
      ? translate("host:m_4c719b93b399", {
          v0: hidden,
          v1:
            kind === "dimensions"
              ? translate("host:m_4fa164bacd53")
              : translate("host:m_105181cf0135"),
        })
      : undefined;
  };
  const tabDot = (section: string) => (
    <SeverityDot issues={issuesAt(issues, ["cubes", name, section])} />
  );
  const members = (kind: "dimensions" | "measures") => (
    <MemberTable
      draft={draft}
      cube={name}
      kind={kind}
      dataset={dataset}
      issues={issues}
      disabled={disabled}
      focus={focus?.kind === kind ? focus : null}
      onChange={onChange}
      onFocusMember={(member) => onFocusMember?.(kind, member)}
    />
  );

  return (
    <div className="flex flex-col gap-3">

      <Tabs
        value={tab}
        onValueChange={(next) => {
          setTab(next);

          setFocus(null);
        }}
      >
        <TabsList className="w-full">
          <TabsTrigger value="dimensions" title={countTitle("dimensions")}>
            {" "}
            {translate("host:m_7a4c9a9c7751")}
            {count("dimensions")}){tabDot("dimensions")}
          </TabsTrigger>
          <TabsTrigger value="measures" title={countTitle("measures")}>
            {" "}
            {translate("host:m_f96d19805296")}
            {count("measures")}){tabDot("measures")}
          </TabsTrigger>
          <TabsTrigger value="joins">
            {" "}
            {translate("host:m_1ca43998e5db")}
            {outgoing.length + incoming.length}){tabDot("joins")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="dimensions">{members("dimensions")}</TabsContent>
        <TabsContent value="measures">{members("measures")}</TabsContent>
        <TabsContent value="joins">
          <JoinList
            draft={draft}
            name={name}
            outgoing={outgoing}
            incoming={incoming}
            issues={issues}
            disabled={disabled}
            onChange={onChange}
            onSelect={onSelect}
            onDuplicateAsRole={onDuplicateAsRole}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}


function JoinList({
  draft,
  name,
  outgoing,
  incoming,
  issues,
  disabled,
  onChange,
  onSelect,
  onDuplicateAsRole,
}: {
  draft: SemanticModelDraft;
  name: string;
  outgoing: JoinRow[];
  incoming: JoinRow[];
  issues: SemanticModelIssue[];
  disabled: boolean;
  onChange: (d: SemanticModelDraft) => void;
  onSelect: (s: Selection) => void;
  onDuplicateAsRole: (name: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const all = cubes(draft);
  const titleOf = (cube: string) => String(all.find((c) => c.name === cube)?.title || cube);
  const targets = all
    .map((c) => String(c.name))
    .filter((cube) => cube !== name && !outgoing.some((row) => row.target === cube));
  const row = (item: JoinRow, index: number, out: boolean) => {
    const sql = typeof item.join.sql === "string" ? item.join.sql.trim() : "";
    const pairs = sql ? parseJoinKeys(sql, item.source, item.target) : undefined;
    const keys = !sql
      ? translate("host:m_b197b0bce63b")
      : pairs
        ? pairs.map((p) => `${p.source} = ${p.target}`).join(", ")
        : translate("host:m_963791b47b3f");
    const relationship = RELATIONSHIP[String(item.join.relationship)];
    return (
      <li key={`${item.source}>${item.target}>${index}`}>
        <button
          type="button"
          className="hover:bg-accent flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs"
          onClick={() => onSelect({ kind: "join", source: item.source, target: item.target })}
        >
          {out ? (
            <SeverityDot issues={issuesAt(issues, ["cubes", name, "joins", item.target])} />
          ) : null}
          <span className="shrink-0">
            {out ? "→" : "←"} {titleOf(out ? item.target : item.source)}
          </span>

          <span
            className={cn("shrink-0", relationship ? "text-muted-foreground" : "text-destructive")}
          >
            ·{" "}
            {relationship ??
              (item.join.relationship
                ? String(item.join.relationship)
                : translate("host:m_e22d501ed16b"))}
          </span>
          <span className="text-muted-foreground truncate font-mono">· {keys}</span>
        </button>
      </li>
    );
  };
  const group = (label: string, rows: JoinRow[], out: boolean, empty: string) => (
    <section>
      <h4 className="text-muted-foreground mb-1 px-2 text-xs font-medium">
        {label} ({rows.length})
      </h4>
      {rows.length ? (
        <ul>{rows.map((item, i) => row(item, i, out))}</ul>
      ) : (
        <p className="text-muted-foreground px-2 text-xs">{empty}</p>
      )}
    </section>
  );
  return (
    <div className="flex flex-col gap-3">
      {group(translate("host:m_76106b698e6f"), outgoing, true, translate("host:m_3b5e803b470d"))}
      {group(translate("host:m_d94f57b931f3"), incoming, false, translate("host:m_9ebbb91da754"))}
      {!outgoing.length && !incoming.length ? (
        <p className="text-muted-foreground px-2 text-xs"> {translate("host:m_6787f375f871")} </p>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="self-start" disabled={disabled}>
            <Plus /> {translate("host:m_74227d7378fd")}{" "}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-72">
          <DropdownMenuLabel className="text-xs">
            {translate("host:m_2719a8ea304b")} {titleOf(name)} {translate("host:m_831d93b72af9")}
          </DropdownMenuLabel>
          {targets.map((target) => (
            <DropdownMenuItem
              key={target}
              onSelect={() => {

                onChange(upsertJoin(draft, name, target, { sql: "" }));
                onSelect({ kind: "join", source: name, target });
              }}
            >
              {titleOf(target)}
              {titleOf(target) === target ? null : (
                <span className="text-muted-foreground font-mono text-xs">{target}</span>
              )}
            </DropdownMenuItem>
          ))}
          {targets.length ? null : (
            <DropdownMenuItem disabled>{translate("host:m_e9fcd5546461")}</DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onDuplicateAsRole(name)}>
            {" "}
            {translate("host:m_0f6e592cc32e")}{" "}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
