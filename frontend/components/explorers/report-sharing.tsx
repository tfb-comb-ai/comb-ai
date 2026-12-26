"use client";
import { UserRef } from "@/components/user-ref";
import { ReportKindIcon, reportTypeText } from "@/components/explorers/report-kind";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, request } from "@/lib/api";
import { isCodeReport, isExploreKind } from "@/lib/report-code";
import { useSpaceIdentity } from "@/lib/space-hooks";
import { spaceDisplayLabel } from "@/lib/space-label";
import type {
  LibraryItem,
  ReportFile,
  ReportGrant,
  PersonHit,
  SharedReport,
} from "@/lib/contracts.gen";
import { useSpace } from "@/components/space-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { UserPicker } from "@/components/user-picker";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from "@/components/ui/select";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";

export function SharedReports({
  base,
  search,
  kind,
  canEdit,
  onOpen,
  onDerive,
}: {
  base: string;
  search: string;
  kind: string;
  canEdit: boolean;
  onOpen: (item: LibraryItem) => void;
  onDerive: (item: LibraryItem, mode: "copy" | "reference") => void;
}) {
  const { locale: uiLocale } = useLocale();

  const query = useQuery({
    queryKey: ["shared-reports", base],
    queryFn: () => api.request<SharedReport[]>(base + "/shared"),
    refetchOnWindowFocus: true,
  });
  if (query.isPending)
    return (
      <p role="status" className="p-4">
        {" "}
        {translate("host:m_fa6c810adc63")}{" "}
      </p>
    );
  if (query.error)
    return (
      <Alert variant="destructive">
        <AlertDescription>{query.error.message}</AlertDescription>
      </Alert>
    );
  const rows = query.data.filter(
    (r) =>
      (kind === "all" || r.file.kind === kind) &&
      r.file.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  if (!rows.length)
    return <p className="text-muted-foreground p-6"> {translate("host:m_906692f460b1")} </p>;
  return (
    <div className="p-4">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
            <TableHead>{translate("host:m_ba40014ff496")}</TableHead>
            <TableHead>{translate("host:m_41696cac72b4")}</TableHead>
            <TableHead>{translate("host:m_ed31fbb483ee")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ file, source_space_name, source_owner_id, allow_copy }) => {

            const managed = isCodeReport(file.kind) && !isExploreKind(file.kind);
            return (
              <TableRow key={file.id}>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <ReportKindIcon item={file} />
                    <Button variant="link" className="h-auto p-0" onClick={() => onOpen(file)}>
                      {localizedRecordField(file, "name", uiLocale)}
                    </Button>
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap">{reportTypeText(file)}</TableCell>
                <TableCell>
                  {source_space_name}
                  <span className="text-muted-foreground ml-2">{source_owner_id}</span>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canEdit || managed}
                      title={managed ? translate("common:codeRepo.reports.deriveNote") : undefined}
                      onClick={() => onDerive(file, "reference")}
                    >
                      {" "}
                      {translate("host:m_ee95a3884bf0")}{" "}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!canEdit || !allow_copy || managed}
                      title={
                        managed
                          ? translate("common:codeRepo.reports.deriveNote")
                          : allow_copy
                            ? undefined
                            : translate("host:m_c24d28849d0d")
                      }
                      onClick={() => onDerive(file, "copy")}
                    >
                      {" "}
                      {translate("host:m_2e99f8f4d854")}{" "}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

export function ReportSharingDialog({
  base,
  item,
  onClose,
  onChanged,
}: {
  base: string;
  item: LibraryItem;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const { locale: uiLocale } = useLocale();

  const { spaces, current } = useSpace();
  const { me } = useSpaceIdentity();
  const [target, setTarget] = useState("user");
  const [user, setUser] = useState("");
  const [allowCopy, setAllowCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const file = useQuery({
    queryKey: ["share-file", base, item.id],
    queryFn: () => api.request<ReportFile>(base + "/" + item.id),
  });
  const peopleBase = base.replace(/\/files$/, "/people");

  const people = useQuery({
    queryKey: ["share-people", base],
    queryFn: () => api.request<PersonHit[]>(peopleBase + "?limit=1"),
    retry: false,
  });
  const grants = useQuery({
    queryKey: ["report-grants", base, item.id],
    queryFn: () => api.request<ReportGrant[]>(base + "/" + item.id + "/shares"),
  });
  async function change(targetId?: string) {
    if (!file.data) return;
    setBusy(true);
    setError("");
    try {
      await request(base + "/" + item.id + "/shares" + (targetId ? "/" + targetId : ""), {
        method: targetId ? "DELETE" : "POST",
        body: {
          expected_revision: file.data.revision,
          ...(!targetId
            ? {
                ...(target === "user"
                  ? { recipient_user_id: user.trim() }
                  : { target_space_id: target }),
                allow_copy: allowCopy,
              }
            : {}),
        },
      });
      await Promise.all([file.refetch(), grants.refetch(), onChanged()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : translate("host:m_362f175be96a"));
      await file.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {translate("host:m_ca5b78921431")}
            {localizedRecordField(item, "name", uiLocale)}”
          </DialogTitle>
          <DialogDescription> {translate("host:m_56394c6dcf58")} </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Label htmlFor="share-target">{translate("host:m_119220cd31cd")}</Label>
          <Select value={target} onValueChange={setTarget}>
            <SelectTrigger id="share-target">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="user">{translate("host:m_ddeb42c633ef")}</SelectItem>
                {spaces
                  .filter((s) => s.id !== current?.id && !s.archived)
                  .map((s) => {
                    const display = spaceDisplayLabel(
                      { ...s, name: localizedRecordField(s, "name", uiLocale) },
                      me.data?.actor_id,
                    );
                    return (
                      <SelectItem key={s.id} value={s.id}>
                        {display.owner
                          ? translate("common:settings.spaceWithOwner", display)
                          : display.name}
                      </SelectItem>
                    );
                  })}
              </SelectGroup>
            </SelectContent>
          </Select>
          <p className="text-muted-foreground text-xs">
            {translate("common:sharing.audienceHelp")}
          </p>
          {target === "user" && (
            <>
              <Label htmlFor="share-user">{translate("host:m_b6e0f6bdfc55")}</Label>
              {people.isError ? (
                <Input
                  id="share-user"
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                  placeholder={translate("host:m_1165af18f258")}
                />
              ) : (
                <UserPicker
                  id="share-user"
                  value={user}
                  onChange={setUser}
                  searchKey={["share-people", base]}
                  search={(q, signal) =>
                    api.get<PersonHit[]>(`${peopleBase}?q=${encodeURIComponent(q)}`, signal)
                  }
                  placeholder={translate("host:m_1165af18f258")}
                />
              )}
            </>
          )}
          <Label>
            <Checkbox checked={allowCopy} onCheckedChange={(v) => setAllowCopy(v === true)} />{" "}
            {translate("host:m_f36c446fdd29")}{" "}
          </Label>
          <Button
            disabled={busy || !file.data || (target === "user" && !user.trim())}
            onClick={() => void change()}
          >
            {" "}
            {translate("host:m_d3c6d3598aa9")}{" "}
          </Button>
          <p className="text-sm font-medium">{translate("host:m_f021980f8410")}</p>
          {grants.data?.length === 0 && (
            <p className="text-muted-foreground text-sm">{translate("host:m_0c75f86b0572")}</p>
          )}
          {grants.data?.map((g) => (
            <div
              key={g.target_space_id}
              className="flex items-center justify-between gap-2 text-sm"
            >
              <div className="min-w-0">
                <p className="break-words">
                  {g.target_space_name} · <UserRef id={g.recipient_user_id || g.target_owner_id} />
                </p>
                <p className="text-muted-foreground text-xs">
                  {translate(
                    g.recipient_user_id
                      ? "common:sharing.recipientOnly"
                      : "common:sharing.spaceMembers",
                  )}
                  {g.allow_copy
                    ? translate("host:m_1eba263cb3ea")
                    : translate("host:m_5b2d7a0e1944")}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void change(g.target_space_id)}
              >
                {" "}
                {translate("host:m_767b9fb8b1f6")}{" "}
              </Button>
            </div>
          ))}
          {(error || file.error || grants.error) && (
            <Alert variant="destructive">
              <AlertDescription>
                {error || file.error?.message || grants.error?.message}
              </AlertDescription>
            </Alert>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
