"use client";

import type { ReactNode } from "react";
import { Settings2 } from "lucide-react";

import { CubeInspector } from "@/components/semantic-model/cube-inspector";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/model-editor-text";
import { cubes } from "@/lib/semantic-model";
import { cubeLabel } from "@/lib/view-columns";






export function TablePage({
  name,
  sourceLabel,
  trial,
  onSettings,
  ...inspector
}: React.ComponentProps<typeof CubeInspector> & {
  sourceLabel: string;
  trial?: ReactNode;
  onSettings: () => void;
}) {
  const cube = cubes(inspector.draft).find((c) => c.name === name);
  const label = cubeLabel({
    name,
    title: typeof cube?.title === "string" ? cube.title : undefined,
  });
  return (
    <section data-slot="table-page" aria-label={label} className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b px-4 py-2">
        <h2 className="truncate text-sm font-medium">{label}</h2>
        {label !== name && (
          <span className="text-muted-foreground figure truncate text-xs">{name}</span>
        )}
        <span className="text-muted-foreground truncate text-xs">{sourceLabel}</span>
        <Button variant="ghost" size="xs" className="ml-auto shrink-0" onClick={onSettings}>
          <Settings2 /> {t.tableSettings()}
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {trial}
        <div className="mx-auto w-full max-w-5xl p-4">
          <CubeInspector name={name} {...inspector} />
        </div>
      </div>
    </section>
  );
}
