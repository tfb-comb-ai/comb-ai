"use client";

import { ChevronDown, ChevronRight, Users, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { PersonLabel, UserPicker } from "@/components/user-picker";
import { UserRef } from "@/components/user-ref";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { useGovernance } from "@/lib/authorization-hooks";
import type {
  AccessGroupSsoPeople,
  PeopleResolveResult,
  PolicyMember,
  SpaceSummary,
} from "@/lib/contracts.gen";
import { ee } from "@/lib/ee";
import { addUsers, addedRows, pastedIds, removeMember, type Origin } from "@/lib/member-editor";
import { useSpaceResource } from "@/lib/space-hooks";
import { canReadSpaceRoster } from "@/lib/space-role-assignments";
import { SelectionChecks } from "./governance-shared";






export function MemberEditor({
  space,
  value,
  onChange,
  allowGroups = true,
  allowSso = true,
}: {
  space: SpaceSummary;
  value: PolicyMember[];
  onChange: (next: PolicyMember[]) => void;
  allowGroups?: boolean;
  allowSso?: boolean;
}) {
  const people = useSpaceResource(space.id, "members", canReadSpaceRoster(space.permissions));
  const groups = useGovernance(space.id, "groups");
  const roster = people.data ?? [];
  const spaceGroups = groups.data ?? [];
  const [origin, setOrigin] = useState<Origin>(() => new Map());

  const [known, setKnown] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const card = { space: space.id, spacePerms: space.permissions };
  const userIds = value.filter((m) => m.kind === "user").map((m) => m.id);


  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  });

  const { directorySync } = ee;

  const canPickSso = (directorySync?.useCanAdd ?? (() => false))();
  const sso = allowSso && canPickSso;

  const nameOf = (m: PolicyMember) =>
    m.kind === "group"
      ? (spaceGroups.find((g) => g.id === m.id)?.name ?? m.id)
      : (roster.find((p) => p.user_id === m.id)?.display_name ?? known[m.id] ?? m.id);

  const addSso = async (groupId: string, groupName: string) => {
    try {
      const got = await api.get<AccessGroupSsoPeople>(
        `/data-access-groups/sso-people?space_id=${encodeURIComponent(space.id)}&group_id=${encodeURIComponent(groupId)}`,
      );
      const current = latest.current;
      const have = new Set(current.filter((m) => m.kind === "user").map((m) => m.id));
      const fresh = got.user_ids.filter((id) => !have.has(id));
      onChange(addUsers(current, got.user_ids));
      setOrigin((now) => new Map([...now, ...fresh.map((id) => [id, groupName] as const)]));
      toast.success(translate("host:m_2492c5bbe2a3", { v0: got.user_ids.length }));
      const skipped = (got.outside_space ?? 0) + (got.without_account ?? 0);
      if (skipped) toast.info(translate("host:m_b6cf5d10c639", { v0: skipped }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const setGroups = (ids: string[]) => {
    const kept = value.filter((m) => m.kind !== "group" || ids.includes(m.id));
    const have = new Set(kept.filter((m) => m.kind === "group").map((m) => m.id));
    onChange([
      ...kept,
      ...ids.filter((id) => !have.has(id)).map((id) => ({ kind: "group" as const, id })),
    ]);
  };

  const rows = addedRows(value, origin, q, nameOf);
  const remove = (m: PolicyMember) => onChange(removeMember(value, m));
  const removeButton = (m: PolicyMember) => (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="size-6 shrink-0"
      aria-label={translate("host:m_6135d4159e89")}
      data-member-remove={`${m.kind}:${m.id}`}
      onClick={() => remove(m)}
    >
      <X className="size-3.5" />
    </Button>
  );

  return (
    <div className="flex min-w-0 flex-col gap-3" data-member-editor>
      <Tabs defaultValue="people">
        <TabsList>
          <TabsTrigger value="people">{translate("common:settings.subject.user")}</TabsTrigger>
          {sso && <TabsTrigger value="sso">{translate("host:m_42c889dbc636")}</TabsTrigger>}
          {allowGroups && (
            <TabsTrigger value="groups">{translate("host:m_963ead08d78d")}</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="people" className="flex flex-col gap-2">
          <UserPicker
            people={roster}
            exclude={userIds}
            value=""
            onChange={(id) => id && onChange(addUsers(value, [id]))}
            aria-label={translate("common:settings.subject.user")}
          />
          <p className="text-muted-foreground text-xs">{translate("host:m_55719ec615e2")}</p>
          <BulkPaste
            spaceId={space.id}
            onAdd={(ids, hits) => {
              setKnown((now) => ({ ...now, ...hits }));
              onChange(addUsers(value, ids));
            }}
          />
        </TabsContent>
        {sso && directorySync && (
          <TabsContent value="sso" className="flex flex-col gap-2">
            <directorySync.GroupPicker
              spaceId={space.id}
              value={null}
              onChange={(picked) => picked && void addSso(picked.id, picked.name)}
            />
            <p className="text-muted-foreground text-xs">{translate("host:m_7caecb7a8123")}</p>
          </TabsContent>
        )}
        {allowGroups && (
          <TabsContent value="groups" className="flex flex-col gap-2">
            {spaceGroups.length ? (
              <SelectionChecks
                options={spaceGroups.map((g) => ({ id: g.id, label: g.name }))}
                selected={value.filter((m) => m.kind === "group").map((m) => m.id)}
                onChange={setGroups}
              />
            ) : (
              <p className="text-muted-foreground text-xs">{translate("host:m_027421cbc363")}</p>
            )}
            <p className="text-muted-foreground text-xs">{translate("host:m_f50fea469ac5")}</p>
          </TabsContent>
        )}
      </Tabs>

      <div className="rounded-md border" data-member-added>
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <span className="text-xs font-medium">
            {translate("host:m_8d231df7adf3", {
              v0: userIds.length,
              v1: value.length - userIds.length,
            })}
          </span>
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={translate("host:m_44ce7ae909bb")}
            aria-label={translate("host:m_44ce7ae909bb")}
            className="ml-auto h-7 w-40"
          />
        </div>
        {value.length === 0 ? (
          <p className="text-muted-foreground px-3 py-3 text-xs">
            {translate("host:m_04ab534300f3")}
          </p>
        ) : (
          <ul className="max-h-72 divide-y overflow-y-auto">
            {rows.groups.map((m) => {
              const group = spaceGroups.find((g) => g.id === m.id);
              const expanded = open.has(m.id);
              return (
                <li key={`group:${m.id}`} data-member-row={`group:${m.id}`} className="px-3 py-1.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm"
                      aria-expanded={expanded}
                      onClick={() =>
                        setOpen((now) => {
                          const next = new Set(now);
                          if (expanded) next.delete(m.id);
                          else next.add(m.id);
                          return next;
                        })
                      }
                    >
                      {expanded ? (
                        <ChevronDown className="size-3.5 shrink-0" />
                      ) : (
                        <ChevronRight className="size-3.5 shrink-0" />
                      )}
                      <Users className="text-muted-foreground size-4 shrink-0" />
                      <span className="truncate">{nameOf(m)}</span>
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {translate("host:m_ee62a431e96e", { v0: group?.member_ids.length ?? 0 })}
                      </span>
                    </button>
                    {removeButton(m)}
                  </div>
                  {expanded && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1 py-1 pl-10 text-xs">
                      {(group?.member_ids ?? []).map((id) => (
                        <UserRef key={id} id={id} {...card} />
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
            {rows.users.map(({ id, via }) => {
              const person = roster.find((p) => p.user_id === id);
              const m = { kind: "user" as const, id };
              return (
                <li
                  key={`user:${id}`}
                  data-member-row={`user:${id}`}
                  className="flex items-center gap-2 px-3 py-1.5"
                >
                  <span className="min-w-0 flex-1">
                    {person ? (
                      <PersonLabel person={person} card={card} />
                    ) : (
                      <UserRef id={id} name={known[id]} {...card} />
                    )}
                  </span>
                  {via && (
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {translate("host:m_91b2bccd4486", { v0: via })}
                    </span>
                  )}
                  {removeButton(m)}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}


function BulkPaste({
  spaceId,
  onAdd,
}: {
  spaceId: string;
  onAdd: (ids: string[], names: Record<string, string>) => void;
}) {
  const [shown, setShown] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PeopleResolveResult | null>(null);
  const [withOutside, setWithOutside] = useState(false);
  if (!shown)
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="self-start"
        onClick={() => setShown(true)}
      >
        {translate("host:m_49836e21209c")}
      </Button>
    );
  const resolve = async () => {
    setBusy(true);
    try {
      setResult(
        await api.post<PeopleResolveResult>(
          `/spaces/${encodeURIComponent(spaceId)}/people/resolve`,
          { text },
        ),
      );
      setWithOutside(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const found = result?.found ?? [];
  const outside = new Set(result?.outside ?? []);
  const ids = result ? pastedIds(result, withOutside) : [];
  const list = (title: string, items: string[], attr: string) =>
    items.length > 0 && (
      <div data-paste-list={attr}>
        <p className="text-xs font-medium">{title}</p>
        <p className="text-muted-foreground text-xs break-all">{items.join("、")}</p>
      </div>
    );
  return (
    <div className="flex flex-col gap-2 rounded-md border p-2" data-bulk-paste>
      <Textarea
        value={text}
        maxLength={20000}
        rows={4}
        onChange={(e) => setText(e.target.value)}
        placeholder={translate("host:m_d5d2c8835546")}
        aria-label={translate("host:m_49836e21209c")}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="self-start"
        disabled={busy || !text.trim()}
        onClick={() => void resolve()}
      >
        {translate("host:m_d11889af0ebe")}
      </Button>
      {result && (
        <div className="flex flex-col gap-2" data-paste-result>
          <p className="text-xs">
            {translate("host:m_822ad97af1f5", {
              v0: found.length,
              v1: result.unknown?.length ?? 0,
              v2: outside.size,
              v3: result.ambiguous?.length ?? 0,
            })}
          </p>
          {list(translate("host:m_c2f112730bd8"), result.unknown ?? [], "unknown")}
          {list(translate("host:m_1b27daf7a976"), result.ambiguous ?? [], "ambiguous")}
          {outside.size > 0 && (
            <div data-paste-list="outside">
              {list(
                translate("host:m_690e457d515f"),
                found.filter((p) => outside.has(p.user_id)).map((p) => p.display_name),
                "outside-names",
              )}
              <Label className="mt-1 flex items-center gap-2 text-xs font-normal">
                <Checkbox
                  checked={withOutside}
                  onCheckedChange={(checked) => setWithOutside(checked === true)}
                />
                {translate("host:m_00c33159f64d")}
              </Label>
            </div>
          )}
          <Button
            type="button"
            size="sm"
            className="self-start"
            disabled={!ids.length}
            onClick={() => {
              onAdd(ids, Object.fromEntries(found.map((p) => [p.user_id, p.display_name])));
              toast.success(translate("host:m_efe82629adcd", { v0: ids.length }));
              setResult(null);
              setText("");
            }}
          >
            {translate("host:m_dc6d3b6274da", { v0: ids.length })}
          </Button>
        </div>
      )}
    </div>
  );
}
