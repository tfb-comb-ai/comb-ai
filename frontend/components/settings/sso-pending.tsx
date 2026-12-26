"use client";








import { translate } from "@/i18n/runtime";

import { Fragment, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox, Link2, UserPlus } from "lucide-react";
import { toast } from "sonner";

import { UserPicker, type PickerPerson } from "@/components/user-picker";
import { UserRef } from "@/components/user-ref";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, ApiError } from "@/lib/api";
import type { SsoBatchResult, SsoBatchRow, SsoPendingOut, UserSummary } from "@/lib/contracts.gen";

const KEY = ["sso-pending"];


function reasonText(reason: string): string {
  switch (reason) {
    case "match_admin":
      return translate("host:m_2f907aa2dd64");
    case "match_ambiguous":
      return translate("host:m_2d637e6384af");
    case "match_same_provider":
      return translate("host:m_f4660c610547");
    case "match_needs_link":
      return translate("host:m_4a13768de4f8");
    case "match_disabled":
      return translate("host:m_69d7be45d53e");
    case "match_key_unresolved":
      return translate("host:m_db5a70ae8047");
    case "email_taken":
      return translate("host:m_2eae94edcadf");
    default:
      return translate("host:m_71a37cf60ab5");
  }
}

const searchUsers = async (q: string, signal?: AbortSignal): Promise<PickerPerson[]> =>
  (await api.get<UserSummary[]>(`/users?q=${encodeURIComponent(q)}`, signal)).map((u) => ({
    user_id: u.id,
    display_name: u.display_name || u.code,
    code: u.code,
    email: u.email,
    enabled: u.enabled,
  }));

const failed = (error: unknown) =>
  toast.error(translate("host:m_0c3b4cf7aa25"), {
    description: error instanceof ApiError ? error.message : String(error),
  });

export function SsoPending() {
  const client = useQueryClient();
  const list = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<SsoPendingOut[]>("/admin/sso-pending"),
  });
  const [binding, setBinding] = useState<SsoPendingOut | null>(null);
  const [pick, setPick] = useState("");
  const [batchOpen, setBatchOpen] = useState(false);
  const refresh = () => void client.invalidateQueries({ queryKey: KEY });

  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: string; body?: unknown }) =>
      api.post<void>(`/admin/sso-pending/${encodeURIComponent(id)}/${action}`, body),
    onSuccess: () => {
      toast.success(translate("host:m_59f6c8369293"));
      setBinding(null);
      refresh();
    },
    onError: failed,
  });

  const rows = list.data ?? [];
  return (
    <section className="space-y-3" data-testid="sso-pending">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{translate("host:m_2cd97fa5be01")}</h2>
          <p className="text-muted-foreground text-sm">{translate("host:m_762c8f294631")}</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => setBatchOpen(true)}>
          <Link2 /> {translate("host:m_3efd4d521187")}
        </Button>
      </div>
      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {list.isLoading ? (
            <div className="p-4">
              <Spinner />
            </div>
          ) : rows.length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Inbox />
                </EmptyMedia>
                <EmptyTitle>{translate("host:m_d7a7ed494315")}</EmptyTitle>
                <EmptyDescription>{translate("host:m_4a1ec9d96bf2")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ScrollArea className="w-full">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{translate("host:m_056b9c626275")}</TableHead>
                    <TableHead>{translate("host:m_45ce72ebe1f8")}</TableHead>
                    <TableHead>{translate("host:m_f029d9cb4a76")}</TableHead>
                    <TableHead>{translate("host:m_8a7aa67ac63a")}</TableHead>
                    <TableHead className="text-right">{translate("host:m_e99a6717b691")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>
                        <p className="font-medium">{row.display_name || row.subject}</p>
                        <p className="text-muted-foreground figure text-[11px]">
                          {row.provider_name} · {row.subject}
                        </p>
                      </TableCell>
                      <TableCell className="figure text-xs">{row.match_value || "—"}</TableCell>
                      <TableCell className="text-xs">
                        {reasonText(row.reason)}
                        {(row.attempts ?? 1) > 1 ? (
                          <Badge variant="outline" className="ml-1.5 rounded-sm font-normal">
                            ×{row.attempts}
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs">
                        {row.candidates?.length
                          ? row.candidates.map((c, index) => (
                              <Fragment key={c.id}>
                                {index > 0 && "、"}
                                <UserRef id={c.id} name={c.display_name || c.code} />
                              </Fragment>
                            ))
                          : "—"}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setPick(row.candidates?.length === 1 ? row.candidates[0].id : "");
                            setBinding(row);
                          }}
                        >
                          {translate("host:m_017ccbb255f4")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={act.isPending}
                          onClick={() => act.mutate({ id: row.id, action: "create" })}
                        >
                          <UserPlus /> {translate("host:m_3afa11aa3252")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-muted-foreground"
                          disabled={act.isPending}
                          onClick={() => act.mutate({ id: row.id, action: "ignore" })}
                        >
                          {translate("host:m_6e90ac940752")}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      <Dialog open={binding !== null} onOpenChange={(v) => !v && setBinding(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{translate("host:m_017ccbb255f4")}</DialogTitle>
            <DialogDescription>
              {translate("host:m_720ef1e0458e", {
                v0: binding?.display_name || binding?.match_value || binding?.subject || "",
              })}
            </DialogDescription>
          </DialogHeader>
          <UserPicker
            value={pick}
            search={searchUsers}
            searchKey={["sso-pending-people"]}
            known={(binding?.candidates ?? []).map((c) => ({
              user_id: c.id,
              display_name: c.display_name || c.code,
              code: c.code,
              email: c.email,
            }))}
            placeholder={translate("host:m_d0e6a1a28308")}
            onChange={(id) => setPick(id)}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setBinding(null)}>
              {translate("host:m_2cd0f3be8738")}
            </Button>
            <Button
              disabled={!pick || act.isPending}
              onClick={() =>
                binding && act.mutate({ id: binding.id, action: "bind", body: { user_id: pick } })
              }
            >
              {act.isPending ? <Spinner /> : null} {translate("host:m_3dd97f4d2766")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {batchOpen ? <BatchDialog onClose={() => setBatchOpen(false)} onDone={refresh} /> : null}
    </section>
  );
}

function BatchDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const preview = useQuery({
    queryKey: [...KEY, "batch"],
    queryFn: () => api.get<SsoBatchRow[]>("/admin/sso-pending/batch"),
  });
  const [admins, setAdmins] = useState<string[]>([]);
  const rows = preview.data ?? [];
  const confirm = useMutation({
    mutationFn: () =>
      api.post<SsoBatchResult>("/admin/sso-pending/batch", {
        pending_ids: rows.map((r) => r.pending_id),
        include_admins: admins,
      }),
    onSuccess: (result) => {
      toast.success(translate("host:m_8c10886dfdfd", { v0: result.bound, v1: result.skipped }));
      onDone();
      onClose();
    },
    onError: failed,
  });
  const count = rows.filter((r) => !r.admin || admins.includes(r.pending_id)).length;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{translate("host:m_3efd4d521187")}</DialogTitle>
          <DialogDescription>{translate("host:m_92acf5f29363")}</DialogDescription>
        </DialogHeader>
        {preview.isLoading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">{translate("host:m_d467ceac8f29")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{translate("host:m_a0def608764f")}</TableHead>
                <TableHead>{translate("host:m_be9ce3527c47")}</TableHead>
                <TableHead className="w-28">{translate("host:m_e19796712f1c")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.pending_id}>
                  <TableCell>
                    <p>{row.display_name || "—"}</p>
                    <p className="figure text-muted-foreground text-[11px]">{row.match_value}</p>
                  </TableCell>
                  <TableCell>
                    <p>
                      <UserRef
                        id={row.account.id}
                        name={row.account.display_name || row.account.code}
                      />
                    </p>
                    <p className="figure text-muted-foreground text-[11px]">{row.account.email}</p>
                  </TableCell>
                  <TableCell>
                    {row.admin ? (
                      <label className="flex items-center gap-1.5 text-xs">
                        <Checkbox
                          checked={admins.includes(row.pending_id)}
                          onCheckedChange={(v) =>
                            setAdmins((list) =>
                              v
                                ? [...list, row.pending_id]
                                : list.filter((id) => id !== row.pending_id),
                            )
                          }
                        />
                        {translate("host:m_9dd991f863d4")}
                      </label>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button disabled={count === 0 || confirm.isPending} onClick={() => confirm.mutate()}>
            {confirm.isPending ? <Spinner /> : null}{" "}
            {translate("host:m_df880239e9c8", { v0: count })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
