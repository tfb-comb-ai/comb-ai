"use client";

import { Settings } from "@/components/icons/animated";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { MemoryTab } from "@/components/assistant-settings/memory-tab";
import { SkillsTab } from "@/components/assistant-settings/skills-tab";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocale } from "@/i18n/provider";
import { useMemories } from "@/lib/assistant/memory-hooks";
import { t } from "@/lib/assistant/text";



export function PersonalSettingsButton({ tab = "memory" }: { tab?: "memory" | "skills" } = {}) {
  const { locale: uiLocale } = useLocale();
  const [open, setOpen] = useState(false);
  const notice = useMemories().data?.notice;

  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!notice || shown.current === notice.at) return;
    shown.current = notice.at;
    toast(t.memoryNoticeToast(notice.admin_id), {
      action: { label: t.myMemory(), onClick: () => setOpen(true) },
    });
  }, [notice]);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t.personalSettings()}
        title={t.personalSettings()}
        data-slot="personal-settings-button"
        onClick={() => setOpen(true)}
      >
        <Settings className="size-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t.personalSettings()}</DialogTitle>
            <DialogDescription>{t.memoryHint()}</DialogDescription>
          </DialogHeader>
          <Tabs defaultValue={tab}>
            <TabsList>
              <TabsTrigger value="memory">{t.myMemory()}</TabsTrigger>
              <TabsTrigger value="skills">{t.personalSkills()}</TabsTrigger>
            </TabsList>
            <TabsContent value="memory">{open ? <MemoryTab /> : null}</TabsContent>
            <TabsContent value="skills">{open ? <SkillsTab scope="user" /> : null}</TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </>
  );
}
