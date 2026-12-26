"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { codeApi } from "@/lib/code-repo";
import type { CodeRemote, CodeRemoteSave } from "@/lib/contracts.gen";
import { useCredentials } from "@/lib/hooks";
import { useFeature } from "@/lib/license";

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.remote.${key}`, params);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const when = (value: string) => new Date(value).toLocaleString();


const editable = (remote: CodeRemote): CodeRemoteSave => ({
  mode: remote.mode,
  url: remote.url,
  username: remote.username,
  credential: remote.credential,
  enabled: remote.enabled,
  provider: remote.provider,
  api_url: remote.api_url,
});






export function RemoteSettings({ spaceId, repoId }: { spaceId: string; repoId: string }) {
  const client = useQueryClient();
  const key = ["code-remote", spaceId];
  const remote = useQuery({
    queryKey: key,
    queryFn: () => api.get<CodeRemote | null>(codeApi(spaceId, "/remote")),

    refetchInterval: 10_000,
  });
  const credentials = useCredentials();
  const [draft, setDraft] = useState<CodeRemoteSave | null>(null);
  const [busy, setBusy] = useState(false);


  const feature = useFeature("external_git");
  if (remote.isLoading || remote.isError) return null;
  const current = remote.data ?? null;
  if (!current && !feature) return null;
  const form: CodeRemoteSave =
    draft ??
    (current
      ? editable(current)
      : { mode: "mirror", url: "", username: "oauth2", credential: "", enabled: true });
  const upstream = form.mode === "upstream";

  const act = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await run();
      toast.success(t(done));
      setDraft(null);
      await client.invalidateQueries({ queryKey: key });
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 border-t pt-4 text-sm">
      <div>
        <div className="font-medium">{t("title")}</div>
        <p className="text-muted-foreground text-xs">{t(upstream ? "upstreamHint" : "hint")}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="code-remote-mode">{t("mode")}</Label>
        <Select
          value={form.mode ?? "mirror"}
          onValueChange={(value) => setDraft({ ...form, mode: value as CodeRemoteSave["mode"] })}
        >
          <SelectTrigger id="code-remote-mode" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="mirror">{t("modeMirror")}</SelectItem>
            <SelectItem value="upstream">{t("modeUpstream")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="code-remote-url">{t("url")}</Label>
        <Input
          id="code-remote-url"
          placeholder="https://gitlab.example.com/group/repo.git"
          value={form.url}
          onChange={(event) => setDraft({ ...form, url: event.target.value })}
        />
      </div>
      {upstream && (
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="code-remote-provider">{t("provider")}</Label>
            <Select
              value={form.provider ?? "gitlab"}
              onValueChange={(value) =>
                setDraft({ ...form, provider: value as CodeRemoteSave["provider"] })
              }
            >
              <SelectTrigger id="code-remote-provider" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="gitlab">GitLab</SelectItem>
                <SelectItem value="github">GitHub</SelectItem>
                <SelectItem value="gitee">Gitee</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="code-remote-api">{t("apiUrl")}</Label>
            <Input
              id="code-remote-api"
              placeholder={t("apiUrlPlaceholder")}
              value={form.api_url ?? ""}
              onChange={(event) => setDraft({ ...form, api_url: event.target.value })}
            />
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="code-remote-user">{t("username")}</Label>
          <Input
            id="code-remote-user"
            value={form.username ?? ""}
            onChange={(event) => setDraft({ ...form, username: event.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="code-remote-credential">{t("credential")}</Label>
          <Select
            value={form.credential || undefined}
            onValueChange={(value) => setDraft({ ...form, credential: value })}
          >
            <SelectTrigger id="code-remote-credential" className="w-full">
              <SelectValue placeholder={t("credentialPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {(credentials.data ?? []).map((item) => (
                <SelectItem key={item.id} value={item.code}>
                  {item.name}
                  <span className="figure text-muted-foreground ml-1.5 text-xs">{item.code}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="code-remote-enabled">{t("enabled")}</Label>
        <Switch
          id="code-remote-enabled"
          checked={form.enabled ?? true}
          onCheckedChange={(value) => setDraft({ ...form, enabled: value })}
        />
      </div>
      {current?.mode === "upstream" && current.hook_token && (
        <div className="bg-muted/50 space-y-1 rounded-md p-2 text-xs">
          <div>{t(`hookHint.${current.provider ?? "gitlab"}`)}</div>
          <div className="figure break-all">
            {`${window.location.origin}/api/v1/code/hooks/${repoId}`}
          </div>
          <div className="figure break-all">{current.hook_token}</div>
        </div>
      )}
      {current?.broken_sha && (
        <div className="text-destructive space-y-1 text-xs" role="alert">
          <div>{t("broken", { sha: current.broken_sha.slice(0, 8) })}</div>
          <ul className="list-disc pl-4">
            {(current.broken_issues ?? []).slice(0, 10).map((issue, index) => (
              <li key={index}>
                {issue.path ? `${issue.path}：` : ""}
                {issue.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {current && (
        <p
          className={current.error ? "text-destructive text-xs" : "text-muted-foreground text-xs"}
          role="status"
        >
          {current.error
            ? t("failed", { error: current.error })
            : current.pending
              ? t("pending")
              : current.synced_at
                ? t("synced", { time: when(current.synced_at) })
                : t("never")}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {current && (
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void act(() => api.delete(codeApi(spaceId, "/remote")), "removed")}
            >
              {t("remove")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(() => api.post(codeApi(spaceId, "/remote/sync"), {}), "syncRequested")
              }
            >
              {t("syncNow")}
            </Button>
          </>
        )}
        <Button
          size="sm"
          disabled={busy || !draft || !form.url.trim() || !form.credential}
          onClick={() => void act(() => api.put(codeApi(spaceId, "/remote"), form), "saved")}
        >
          {t("save")}
        </Button>
      </div>
    </div>
  );
}
