"use client";

import { useState } from "react";
import { toast } from "sonner";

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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useSaveTemplate } from "@/lib/page-gallery/hooks";
import { gt } from "@/lib/page-gallery/text";





export function SaveTemplateDialog({
  sessionId,
  artifactId,
  title,
  onClose,
}: {
  sessionId: string;
  artifactId: string;
  title: string;
  onClose: () => void;
}) {
  useLocale();
  const save = useSaveTemplate();
  const [name, setName] = useState(title.slice(0, 40));
  const [description, setDescription] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-save-template="">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim() || save.isPending) return;
            save.mutate(
              {
                session_id: sessionId,
                artifact_id: artifactId,
                name: name.trim(),
                description: description.trim(),
              },
              {
                onSuccess: () => {
                  toast.success(gt.savedTemplate());
                  onClose();
                },
                onError: (error) => toast.error(error.message),
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt.saveTemplateTitle()}</DialogTitle>
            <DialogDescription>{gt.saveTemplateHint()}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="template-name">{gt.templateName()}</Label>
            <Input
              id="template-name"
              value={name}
              maxLength={40}
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="template-description">{gt.templateDescription()}</Label>
            <Textarea
              id="template-description"
              value={description}
              maxLength={200}
              rows={3}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {translate("common:cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim() || save.isPending}>
              {translate("common:save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
