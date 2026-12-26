"use client";

import { BookOpen, ExternalLink, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { PersonalSettingsButton } from "@/components/assistant-settings/personal-settings";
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
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import type { MenuItem } from "@/lib/assistant.gen";
import { useSkill, useSkillMenu, useSkills } from "@/lib/assistant/config-hooks";
import { t } from "@/lib/assistant/text";
import { useWhoAmI } from "@/lib/hooks";
import { st } from "@/lib/studio/text";

const scopeLabel = (scope: MenuItem["scope"]) =>
  scope === "tenant" ? st.scopeTenant() : st.scopeUser();





export function SkillsPanel({ onUse }: { onUse: (name: string) => void }) {
  useLocale();
  const menu = useSkillMenu();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<MenuItem | null>(null);
  const admin = useWhoAmI().data?.role === "admin";
  const q = query.trim().toLocaleLowerCase();
  const skills = (menu.data ?? []).filter(
    (item) =>
      item.kind === "skill" &&
      (!q || `${item.name} ${item.description}`.toLocaleLowerCase().includes(q)),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-slot="studio-skills">
      <div className="flex items-center gap-1.5 px-3">
        <div className="relative min-w-0 flex-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
          <Input
            className="h-8 pl-7"
            value={query}
            placeholder={st.searchSkills()}
            aria-label={st.searchSkills()}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <PersonalSettingsButton tab="skills" />
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {menu.isPending ? (
          <li className="space-y-2 px-2 pt-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </li>
        ) : skills.length === 0 ? (
          <li className="text-muted-foreground px-3 py-8 text-center text-xs">
            {q ? st.noMatch() : st.noSkills()}
          </li>
        ) : (
          skills.map((skill) => (
            <li key={`${skill.scope}:${skill.name}`} className="border-b last:border-0">
              <div className="group hover:bg-muted/60 rounded-lg px-2 py-3">
                <button
                  type="button"
                  className="flex w-full items-center gap-2 text-left"
                  data-skill={skill.name}
                  onClick={() => setOpen(skill)}
                >
                  <span className="bg-background flex size-6 shrink-0 items-center justify-center rounded-md border text-xs font-medium uppercase">
                    {skill.name.slice(0, 1)}
                  </span>
                  <span className="min-w-0 truncate text-sm font-medium">{skill.name}</span>
                  <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-[10px]">
                    {scopeLabel(skill.scope)}
                  </Badge>
                </button>
                <p className="text-muted-foreground mt-1.5 line-clamp-2 pl-8 text-xs leading-relaxed">
                  {skill.description}
                </p>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="mt-1 ml-6"
                  onClick={() => onUse(skill.name)}
                >
                  {st.useInChat()}
                </Button>
              </div>
            </li>
          ))
        )}
      </ul>
      {admin ? (
        <Link
          href="/settings/ai-provider"
          className="text-muted-foreground hover:text-foreground flex items-center gap-1 border-t px-4 py-2 text-xs"
        >
          <ExternalLink className="size-3" /> {st.manageTenantSkills()}
        </Link>
      ) : null}
      <SkillDialog
        skill={open}
        admin={admin}
        onClose={() => setOpen(null)}
        onUse={(name) => {
          setOpen(null);
          onUse(name);
        }}
      />
    </div>
  );
}


function SkillDialog({
  skill,
  admin,
  onClose,
  onUse,
}: {
  skill: MenuItem | null;
  admin: boolean;
  onClose: () => void;
  onUse: (name: string) => void;
}) {
  const readable = !!skill && (skill.scope === "user" || admin);
  const list = useSkills(skill?.scope ?? "user", readable);
  const id = list.data?.find((s) => s.name === skill?.name)?.id ?? null;
  const detail = useSkill(readable ? id : null);
  return (
    <Dialog open={!!skill} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookOpen className="text-muted-foreground size-4" />
            {skill?.name}
            {skill ? (
              <Badge variant="secondary" className="text-[10px]">
                {scopeLabel(skill.scope)}
              </Badge>
            ) : null}
          </DialogTitle>
          <DialogDescription>{skill?.description}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!readable ? (
            <p className="text-muted-foreground text-sm">{st.skillBodyHidden()}</p>
          ) : detail.data ? (
            <pre
              className="bg-muted/50 rounded-lg border p-4 text-xs leading-relaxed whitespace-pre-wrap"
              data-slot="skill-body"
            >
              {detail.data.body}
            </pre>
          ) : (
            <Skeleton className="h-40" />
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.close()}
          </Button>
          <Button onClick={() => skill && onUse(skill.name)}>{st.useInChat()}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
