"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { ApiError } from "@/lib/api";
import type { UserKeyOut, UserSummary } from "@/lib/contracts.gen";
import { useSetUserKey, useUserKeys } from "@/lib/identity-key-hooks";

const MANUAL = "manual";

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6");


function StateBadge({ state }: { state: UserKeyOut["state"] }) {
  const label = {
    ok: translate("host:m_3ecc4956bcdf"),
    none: translate("host:m_90d594278e65"),
    conflict: translate("host:m_45fb95610363"),
    duplicate: translate("host:m_609cf2fdf6ff"),
  }[state];
  const warn = state === "conflict" || state === "duplicate";
  return (
    <Badge
      variant={state === "ok" ? "secondary" : "outline"}
      className={warn ? "border-warning/50 bg-warning/15 text-warning-foreground" : undefined}
      data-state={state}
    >
      {label}
    </Badge>
  );
}


function reasonOf(state: UserKeyOut["state"]): string | null {
  if (state === "conflict") return translate("host:m_22c9bd2c57b3");
  if (state === "duplicate") return translate("host:m_6e82cbd908c5");
  if (state === "none") return translate("host:m_dc80ca21ac83");
  return null;
}







export function UserKeysDialog({
  user,
  onOpenChange,
}: {
  user: UserSummary | null;
  onOpenChange: (open: boolean) => void;
}) {
  useLocale();
  const keys = useUserKeys(user?.id ?? null);
  const list = keys.data ?? [];

  const labels = new Map(
    (user?.identities ?? []).map((item) => [
      item.provider_id,
      item.provider_label || item.provider_id,
    ]),
  );
  const sourceLabel = (source: string) =>
    source === MANUAL ? translate("host:m_d1ba87a368c0") : (labels.get(source) ?? source);

  return (
    <Dialog open={user !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{translate("host:m_9e704d8397e8", { v0: user?.code ?? "" })}</DialogTitle>
          <DialogDescription>{translate("host:m_40c288410b32")}</DialogDescription>
        </DialogHeader>
        {keys.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 2 }).map((_, i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </div>
        ) : keys.isError ? (
          <p className="text-destructive text-sm">{messageOf(keys.error)}</p>
        ) : list.length === 0 ? (
          <FieldDescription>{translate("host:m_942095e09ad8")}</FieldDescription>
        ) : (
          <div className="space-y-2">
            {user
              ? list.map((item) => (
                  <KeyRow
                    key={item.key_id}
                    userId={user.id}
                    item={item}
                    sourceLabel={sourceLabel}
                  />
                ))
              : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function KeyRow({
  userId,
  item,
  sourceLabel,
}: {
  userId: string;
  item: UserKeyOut;
  sourceLabel: (source: string) => string;
}) {
  const set = useSetUserKey(userId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const manual = item.sources.find((source) => source.source === MANUAL);
  const reason = reasonOf(item.state);

  const submit = (value: string | null) =>
    set.mutate(
      { keyId: item.key_id, body: { value } },
      {
        onSuccess: () => {
          setEditing(false);
          toast.success(
            value === null ? translate("host:m_453d8bdd058e") : translate("host:m_bc7d919a83c4"),
          );
        },
        onError: (error) =>
          toast.error(translate("host:m_0c3b4cf7aa25"), { description: messageOf(error) }),
      },
    );

  return (
    <div className="space-y-2 rounded-lg border px-3 py-2.5" data-key={item.key_id}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{item.name}</p>
          <p className="figure text-muted-foreground text-xs">{item.key_id}</p>
        </div>
        <StateBadge state={item.state} />
      </div>

      <div className="text-sm">
        <span className="text-muted-foreground text-xs">{translate("host:m_cda1d55c5231")} </span>
        {item.value ? <span className="figure">{item.value}</span> : <span>—</span>}
      </div>

      {item.sources.length > 0 ? (
        <ul className="text-muted-foreground space-y-0.5 text-xs">
          {item.sources.map((source) => (
            <li key={`${source.source}:${source.value}`} className="flex flex-wrap gap-1.5">
              <span>{sourceLabel(source.source)}</span>
              <span className="figure text-foreground">{source.value}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {reason ? (
        <p
          className={
            item.state === "none"
              ? "text-muted-foreground text-xs"
              : "text-warning-foreground text-xs"
          }
        >
          {reason}
        </p>
      ) : null}

      {editing ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim()) submit(draft.trim());
          }}
        >
          <Input
            autoFocus
            className="figure h-8"
            maxLength={255}
            aria-label={translate("host:m_71502dafe14e")}
            placeholder={translate("host:m_d7c429f5a07e")}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={set.isPending || !draft.trim()}>
            {set.isPending ? <Spinner /> : null} {translate("host:m_a3030bf8f16d")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
        </form>
      ) : (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setDraft(manual?.value ?? "");
              setEditing(true);
            }}
          >
            {manual ? translate("host:m_e306a67b753e") : translate("host:m_6afb2d0894b6")}
          </Button>
          {manual ? (
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              disabled={set.isPending}
              onClick={() => submit(null)}
            >
              {translate("host:m_fa09a486adbb")}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
