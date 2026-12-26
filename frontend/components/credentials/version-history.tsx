"use client";
import { UserRef } from "@/components/user-ref";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";









import { useState } from "react";
import { Copy, Eye, History } from "@/components/icons/animated";
import { toast } from "sonner";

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
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api";
import { formatInstant } from "@/lib/format";
import { useCredentialVersions, useRevealCredential } from "@/lib/hooks";

export function CredentialVersionHistory({
  credential,
  onClose,
}: {
  credential: { id: string; code: string } | null;
  onClose: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const versions = useCredentialVersions(credential?.id ?? null);
  const reveal = useRevealCredential();
  const [asking, setAsking] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [shown, setShown] = useState<{ version: number; secret: string } | null>(null);

  const close = () => {

    setShown(null);
    setAsking(null);
    setReason("");
    onClose();
  };

  const submit = () => {
    if (asking === null || !credential) return;
    reveal.mutate(
      { id: credential.id, version: asking, reason },
      {
        onSuccess: (data) => {
          setShown({ version: asking, secret: data.secret });
          setAsking(null);
          setReason("");
        },
        onError: (error) =>
          toast.error(translate("host:m_85d141426274"), {
            description:
              error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
          }),
      },
    );
  };

  const rows = versions.data ?? [];

  return (
    <>
      <Sheet open={credential !== null} onOpenChange={(v) => !v && close()}>
        <SheetContent className="sm:max-w-3xl">
          <SheetHeader>
            <SheetTitle>
              <span className="figure">{credential?.code}</span>{" "}
              {translate("host:m_a8d81c7e18f7")}{" "}
            </SheetTitle>
            <SheetDescription> {translate("host:m_1ebb9d75a3df")} </SheetDescription>
          </SheetHeader>

          <div className="overflow-x-auto px-4 pb-4">
            {versions.isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-9 w-full" />
                ))}
              </div>
            ) : rows.length === 0 ? (
              <Empty className="border-0">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <History />
                  </EmptyMedia>
                  <EmptyTitle>{translate("host:m_4cd11180cc40")}</EmptyTitle>
                  <EmptyDescription> {translate("host:m_19024915079b")} </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{translate("host:m_5f76b2bf82dd")}</TableHead>
                    <TableHead>{translate("host:m_0d6a14a9ab25")}</TableHead>
                    <TableHead>{translate("host:m_0a63bac98168")}</TableHead>
                    <TableHead>{translate("host:m_eb5c5c53f7fe")}</TableHead>
                    <TableHead className="text-right">{translate("host:m_201b2d10f9d5")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.version}>
                      <TableCell className="whitespace-nowrap">
                        <span className="figure text-xs">v{row.version}</span>
                        {row.superseded_at === null ? (
                          <Badge variant="secondary" className="ml-2 rounded-sm text-[10px]">
                            {" "}
                            {translate("host:m_cb62ebd689ee")}{" "}
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell className="figure text-muted-foreground text-xs">
                        {row.fingerprint}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                        {formatInstant(row.created_at)}
                        {row.actor_id ? (
                          <>
                            {" · "}
                            <UserRef id={row.actor_id} />
                          </>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-muted-foreground max-w-[12rem] truncate text-sm">
                        {row.reason || "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        {row.value_available ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setReason("");
                              setAsking(row.version);
                            }}
                          >
                            <Eye /> {translate("host:m_39d0e5d0db85")}{" "}
                          </Button>
                        ) : (
                          <span className="text-muted-foreground text-xs">
                            {translate("host:m_f459313e31bb")}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={asking !== null} onOpenChange={(v) => !v && setAsking(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {translate("host:m_e1d809768d90")}
              {asking} {translate("host:m_c1ecc3634a7f")}
            </DialogTitle>
            <DialogDescription> {translate("host:m_de7833bded6d")} </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="reveal-reason">{translate("host:m_eb5c5c53f7fe")}</FieldLabel>
            <Textarea
              id="reveal-reason"
              rows={3}
              placeholder={translate("host:m_af73b8e0226f")}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <FieldDescription>{translate("host:m_62cefe24dbc3")}</FieldDescription>
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(null)}>
              {" "}
              {translate("host:m_2cd0f3be8738")}{" "}
            </Button>
            <Button disabled={reveal.isPending || !reason.trim()} onClick={submit}>
              {" "}
              {translate("host:m_e1e41ba5ff21")}{" "}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={shown !== null} onOpenChange={(v) => !v && setShown(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              <span className="figure">{credential?.code}</span> v{shown?.version}
            </DialogTitle>
            <DialogDescription> {translate("host:m_7517031097de")} </DialogDescription>
          </DialogHeader>
          <div className="bg-muted figure rounded-md p-3 text-sm break-all">{shown?.secret}</div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(shown?.secret ?? "");
                toast.success(translate("host:m_8f6f8d979c98"));
              }}
            >
              <Copy /> {translate("host:m_63d90d977348")}{" "}
            </Button>
            <Button onClick={() => setShown(null)}>{translate("host:m_3fd47edce45b")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
