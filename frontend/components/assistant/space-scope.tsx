"use client";

import { Button } from "@/components/ui/button";
import { useSpace } from "@/components/space-provider";
import { useLocale } from "@/i18n/provider";
import { localizedRecordField } from "@/i18n/record-text";
import { t } from "@/lib/assistant/text";








export function SpaceScope({
  owner,
  onStartNew,
}: {
  owner: string | null | undefined;
  onStartNew?: () => void;
}) {
  const { locale } = useLocale();
  const { current: space, spaces } = useSpace();
  if (!space) return null;
  const current = { ...space, name: localizedRecordField(space, "name", locale) };
  if (owner === undefined || owner === current.id)
    return (
      <p className="text-muted-foreground mt-2 truncate text-xs" data-slot="space-scope">
        {t.spaceScope(current.name)}
      </p>
    );
  const found = spaces.find((s) => s.id === owner);
  const name = found ? localizedRecordField(found, "name", locale) : (owner ?? "");
  return (
    <div
      role="note"
      data-slot="space-scope"
      className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs"
    >
      <span className="min-w-0 flex-1">
        {owner === null ? t.spaceUnbound(current.name) : t.spaceMismatch(name, current.name)}
      </span>
      {onStartNew && (
        <Button size="xs" variant="outline" onClick={onStartNew}>
          {t.newInCurrentSpace()}
        </Button>
      )}
    </div>
  );
}
