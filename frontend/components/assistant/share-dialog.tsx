"use client";

import { Link2, TriangleAlert } from "lucide-react";
import { Copy } from "@/components/icons/animated";
import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useLocale } from "@/i18n/provider";
import { quotesAttachments } from "@/lib/assistant/attachments/input";
import { useAttachments, useCreateShare, useRevokeShare, useShares } from "@/lib/assistant/hooks";
import { secretWhere, shareLink } from "@/lib/assistant/share";
import { t } from "@/lib/assistant/text";
import { confirmDialog } from "@/lib/confirm";








export function ShareDialog({
  sessionId,
  artifact,
  secretWarning,
  onClose,
}: {
  sessionId: string;

  artifact?: { id: string; title: string; version: number };

  secretWarning?: string | null;
  onClose: () => void;
}) {
  const { locale: uiLocale } = useLocale();
  const shares = useShares(sessionId);
  const create = useCreateShare(sessionId);
  const revoke = useRevokeShare(sessionId);
  const attachments = useAttachments(sessionId);
  const [link, setLink] = useState<string | null>(null);
  const [hideAuthor, setHideAuthor] = useState(false);
  const when = (iso: string) => new Date(iso).toLocaleString(uiLocale);

  const make = () =>
    create.mutate(
      artifact
        ? {
            kind: "artifact",
            artifact_id: artifact.id,
            artifact_version: artifact.version,
            hide_author: hideAuthor,
          }
        : { kind: "conversation", hide_author: hideAuthor },
      { onSuccess: (made) => setLink(shareLink(window.location.origin, made.token)) },
    );
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t.shareLinkCopied());
    } catch {

      document.querySelector<HTMLInputElement>('[data-slot="share-link"]')?.select();
    }
  };
  const askRevoke = async (id: string) => {
    const ok = await confirmDialog({
      title: t.shareRevokeTitle(),
      description: t.shareRevokeBody(),
      confirmLabel: t.shareRevoke(),
      destructive: true,
    });
    if (ok) revoke.mutate(id, { onError: (e) => toast.error(e.message) });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto" data-share-dialog="">
        <DialogHeader>
          <DialogTitle>{t.shareDialogTitle()}</DialogTitle>
          <DialogDescription>{t.shareHint()}</DialogDescription>
          {quotesAttachments(attachments.data) ? (
            <p className="text-muted-foreground text-sm" data-slot="share-attachments-note">
              {t.shareHasAttachments()}
            </p>
          ) : null}
        </DialogHeader>
        {secretWarning ? (
          <Alert
            className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
            data-slot="share-secret-warning"
          >
            <TriangleAlert />
            <AlertDescription className="text-current">
              <p className="font-medium">{t.secretWarning()}</p>
              <p className="text-xs">{t.secretWarningWhere(secretWhere(secretWarning))}</p>
            </AlertDescription>
          </Alert>
        ) : null}
        {create.error ? (
          <Alert variant="destructive" role="alert" data-slot="share-error">
            <AlertDescription>{create.error.message}</AlertDescription>
          </Alert>
        ) : null}
        {link ? (
          <div className="space-y-2" data-slot="share-created">
            <p className="text-sm">{t.shareCreatedOnce()}</p>
            <div className="flex gap-2">
              <Input
                readOnly
                value={link}
                data-slot="share-link"
                onFocus={(e) => e.target.select()}
              />
              <Button type="button" variant="outline" onClick={() => void copy()}>
                <Copy /> {t.shareCopyLink()}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-start gap-2">
              <Switch
                id="share-hide-author"
                checked={hideAuthor}
                onCheckedChange={setHideAuthor}
                disabled={create.isPending}
                className="mt-0.5"
                data-slot="share-hide-author"
              />
              <div className="space-y-0.5">
                <Label htmlFor="share-hide-author">{t.shareHideAuthor()}</Label>
                <p className="text-muted-foreground text-xs">{t.shareHideAuthorHint()}</p>
              </div>
            </div>
            <Button
              type="button"
              disabled={create.isPending}
              onClick={make}
              data-slot="share-create"
            >
              <Link2 />{" "}
              {artifact
                ? t.shareArtifactAction(artifact.title, artifact.version)
                : t.shareConversationAction()}
            </Button>
          </div>
        )}
        <div className="space-y-2">
          <h3 className="text-sm font-medium">{t.shareExisting()}</h3>
          {shares.isPending ? <Skeleton className="h-10 w-full" /> : null}
          {shares.data?.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t.shareNone()}</p>
          ) : null}
          <ul className="divide-y rounded-md border" data-slot="share-list">
            {shares.data?.map((share) => (
              <li
                key={share.id}
                className="flex items-center gap-2 px-3 py-2 text-sm"
                data-share={share.id}
                data-revoked={share.revoked_at ? "true" : "false"}
              >
                <Badge variant="secondary">
                  {share.kind === "artifact" ? t.shareKindArtifact() : t.shareKindConversation()}
                </Badge>
                {share.hide_author ? (
                  <Badge variant="outline" data-slot="share-author-hidden">
                    {t.shareAuthorHidden()}
                  </Badge>
                ) : null}
                <span className="min-w-0 flex-1">
                  <span className="block">{when(share.created_at)}</span>
                  <span className="text-muted-foreground block text-xs">
                    {share.last_opened_at
                      ? t.shareOpenedTimes(share.open_count, when(share.last_opened_at))
                      : t.shareNeverOpened()}
                  </span>
                </span>
                {share.revoked_at ? (
                  <Badge variant="outline">{t.shareRevoked()}</Badge>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={revoke.isPending}
                    onClick={() => void askRevoke(share.id)}
                  >
                    {t.shareRevoke()}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  );
}
