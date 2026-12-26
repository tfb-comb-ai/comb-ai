"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { api, ApiError } from "@/lib/api";
import {
  canDeleteTeamSpace,
  canSubmitSpaceDeletion,
  isSpaceDeletionPreview,
} from "@/lib/space-deletion";
import { spaceListKey, useSpaceIdentity } from "@/lib/space-hooks";
import { spaceQueryKey } from "@/lib/space-selection";
import { usePageTabs } from "@/components/page-tabs-provider";
import { useSpace } from "@/components/space-provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { GovernanceError } from "./governance-shared";

const blockerKinds = new Set([
  "table",
  "collection",
  "model",
  "workflow",
  "connection",
  "credential",
  "variable_group",
  "folder",
  "report",
  "domain",
  "row_policy",
  "upload",
  "recycle",
  "references",
  "jobs",
]);
const accessDenied = (error: Error | null) =>
  error instanceof ApiError && [401, 403, 404].includes(error.status);

type Props = {
  space: SpaceSummary;
  onClose: () => void;
  trigger?: RefObject<HTMLButtonElement | null>;
};


export function SpaceDeleteDialog(props: Props) {
  const { tenant, actor, me } = useSpaceIdentity();
  if (!canDeleteTeamSpace(props.space, me.data?.actor_id)) return null;
  return <SpaceDeleteDialogContent key={`${tenant}:${actor}:${props.space.id}`} {...props} />;
}

function SpaceDeleteDialogContent({ space, onClose, trigger }: Props) {
  const { locale } = useLocale();
  const { tenant, actor, me } = useSpaceIdentity();
  const actorId = me.data?.actor_id;
  const identity = `${tenant}:${actor}`;
  const client = useQueryClient();
  const { current } = useSpace();
  const { deleteSpace } = usePageTabs();
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const submitting = useRef(false);
  const refreshing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const preview = useQuery({
    queryKey: spaceQueryKey(tenant, actor, space.id, "deletion-preview"),
    queryFn: async ({ signal }) => {
      const result = await api.request<unknown>(
        `/spaces/${encodeURIComponent(space.id)}/deletion-preview`,
        {
          signal,
        },
      );
      if (!isSpaceDeletionPreview(result))
        throw new Error(t("common:settings.deleteSpaceUnavailable"));
      return result;
    },
    enabled: !!actor && canDeleteTeamSpace(space, actorId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const data =
    preview.isSuccess && !revoked && !accessDenied(preview.error) ? preview.data : undefined;
  const snapshotChanged =
    !!data &&
    (data.space_id !== space.id ||
      data.name !== space.name ||
      data.revision !== space.revision ||
      !data.archived);
  const canRequest =
    !blocked &&
    !reloading &&
    !preview.isFetching &&
    !error &&
    canSubmitSpaceDeletion(space, actorId, data, confirmation);
  const canSubmit = !pending && canRequest;
  const live = useRef({ identity, space, actorId, data, confirmation, canRequest });
  live.current = { identity, space, actorId, data, confirmation, canRequest };
  const reload = async () => {
    if (submitting.current || refreshing.current) return;
    refreshing.current = true;
    setReloading(true);
    setBlocked(true);
    try {
      const refreshed = await client.fetchQuery({
        queryKey: spaceListKey(tenant, actor, true),
        queryFn: ({ signal }) => api.request<SpaceSummary[]>("/spaces?counts=true", { signal }),
        staleTime: 0,
      });
      const currentSpace = refreshed.find((item) => item.id === space.id);
      if (!currentSpace || !canDeleteTeamSpace(currentSpace, actorId))
        throw new Error(t("common:settings.deleteSpaceUnavailable"));
      const result = await preview.refetch();
      if (result.error) throw result.error;
      if (!mounted.current || live.current.identity !== identity) return;
      setError(null);
      setRevoked(false);
      setBlocked(false);
    } catch (cause) {
      if (!mounted.current) return;
      const failure = cause instanceof Error ? cause : new Error(String(cause));
      setError(failure);
      if (accessDenied(failure)) setRevoked(true);
    } finally {
      refreshing.current = false;
      if (mounted.current) setReloading(false);
    }
  };

  const submit = async () => {
    if (!canSubmit || !data || submitting.current) return;
    const checked = data;
    submitting.current = true;
    setPending(true);
    try {
      const deleted = await deleteSpace(space.id, async () => {

        const now = live.current;
        if (
          !mounted.current ||
          now.identity !== identity ||
          !now.canRequest ||
          now.data !== checked ||
          !canSubmitSpaceDeletion(now.space, now.actorId, checked, now.confirmation)
        )
          throw new Error(t("common:settings.deleteSpaceChanged"));
        await api.request<void>(`/spaces/${encodeURIComponent(space.id)}`, {
          method: "DELETE",
          body: { expected_revision: checked.revision, confirmation_name: checked.name },
        });
      });
      if (deleted) {
        toast.success(t("common:settings.deleteSpaceSuccess"));
        onClose();
      }
    } catch (cause) {
      if (!mounted.current) return;
      const failure = cause instanceof Error ? cause : new Error(String(cause));
      setError(failure);
      setBlocked(true);
      if (accessDenied(failure)) setRevoked(true);
    } finally {
      submitting.current = false;
      if (mounted.current) setPending(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        data-testid="space-delete-dialog"
        className="flex max-h-[min(90dvh,800px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
        showCloseButton={!pending}
        onCloseAutoFocus={(event) => {
          if (!trigger?.current?.isConnected) return;
          event.preventDefault();
          trigger.current.focus();
        }}
      >
        <DialogHeader className="shrink-0 border-b p-5 pr-12">
          <DialogTitle>{t("common:settings.deleteSpace")}</DialogTitle>
          <DialogDescription>{t("common:settings.deleteSpaceHelp")}</DialogDescription>
        </DialogHeader>
        <div data-space-delete-body className="min-h-0 flex-1 overflow-y-auto p-5">
          <form
            id="delete-space-form"
            className="flex flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertDescription>{t("common:settings.deleteSpaceWarning")}</AlertDescription>
            </Alert>
            {current?.id === space.id && (
              <p className="text-muted-foreground text-sm">
                {t("common:settings.deleteSpaceCurrentHelp")}
              </p>
            )}
            {(preview.isFetching || reloading) && (
              <p className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
                <Spinner aria-label={t("common:loading")} />
                {t("common:settings.deleteSpaceChecking")}
              </p>
            )}
            <GovernanceError error={error ?? preview.error} />
            {(snapshotChanged || (error instanceof ApiError && error.status === 409)) &&
              !revoked && (
                <Alert>
                  <AlertDescription>{t("common:settings.deleteSpaceChanged")}</AlertDescription>
                </Alert>
              )}
            {(preview.error ||
              error ||
              blocked ||
              snapshotChanged ||
              (data && (!data.can_delete || data.blockers.length > 0))) && (
              <Button
                data-space-delete-reload
                type="button"
                variant="outline"
                disabled={pending || reloading || preview.isFetching}
                onClick={() => void reload()}
              >
                {t("common:settings.deleteSpaceReload")}
              </Button>
            )}
            {data && (
              <>
                {(!data.can_delete || data.blockers.length > 0) && (
                  <Alert>
                    <AlertDescription>{t("common:settings.deleteSpaceBlocked")}</AlertDescription>
                  </Alert>
                )}
                {data.blockers.length > 0 && (
                  <ul className="flex flex-col gap-3">
                    {data.blockers.map((blocker) => (
                      <li
                        key={blocker.kind}
                        data-space-delete-blocker={blocker.kind}
                        className="flex items-center justify-between gap-3 text-sm"
                      >
                        <span className="min-w-0 break-words">
                          {t(
                            `common:settings.deleteSpaceBlocker.${blockerKinds.has(blocker.kind) ? blocker.kind : "other"}`,
                          )}
                        </span>
                        <Badge variant="secondary">
                          {new Intl.NumberFormat(locale).format(blocker.count)}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
                {data.can_delete && data.blockers.length === 0 && (
                  <FieldGroup>
                    <Field data-disabled={pending || blocked || snapshotChanged}>
                      <FieldLabel htmlFor="delete-space-name">
                        {t("common:settings.deleteSpaceConfirmName", { name: data.name })}
                      </FieldLabel>
                      <Input
                        id="delete-space-name"
                        autoComplete="off"
                        value={confirmation}
                        disabled={pending || blocked || snapshotChanged}
                        onChange={(event) => setConfirmation(event.target.value)}
                      />
                      <FieldDescription className="break-words">{data.name}</FieldDescription>
                    </Field>
                  </FieldGroup>
                )}
              </>
            )}
          </form>
        </div>
        <DialogFooter className="m-0 shrink-0 rounded-none px-5">
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            {t("common:cancel")}
          </Button>
          <Button
            data-space-delete-submit
            variant="destructive"
            type="submit"
            form="delete-space-form"
            disabled={!canSubmit}
          >
            {pending && <Spinner data-icon="inline-start" aria-label={t("common:loading")} />}
            {t("common:settings.deleteSpace")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
