"use client";

import { UserRef } from "@/components/user-ref";
import { useState } from "react";
import { Copy, Plus, CheckDraw } from "@/components/icons/animated";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { translate } from "@/i18n/runtime";
import type { JoinTokenCreated } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import {
  useCreateJoinToken,
  useJoinTokens,
  useRevokeJoinToken,
  useSaveClusterSettings,
} from "@/lib/semantic-server-hooks";

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:semanticServer.cluster.${key}`, params);

type Role = "primary" | "extension";

function CopyBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="bg-muted/40 relative rounded-md border">
      <Button
        variant="ghost"
        size="sm"
        className="absolute top-1 right-1 h-7 px-2"
        onClick={() =>
          void navigator.clipboard.writeText(code).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? <CheckDraw /> : <Copy />}
        {copied ? t("tokens.copied") : t("tokens.copy")}
      </Button>
      <pre className="overflow-x-auto p-3 pr-20 font-mono text-xs leading-relaxed">
        <code data-testid="join-command">{code}</code>
      </pre>
    </div>
  );
}



function PlatformUrl({ saved }: { saved: string }) {
  const [value, setValue] = useState(
    () => saved || (typeof window === "undefined" ? "" : `${window.location.origin}/api/v1`),
  );
  const save = useSaveClusterSettings();
  return (
    <div className="flex flex-col gap-1">
      <label className="text-sm" htmlFor="cluster-platform-url">
        {t("tokens.platformUrl")}
      </label>
      <div className="flex gap-2">
        <Input
          id="cluster-platform-url"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="font-mono text-xs"
        />
        <Button
          variant="outline"
          disabled={save.isPending || value.trim() === saved}
          onClick={() =>
            save.mutate(value.trim(), {
              onSuccess: () => toast.success(t("tokens.urlSaved")),
              onError: (e) => toast.error(e.message),
            })
          }
        >
          {t("tokens.saveUrl")}
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">{t("tokens.platformUrlHint")}</p>
    </div>
  );
}

export function AddNodeDialog({ publicApiUrl }: { publicApiUrl: string }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Role>("extension");
  const [created, setCreated] = useState<JoinTokenCreated | null>(null);
  const tokens = useJoinTokens(open);
  const create = useCreateJoinToken();
  const revoke = useRevokeJoinToken();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);

        if (!next) setCreated(null);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> {t("addNode")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("tokens.title")}</DialogTitle>
          <DialogDescription>{t("tokens.description")}</DialogDescription>
        </DialogHeader>
        <PlatformUrl saved={publicApiUrl} />
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm">{t("tokens.role")}</span>
          <Select value={role} onValueChange={(value) => setRole(value as Role)}>
            <SelectTrigger className="w-40" aria-label={t("tokens.role")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="extension">{t("role.extension")}</SelectItem>
              <SelectItem value="primary">{t("role.primary")}</SelectItem>
            </SelectContent>
          </Select>
          <Button
            disabled={create.isPending}
            onClick={() =>
              create.mutate(role, {
                onSuccess: setCreated,
                onError: (e) => toast.error(e.message),
              })
            }
          >
            {t("tokens.create")}
          </Button>
        </div>
        {created && (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-amber-700 dark:text-amber-400" role="alert">
              {t("tokens.once")}
            </p>
            <CopyBlock code={created.command} />
          </div>
        )}
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">{t("tokens.list")}</h4>
          {tokens.data?.length ? (
            <ul className="divide-y rounded-md border text-sm">
              {tokens.data.map((token) => (
                <li key={token.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <code className="font-mono text-xs">{token.prefix}…</code>
                  <Badge variant="outline">{t(`role.${token.role}`)}</Badge>
                  <span className="text-muted-foreground text-xs">
                    {formatInstant(token.created_at)} · <UserRef id={token.created_by} />
                    {token.last_used_at &&
                      ` · ${t("tokens.lastUsed", { time: formatInstant(token.last_used_at) })}`}
                  </span>
                  <span className="ml-auto">
                    {token.revoked_at ? (
                      <Badge variant="secondary">{t("tokens.revoked")}</Badge>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={revoke.isPending}
                        onClick={() =>
                          revoke.mutate(token.id, { onError: (e) => toast.error(e.message) })
                        }
                      >
                        {t("tokens.revoke")}
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">{t("tokens.none")}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
