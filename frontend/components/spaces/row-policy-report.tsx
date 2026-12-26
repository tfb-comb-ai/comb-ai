"use client";

import { useDeferredValue, useState } from "react";
import { ChevronRight, Info, Search } from "lucide-react";
import { translate } from "@/i18n/runtime";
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
import { UserRef, UserRefCard } from "@/components/user-ref";
import type { MatchedPerson, SpaceSummary } from "@/lib/contracts.gen";
import { useRowPolicyReport } from "@/lib/row-policy-hooks";
import { reportTree } from "@/lib/row-policy-report";
import { cn } from "@/lib/utils";
import { QueryError } from "./space-settings";


const SHOWN = 300;





export function RowPolicyReportDialog({
  policyId,
  title,
  space,
  onClose,
}: {
  policyId: string | null;
  title: string;

  space?: SpaceSummary;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!policyId} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl" data-row-policy-report>
        <DialogHeader>
          <DialogTitle>
            {translate("host:m_eddef31c410a")} · {title}
          </DialogTitle>
          <DialogDescription className="sr-only">{title}</DialogDescription>
        </DialogHeader>
        {policyId && <ReportBody policyId={policyId} space={space} />}
      </DialogContent>
    </Dialog>
  );
}

function ReportBody({ policyId, space }: { policyId: string; space?: SpaceSummary }) {
  const report = useRowPolicyReport(policyId);
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const [open, setOpen] = useState<Set<string>>(() => new Set(["matched", "outside", "unmatched"]));
  const r = report.data;
  if (report.error) return <QueryError error={report.error} />;
  if (!r)
    return (
      <p role="status" className="text-sm">
        {translate("host:m_2638d435471f")}
      </p>
    );
  if (r.problem) return <p className="text-destructive text-sm">{r.problem}</p>;
  const reason: Record<string, string> = {
    no_account: translate("host:m_290df0a3e59a"),
    ambiguous_name: translate("host:m_4d9daa016120"),
    blank: translate("host:m_6e42298f3157"),
    conflict: translate("host:m_670e1e36f688"),
    duplicate: translate("host:m_dbf63fbc3f18"),
  };
  const matched = r.matched ?? [];
  const missed = r.unmatched_people ?? [];
  const tree = reportTree(matched, missed, deferred);
  const searching = !!deferred.trim();
  const isOpen = (key: string) => searching || open.has(key);
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const unmatchedCount = tree.unmatched.reduce((n, g) => n + g.people.length, 0);
  const missedTotal = r.unmatched_people_total ?? 0;
  const outsideTotal = r.not_members_total ?? r.not_members.length;
  const memberTotal = r.people - outsideTotal;
  const person = (p: MatchedPerson) => (
    <Branch
      key={p.id}
      depth={1}
      open={isOpen(`p:${p.id}`)}
      onToggle={() => toggle(`p:${p.id}`)}
      testId={`person:${p.id}`}

      aside={
        <UserRefCard
          id={p.id}
          name={p.name}
          space={space?.id}
          spacePerms={space?.permissions}
          triggerClassName="text-muted-foreground hover:text-foreground shrink-0 px-1.5"
        >
          <Info className="size-3.5" />
          <span className="sr-only">{translate("host:m_a748cc074f78")}</span>
        </UserRefCard>
      }
      label={
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <UserRef id={p.id} name={p.name} plain className="font-medium" />
          {p.email && <span className="text-muted-foreground text-xs">{p.email}</span>}
          <span className="text-muted-foreground text-xs">
            {translate("host:m_3b3fb32a6925", { v0: p.values.length })}
          </span>
          {p.client && <Badge variant="outline">{translate("host:m_e4162a87de2d")}</Badge>}
        </span>
      }
    >
      {p.values.map((v) => (
        <Leaf key={v} depth={2}>
          <Highlight text={v} query={deferred} />
        </Leaf>
      ))}
    </Branch>
  );
  return (
    <div className="flex min-h-0 flex-col gap-3 text-sm">
      <p className="text-muted-foreground">
        {translate("host:m_7400c9266491")} {r.rows} · {translate("host:m_c99744464329")}{" "}
        {r.effective_rows} · {translate("host:m_0e8edbb5afdf")} {r.people}
      </p>
      <div className="relative">
        <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
        <Input
          autoFocus
          className="pl-8"
          value={query}
          placeholder={translate("host:m_457a33593186")}
          onChange={(e) => setQuery(e.target.value)}
          data-report-search
        />
      </div>
      <div className="flex flex-wrap gap-2" data-report-counts>
        {(
          [
            ["matched", translate("host:m_5a425e56c727"), memberTotal],
            ["outside", translate("host:m_1319e42b3cb2"), outsideTotal],
            ["unmatched", translate("host:m_d3189025e469"), missedTotal],
          ] as const
        ).map(([key, label, count]) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant={key === "outside" && count > 0 ? "destructive" : "outline"}
            onClick={() => setOpen(new Set([key]))}
            data-report-count={key}
          >
            {label} {count}
          </Button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1" role="tree">
        <Branch
          label={translate("host:m_26cce22c0843", {
            v0: translate("host:m_5a425e56c727"),
            v1: searching ? `${tree.matched.length}/${memberTotal}` : memberTotal,
          })}
          open={isOpen("matched")}
          onToggle={() => toggle("matched")}
          testId="matched"
        >
          {tree.matched.slice(0, SHOWN).map(person)}
          <More shown={tree.matched.length} />
          {r.people > matched.length && (
            <p className="text-muted-foreground py-1 pl-6 text-xs">
              {translate("host:m_670d0144b174", { v0: matched.length, v1: r.people })}
            </p>
          )}
          {searching && !tree.matched.length && <Empty />}
        </Branch>
        <Branch
          label={translate("host:m_26cce22c0843", {
            v0: translate("host:m_1319e42b3cb2"),
            v1: searching ? `${tree.outside.length}/${outsideTotal}` : outsideTotal,
          })}
          open={isOpen("outside")}
          onToggle={() => toggle("outside")}
          testId="outside"
        >
          {tree.outside.slice(0, SHOWN).map(person)}
          <More shown={tree.outside.length} />
          {!tree.outside.length && <Empty />}
        </Branch>
        <Branch
          label={translate("host:m_b4257530dbd9", {
            v0: searching ? `${unmatchedCount}/${missedTotal}` : missedTotal,
            v1: r.unmatched_total,
          })}
          open={isOpen("unmatched")}
          onToggle={() => toggle("unmatched")}
          testId="unmatched"
        >
          {tree.unmatched.map((g) => (
            <Branch
              key={g.reason}
              depth={1}
              open={isOpen(`r:${g.reason}`)}
              onToggle={() => toggle(`r:${g.reason}`)}
              label={translate("host:m_26cce22c0843", {
                v0: reason[g.reason] ?? g.reason,
                v1: g.people.length,
              })}
            >
              {g.people.slice(0, SHOWN).map((u) => (
                <Branch
                  key={`${u.reason}:${u.user}`}
                  depth={2}
                  open={isOpen(`u:${u.reason}:${u.user}`)}
                  onToggle={() => toggle(`u:${u.reason}:${u.user}`)}
                  testId={`missed:${u.user}`}
                  label={
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="font-medium">
                        <Highlight text={u.user || "—"} query={deferred} />
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {translate("host:m_bf9bc473addf", { v0: u.first_row })} ·{" "}
                        {translate("host:m_df4fb2cfbf79", { v0: u.rows })} ·{" "}
                        {translate("host:m_3b3fb32a6925", { v0: u.values.length })}
                      </span>
                    </span>
                  }
                >
                  {u.values.map((v) => (
                    <Leaf key={v} depth={3}>
                      <Highlight text={v} query={deferred} />
                    </Leaf>
                  ))}
                </Branch>
              ))}
              <More shown={g.people.length} />
            </Branch>
          ))}
          {missedTotal > missed.length && (
            <p className="text-muted-foreground py-1 pl-6 text-xs">
              {translate("host:m_670d0144b174", { v0: missed.length, v1: missedTotal })}
            </p>
          )}
          {searching && !unmatchedCount && <Empty />}
        </Branch>
      </div>
    </div>
  );
}

function Branch({
  label,
  open,
  onToggle,
  depth = 0,
  testId,
  aside,
  children,
}: {
  label: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  depth?: number;
  testId?: string;

  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div role="treeitem" aria-expanded={open} data-report-node={testId}>
      <div className="flex items-center">
        <button
          type="button"
          className="hover:bg-muted flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-1 text-left"
          style={{ paddingLeft: depth * 20 + 4 }}
          onClick={onToggle}
        >
          <ChevronRight
            className={cn("size-4 shrink-0 transition-transform", open && "rotate-90")}
          />
          {label}
        </button>
        {aside}
      </div>
      {open && <div role="group">{children}</div>}
    </div>
  );
}

function Leaf({ depth, children }: { depth: number; children: React.ReactNode }) {
  return (
    <div role="treeitem" className="py-0.5 break-all" style={{ paddingLeft: depth * 20 + 24 }}>
      {children}
    </div>
  );
}

function More({ shown }: { shown: number }) {
  if (shown <= SHOWN) return null;
  return (
    <p className="text-muted-foreground py-1 pl-6 text-xs">
      {translate("host:m_69b382d5cf77", { v0: SHOWN })}
    </p>
  );
}

function Empty() {
  return (
    <p className="text-muted-foreground py-1 pl-6 text-xs">{translate("host:m_72672d4fcd7f")}</p>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim().toLowerCase();
  const at = q ? text.toLowerCase().indexOf(q) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-primary/20 rounded-sm text-inherit">{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}
